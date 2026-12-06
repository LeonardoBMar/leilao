// Backup do Leilão Tracker (SPEC §11). Uso: `npm run backup`.
//
// - Banco: exporta cada tabela em streaming via cursor PostgreSQL (`DECLARE CURSOR`) para
//   `tables/<tabela>.ndjson.gz` com checksum SHA-256 e metadados em `manifest.json` (`format: 2`).
//   Usa DIRECT_URL (conexão de sessão). Somente leitura e memória constante.
// - Fotos: se SUPABASE_SECRET_KEY estiver definida (somente na máquina de quem faz o backup, nunca na Vercel),
//   baixa os arquivos do bucket. Sem ela, o backup avisa que as fotos não foram incluídas.
//
// Saída: backups/<data>/manifest.json + tables/*.ndjson.gz (+ photos/). A pasta backups/ não é versionada.

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

nextEnv.loadEnvConfig(process.cwd(), false, { info() {}, error: console.error });

const CURSOR_BATCH_SIZE = 2_000;

/**
 * Ordem de dependência (chaves estrangeiras). A restauração insere nesta mesma ordem, depois do catálogo: lotes podem
 * apontar para anúncios (`lots.listing_id`, etapa 3).
 */
const TABLES = [
  { name: "auctions", orderBy: "created_at, id" },
  { name: "lots", orderBy: "created_at, id" },
  { name: "analyses", orderBy: "lot_id, version" },
  { name: "results", orderBy: "lot_id, revision" },
  { name: "lot_images", orderBy: "lot_id, sort_order, created_at" },
];

/** Pós-arremate e despesas reais (D-96): por dono, apontam para lotes. Só existem a partir da migration própria. */
const POST_AUCTION_TABLES = [
  { name: "lot_post_auctions", orderBy: "created_at, id" },
  { name: "lot_expenses", orderBy: "lot_id, incurred_at, id" },
];

/**
 * Catálogo coletado (D-25): global, sem dono. Entra no backup porque arremates antigos não podem ser coletados
 * de novo quando a página sai do ar na fonte. Municípios e fontes vêm de `db:seed` e das migrations.
 */
const CATALOG_TABLES = [
  { name: "listings", orderBy: "source_id, external_id" },
  { name: "listing_observations", orderBy: "listing_id, observed_at, id" },
];

/** Monitores e alertas do usuário (etapa 2). Alertas apontam para anúncios: a restauração os insere depois do catálogo. */
const WATCH_TABLES = [
  { name: "watches", orderBy: "created_at, id" },
  { name: "alerts", orderBy: "created_at, id" },
];

/** Sugestões dispensadas (D-56): por dono, apontam para anúncios. Só existem a partir da migration própria. */
const DISMISSAL_TABLE = { name: "listing_dismissals", orderBy: "created_at, id" };

/** Preferências persistidas por dono (município base + premissas padrão). */
const PREFERENCES_TABLE = { name: "user_preferences", orderBy: "owner_id" };

/** Papéis administrativos por usuário (D-90). */
const PROFILES_TABLE = { name: "user_profiles", orderBy: "user_id" };

async function writeChunk(stream, chunk) {
  if (stream.errored) throw stream.errored;
  if (stream.destroyed || stream.closed || stream.writableEnded) {
    throw new Error("Stream de escrita encerrado inesperadamente.");
  }
  if (!stream.write(chunk)) {
    if (stream.errored) throw stream.errored;
    if (stream.destroyed || stream.closed || stream.writableEnded) {
      throw new Error("Stream de escrita encerrado inesperadamente.");
    }
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        stream.off("drain", onDrain);
        stream.off("error", onError);
        stream.off("close", onClose);
      };
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onError = (error) => {
        cleanup();
        reject(error);
      };
      const onClose = () => {
        cleanup();
        reject(stream.errored ?? new Error("Stream de escrita encerrado inesperadamente."));
      };
      stream.once("drain", onDrain);
      stream.once("error", onError);
      stream.once("close", onClose);
    });
  }
}

/**
 * Exporta uma tabela em streaming via cursor SQL para `<tablesDir>/<name>.ndjson.gz`,
 * mantendo uso constante de RAM e calculando SHA-256 do conteúdo NDJSON descomprimido.
 */
async function dumpTableToNdjsonGzip(client, tablesDir, { name, orderBy }, onRow) {
  const relativeFile = `tables/${name}.ndjson.gz`;
  const filePath = path.join(tablesDir, `${name}.ndjson.gz`);
  const cursorName = "backup_export_cursor";

  // Abre o cursor antes do arquivo de saída para não vazar FD se a query falhar.
  await client.query(`DECLARE "${cursorName}" NO SCROLL CURSOR FOR SELECT * FROM "${name}" ORDER BY ${orderBy}`);

  const gzip = createGzip();
  const output = createWriteStream(filePath);
  const hash = createHash("sha256");
  let pipeError = null;
  const pipeDone = pipeline(gzip, output);
  // Captura erro assíncrono do disco durante o FETCH para falhar rápido sem deadlock.
  pipeDone.catch((error) => {
    pipeError = error;
  });

  let rowCount = 0;
  try {
    while (true) {
      if (pipeError) throw pipeError;
      const { rows } = await client.query(`FETCH ${CURSOR_BATCH_SIZE} FROM "${cursorName}"`);
      if (pipeError) throw pipeError;
      if (rows.length === 0) break;
      for (const row of rows) {
        if (pipeError) throw pipeError;
        const line = `${JSON.stringify(row)}\n`;
        hash.update(line, "utf8");
        await writeChunk(gzip, line);
        rowCount += 1;
        if (onRow) onRow(row);
      }
    }
    gzip.end();
    await pipeDone;
  } catch (error) {
    // Passa o erro original para `gzip.destroy` para que `pipeline` feche `output` sem sobrescrever com ERR_STREAM_PREMATURE_CLOSE.
    gzip.destroy(error instanceof Error ? error : new Error(String(error)));
    await pipeDone.catch(() => {});
    throw pipeError ?? error;
  } finally {
    await client.query(`CLOSE "${cursorName}"`).catch(() => {});
  }

  return { file: relativeFile, rows: rowCount, sha256: hash.digest("hex") };
}

async function main() {
  const databaseUrl = process.env.DIRECT_URL;
  if (!databaseUrl) throw new Error("DIRECT_URL não definida (.env.local).");

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join("backups", stamp);
  const tablesDir = path.join(outDir, "tables");
  await mkdir(tablesDir, { recursive: true });

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();

  const manifestTables = {};
  const lotImages = [];
  let migrations = [];

  try {
    // Leitura consistente de todas as tabelas no mesmo instante.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    migrations = (
      await client.query(
        "select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null order by migration_name",
      )
    ).rows.map((row) => row.migration_name);

    const plan = [...TABLES.map((table) => ({ section: "tables", ...table }))];
    if (migrations.some((name) => name.endsWith("_add_finance_v3_and_post_auction"))) {
      plan.push(...POST_AUCTION_TABLES.map((table) => ({ section: "tables", ...table })));
    }
    if (migrations.some((name) => name.endsWith("_add_listings_catalog"))) {
      plan.push({ section: "catalog", name: "sources", orderBy: "id" });
      if (migrations.some((name) => name.endsWith("_fipe_catalog_and_matches"))) {
        plan.push({ section: "catalog", name: "fipe_matches", orderBy: "vehicle_key, id" });
      }
      plan.push(...CATALOG_TABLES.map((table) => ({ section: "catalog", ...table })));
    }
    if (migrations.some((name) => name.endsWith("_add_watches_alerts"))) {
      plan.push(...WATCH_TABLES.map((table) => ({ section: "watches", ...table })));
    }
    if (migrations.some((name) => name.endsWith("_listing_dismissals"))) {
      plan.push({ section: "watches", ...DISMISSAL_TABLE });
    }
    if (migrations.some((name) => name.endsWith("_add_user_preferences"))) {
      plan.push({ section: "watches", ...PREFERENCES_TABLE });
    }
    if (migrations.some((name) => name.endsWith("_add_user_profiles"))) {
      plan.push({ section: "watches", ...PROFILES_TABLE });
    }

    for (const entry of plan) {
      const collectImages =
        entry.name === "lot_images"
          ? (row) => lotImages.push({ storage_path: row.storage_path, mime_type: row.mime_type })
          : undefined;
      const meta = await dumpTableToNdjsonGzip(client, tablesDir, entry, collectImages);
      manifestTables[entry.name] = { section: entry.section, ...meta };
    }
    await client.query("COMMIT");
  } finally {
    await client.end();
  }

  const manifest = {
    format: 2,
    createdAt: new Date().toISOString(),
    migrations,
    tables: manifestTables,
  };
  await writeFile(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  const counts = Object.fromEntries(Object.entries(manifestTables).map(([name, meta]) => [name, meta.rows]));
  console.log(`Banco: ${outDir}/manifest.json`, counts);

  await backupPhotos(lotImages, outDir);
}

async function backupPhotos(images, outDir) {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) {
    console.warn(
      `Fotos NÃO incluídas (${images.length} registradas): defina SUPABASE_SECRET_KEY para baixá-las. Veja docs/OPERACAO.md.`,
    );
    return;
  }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, secretKey, { auth: { persistSession: false } });
  let saved = 0;
  const missing = [];
  const photosRoot = path.resolve(outDir, "photos");
  for (const image of images) {
    const target = path.resolve(photosRoot, image.storage_path);
    if (!target.startsWith(photosRoot + path.sep)) {
      console.warn("Caminho inválido de foto ignorado:", image.storage_path);
      continue;
    }
    const { data, error } = await supabase.storage.from("lot-images").download(image.storage_path);
    if (error || !data) {
      missing.push(image.storage_path);
      continue;
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(await data.arrayBuffer()));
    saved += 1;
  }
  console.log(`Fotos: ${saved} de ${images.length} salvas em ${outDir}/photos.`);
  if (missing.length > 0) console.warn("Fotos ausentes no bucket:", missing);
}

main().catch((error) => {
  console.error("Backup falhou:", error.message);
  process.exit(1);
});
