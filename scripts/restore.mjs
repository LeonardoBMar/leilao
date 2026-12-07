// Restauração do Leilão Tracker (SPEC §11).
//
//   npm run restore -- backups/<data>                 → simulação: valida a integridade do backup (padrão)
//   npm run restore -- backups/<data> --apply         → restaura em RESTORE_DATABASE_URL
//   ... --apply --owner <id-do-usuário-no-destino>    → projeto Supabase NOVO: reatribui o dono (ver abaixo)
//
// Formatos aceitos:
// - `format: 2`: `manifest.json` + `tables/*.ndjson.gz` (leitura e inserção em streaming com verificação SHA-256).
// - `format: 1` (legado): `database.json` único.
//
// Regras de segurança:
// - O destino é SEMPRE RESTORE_DATABASE_URL, nunca DATABASE_URL/DIRECT_URL, para não sobrescrever produção.
// - O destino precisa ter o schema aplicado (`prisma migrate deploy`) com as mesmas migrations do backup
//   e estar vazio. Caso contrário, nada é feito.
// - Tudo em uma transação: ou restaura inteiro, ou nada.
// - Fotos: com SUPABASE_SECRET_KEY e RESTORE_SUPABASE_URL, envia backups/<data>/photos de volta ao bucket.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createGunzip } from "node:zlib";

import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

nextEnv.loadEnvConfig(process.cwd(), false, { info() {}, error: console.error });

const TABLE_ORDER = ["auctions", "lots", "analyses", "results", "lot_images", "lot_post_auctions", "lot_expenses"];
/** Backups antigos não têm `catalog` nem `sources`: vira vazio. `sources` e `fipe_matches` entram antes de `listings`. */
const CATALOG_ORDER = ["sources", "fipe_matches", "listings", "listing_observations"];
/**
 * Backups antigos não têm `watches` (nem `listing_dismissals`, `user_preferences`, `user_profiles`): vira vazio.
 * Alertas e dispensas dependem de anúncios (e alertas, de monitores): entram por último.
 */
const WATCH_ORDER = ["watches", "alerts", "listing_dismissals", "user_preferences", "user_profiles"];
/** Tabelas pré-populadas por migrations (ex.: fonte `leilo`, perfis iniciais): aceitam mesclagem no destino. */
const MERGE_ON_RESTORE = new Set(["sources", "user_profiles"]);
const MAX_INSERT_BATCH = 250;
const MAX_QUERY_PARAMS = 60_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function conflictClauseFor(table, columns) {
  if (table === "sources") return " on conflict do nothing";
  if (table === "user_profiles") {
    const updatable = columns.filter((column) => column !== "user_id");
    if (updatable.length === 0) return " on conflict do nothing";
    const assignments = updatable.map((column) => `"${column}" = excluded."${column}"`).join(", ");
    return ` on conflict ("user_id") do update set ${assignments}`;
  }
  return "";
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Carrega metadados do backup (`format: 2` em streaming ou `format: 1` legado) e expõe `iterateTable(table)`.
 * Em `format: 2`, cada tabela é lida linha a linha do `.ndjson.gz` com validação de contagem e SHA-256.
 */
async function openBackupSource(backupDir) {
  const manifestPath = path.join(backupDir, "manifest.json");
  if (await fileExists(manifestPath)) {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (manifest.format !== 2) throw new Error(`Formato de manifest desconhecido: ${manifest.format}`);
    const resolvedRoot = path.resolve(backupDir);
    const hasFipeMatches = manifest.tables?.fipe_matches !== undefined;

    async function* iterateTable(table) {
      const entry = manifest.tables?.[table];
      if (!entry) return;
      const target = path.resolve(resolvedRoot, entry.file);
      if (!target.startsWith(resolvedRoot + path.sep)) {
        throw new Error(`Caminho inválido no manifest para ${table}: ${entry.file}`);
      }
      const hash = createHash("sha256");
      let seen = 0;
      const fileStream = createReadStream(target);
      const gunzip = createGunzip();
      // Encaminha erro do ReadStream (ex.: ENOENT) para `gunzip`; `for await` no Readable captura ambos sem crash.
      fileStream.on("error", (error) => gunzip.destroy(error));
      const input = fileStream.pipe(gunzip);
      const decoder = new StringDecoder("utf8");
      let buffered = "";
      try {
        for await (const chunk of input) {
          // Calcula SHA-256 diretamente sobre os bytes descomprimidos brutos (paridade byte-a-byte com backup.mjs).
          hash.update(chunk);
          buffered += decoder.write(chunk);
          let newlineIndex = buffered.indexOf("\n");
          while (newlineIndex >= 0) {
            const rawLine = buffered.slice(0, newlineIndex);
            buffered = buffered.slice(newlineIndex + 1);
            const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
            if (line !== "") {
              seen += 1;
              yield JSON.parse(line);
            }
            newlineIndex = buffered.indexOf("\n");
          }
        }
        buffered += decoder.end();
        const trailing = buffered.endsWith("\r") ? buffered.slice(0, -1) : buffered;
        if (trailing !== "") {
          seen += 1;
          yield JSON.parse(trailing);
        }
      } finally {
        gunzip.destroy();
        fileStream.destroy();
      }
      if (seen !== entry.rows) {
        throw new Error(`Contagem divergente em ${table}: esperado ${entry.rows}, lido ${seen}.`);
      }
      if (typeof entry.sha256 !== "string" || entry.sha256.length === 0) {
        throw new Error(`Checksum SHA-256 ausente no manifest para ${table} (${entry.file}).`);
      }
      if (hash.digest("hex") !== entry.sha256) {
        throw new Error(`Checksum SHA-256 inválido em ${table} (${entry.file}).`);
      }
    }

    const counts = Object.fromEntries(
      [...TABLE_ORDER, ...CATALOG_ORDER, ...WATCH_ORDER].map((table) => [table, manifest.tables?.[table]?.rows ?? 0]),
    );

    return {
      format: 2,
      createdAt: manifest.createdAt,
      migrations: manifest.migrations ?? [],
      hasFipeMatches,
      counts,
      iterateTable,
    };
  }

  const legacyPath = path.join(backupDir, "database.json");
  if (!(await fileExists(legacyPath))) {
    throw new Error(`Nenhum manifest.json nem database.json encontrado em ${backupDir}.`);
  }
  const legacy = JSON.parse(await readFile(legacyPath, "utf8"));
  if (legacy.format !== 1) throw new Error(`Formato de backup desconhecido: ${legacy.format}`);
  const hasFipeMatches = legacy.catalog?.fipe_matches !== undefined;
  const sections = {
    ...Object.fromEntries(TABLE_ORDER.map((table) => [table, legacy.tables?.[table] ?? []])),
    ...Object.fromEntries(CATALOG_ORDER.map((table) => [table, legacy.catalog?.[table] ?? []])),
    ...Object.fromEntries(WATCH_ORDER.map((table) => [table, legacy.watches?.[table] ?? []])),
  };

  async function* iterateTable(table) {
    for (const row of sections[table] ?? []) {
      yield { ...row };
    }
  }

  const counts = Object.fromEntries(
    [...TABLE_ORDER, ...CATALOG_ORDER, ...WATCH_ORDER].map((table) => [table, (sections[table] ?? []).length]),
  );

  return {
    format: 1,
    createdAt: legacy.createdAt,
    migrations: legacy.migrations ?? [],
    hasFipeMatches,
    counts,
    iterateTable,
  };
}

/**
 * Confere, em streaming, as mesmas garantias de integridade que o banco impõe (FKs por dono e por lote),
 * coletando também metadados mínimos (fontes usadas, necessidade de municípios, fotos e donos).
 */
async function inspectAndValidate(source) {
  const problems = [];
  const listingIds = new Set();
  const fipeMatchIds = new Set();
  const backupSourceIds = new Set();
  const usedSourceIds = new Set();
  const watchOwners = new Map();
  const auctionOwners = new Map();
  const lotOwners = new Map();
  const analysisLots = new Map();
  const resultLots = new Map();
  const owners = new Set();
  const photos = [];
  let clearedLegacyFipe = 0;
  let needsMunicipalities = false;

  for await (const row of source.iterateTable("sources")) {
    backupSourceIds.add(row.id);
  }
  for await (const row of source.iterateTable("fipe_matches")) {
    fipeMatchIds.add(row.id);
  }
  for await (const listing of source.iterateTable("listings")) {
    listingIds.add(listing.id);
    if (listing.source_id) usedSourceIds.add(listing.source_id);
    if (listing.municipality_id !== null) needsMunicipalities = true;
    if (!source.hasFipeMatches) {
      if (listing.fipe_match_id != null) clearedLegacyFipe += 1;
    } else if (listing.fipe_match_id && !fipeMatchIds.has(listing.fipe_match_id)) {
      problems.push(`anúncio ${listing.id}: correlação FIPE ausente`);
    }
  }
  for await (const observation of source.iterateTable("listing_observations")) {
    if (!listingIds.has(observation.listing_id)) problems.push(`observação ${observation.id}: anúncio ausente`);
  }

  for await (const auction of source.iterateTable("auctions")) {
    auctionOwners.set(auction.id, auction.owner_id);
    owners.add(auction.owner_id);
    if (auction.source_id) usedSourceIds.add(auction.source_id);
  }
  for await (const lot of source.iterateTable("lots")) {
    lotOwners.set(lot.id, lot.owner_id);
    owners.add(lot.owner_id);
    if (auctionOwners.get(lot.auction_id) !== lot.owner_id) {
      problems.push(`lote ${lot.id}: leilão ausente ou de outro dono`);
    }
    if (lot.listing_id && !listingIds.has(lot.listing_id)) problems.push(`lote ${lot.id}: anúncio ligado ausente`);
  }
  for await (const analysis of source.iterateTable("analyses")) {
    analysisLots.set(analysis.id, analysis.lot_id);
    owners.add(analysis.owner_id);
    if (lotOwners.get(analysis.lot_id) !== analysis.owner_id) problems.push(`análise ${analysis.id}: lote ausente`);
  }
  const pendingSupersedes = [];
  for await (const result of source.iterateTable("results")) {
    resultLots.set(result.id, result.lot_id);
    owners.add(result.owner_id);
    if (lotOwners.get(result.lot_id) !== result.owner_id) problems.push(`resultado ${result.id}: lote ausente`);
    if (result.analysis_id && analysisLots.get(result.analysis_id) !== result.lot_id) {
      problems.push(`resultado ${result.id}: análise de outro lote`);
    }
    if (result.supersedes_result_id) {
      pendingSupersedes.push({ id: result.id, lotId: result.lot_id, supersedesId: result.supersedes_result_id });
    }
  }
  for (const item of pendingSupersedes) {
    if (resultLots.get(item.supersedesId) !== item.lotId) {
      problems.push(`resultado ${item.id}: revisão anterior ausente`);
    }
  }
  for await (const image of source.iterateTable("lot_images")) {
    owners.add(image.owner_id);
    if (lotOwners.get(image.lot_id) !== image.owner_id) problems.push(`foto ${image.id}: lote ausente`);
    photos.push({ id: image.id, sourcePath: image.storage_path, mimeType: image.mime_type });
  }
  for await (const postAuction of source.iterateTable("lot_post_auctions")) {
    owners.add(postAuction.owner_id);
    if (lotOwners.get(postAuction.lot_id) !== postAuction.owner_id) {
      problems.push(`pós-arremate ${postAuction.id}: lote ausente`);
    }
  }
  for await (const expense of source.iterateTable("lot_expenses")) {
    owners.add(expense.owner_id);
    if (lotOwners.get(expense.lot_id) !== expense.owner_id) {
      problems.push(`despesa ${expense.id}: lote ausente`);
    }
  }

  for await (const watch of source.iterateTable("watches")) {
    watchOwners.set(watch.id, watch.owner_id);
    owners.add(watch.owner_id);
  }
  for await (const alert of source.iterateTable("alerts")) {
    owners.add(alert.owner_id);
    if (watchOwners.get(alert.watch_id) !== alert.owner_id) problems.push(`alerta ${alert.id}: monitor ausente`);
    if (!listingIds.has(alert.listing_id)) problems.push(`alerta ${alert.id}: anúncio ausente`);
  }
  for await (const dismissal of source.iterateTable("listing_dismissals")) {
    owners.add(dismissal.owner_id);
    if (!listingIds.has(dismissal.listing_id)) problems.push(`dispensa ${dismissal.id}: anúncio ausente`);
  }
  for await (const pref of source.iterateTable("user_preferences")) {
    owners.add(pref.owner_id);
    if (pref.municipality_ibge_code !== null) needsMunicipalities = true;
  }
  for await (const profile of source.iterateTable("user_profiles")) {
    owners.add(profile.user_id);
  }

  return {
    problems,
    owners: [...owners].filter(Boolean),
    backupSourceIds,
    usedSourceIds,
    needsMunicipalities,
    photos,
    clearedLegacyFipe,
  };
}

/** Colunas reais não geradas da tabela no destino e seus tipos: impede injeção, ignora removidas e serializa json/jsonb. */
async function insertableColumns(client, table) {
  const { rows } = await client.query(
    "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'",
    [table],
  );
  return new Map(rows.map((row) => [row.column_name, row.data_type]));
}

function serializeRestoreValue(value, dataType) {
  if (value === null || value === undefined) return value;
  if (dataType === "json" || dataType === "jsonb") return JSON.stringify(value);
  return value;
}

async function flushBatch(client, table, columns, allowed, conflictClause, batch) {
  if (batch.length === 0) return;
  const columnList = columns.map((column) => `"${column}"`).join(", ");
  const values = [];
  const tuples = [];
  let paramIndex = 1;
  for (const row of batch) {
    const placeholders = [];
    for (const column of columns) {
      placeholders.push(`$${paramIndex}`);
      values.push(serializeRestoreValue(row[column], allowed.get(column)));
      paramIndex += 1;
    }
    tuples.push(`(${placeholders.join(", ")})`);
  }
  await client.query(`insert into "${table}" (${columnList}) values ${tuples.join(", ")}${conflictClause}`, values);
}

async function insertTableStream(client, table, iterable, transformRow) {
  let allowed = null;
  let columns = null;
  let conflictClause = "";
  let batchSize = MAX_INSERT_BATCH;
  let batch = [];

  for await (const rawRow of iterable) {
    const row = transformRow(table, rawRow);
    if (columns === null) {
      allowed = await insertableColumns(client, table);
      columns = Object.keys(row).filter((column) => allowed.has(column));
      if (columns.length === 0) return;
      conflictClause = conflictClauseFor(table, columns);
      batchSize = Math.max(1, Math.min(MAX_INSERT_BATCH, Math.floor(MAX_QUERY_PARAMS / columns.length)));
    }
    batch.push(row);
    if (batch.length >= batchSize) {
      await flushBatch(client, table, columns, allowed, conflictClause, batch);
      batch = [];
    }
  }

  if (batch.length > 0 && columns !== null && allowed !== null) {
    await flushBatch(client, table, columns, allowed, conflictClause, batch);
  }
}

async function checkCatalogReferences(client, summary) {
  if (summary.usedSourceIds.size > 0) {
    const sources = new Set([
      ...(await client.query("select id from sources")).rows.map((row) => row.id),
      ...summary.backupSourceIds,
    ]);
    const missingSources = [...summary.usedSourceIds].filter((id) => !sources.has(id));
    if (missingSources.length > 0) {
      throw new Error(`Destino sem as fontes: ${missingSources.join(", ")}. Nada foi alterado.`);
    }
  }
  if (summary.needsMunicipalities) {
    const { rows } = await client.query("select count(*)::int as n from municipalities");
    if (rows[0].n === 0) {
      throw new Error("Destino sem municípios. Rode npm run db:seed apontando para o destino. Nada foi alterado.");
    }
  }
}

async function apply(source, summary, transformRow) {
  const targetUrl = process.env.RESTORE_DATABASE_URL;
  if (!targetUrl) throw new Error("Defina RESTORE_DATABASE_URL com o banco de DESTINO (vazio, com o schema aplicado).");
  if ([process.env.DATABASE_URL, process.env.DIRECT_URL].includes(targetUrl)) {
    throw new Error(
      "RESTORE_DATABASE_URL não pode ser o banco configurado no app. Restaure num banco novo e troque depois.",
    );
  }

  const client = new pg.Client({ connectionString: targetUrl });
  await client.connect();
  try {
    const applied = (
      await client.query(
        "select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null order by 1",
      )
    ).rows.map((row) => row.migration_name);
    const missing = source.migrations.filter((name) => !applied.includes(name));
    if (missing.length > 0) {
      throw new Error(`Destino sem as migrations do backup: ${missing.join(", ")}. Rode prisma migrate deploy.`);
    }

    for (const table of [...TABLE_ORDER, ...CATALOG_ORDER, ...WATCH_ORDER]) {
      if (MERGE_ON_RESTORE.has(table)) continue;
      // Tabela de migration posterior ao backup pode não existir num destino mais antigo.
      const { rows: found } = await client.query("select to_regclass($1) is not null as ok", [`public.${table}`]);
      if (!found[0].ok) continue;
      const { rows } = await client.query(`select count(*)::int as n from "${table}"`);
      if (rows[0].n > 0) {
        throw new Error(`Destino não está vazio (${table} tem ${rows[0].n} linhas). Nada foi alterado.`);
      }
    }

    await checkCatalogReferences(client, summary);

    await client.query("BEGIN");
    // Catálogo primeiro: lotes podem apontar para anúncios (lots.listing_id).
    for (const table of CATALOG_ORDER) {
      await insertTableStream(client, table, source.iterateTable(table), transformRow);
    }
    for (const table of TABLE_ORDER) {
      await insertTableStream(client, table, source.iterateTable(table), transformRow);
    }
    for (const table of WATCH_ORDER) {
      await insertTableStream(client, table, source.iterateTable(table), transformRow);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
  console.log("Banco restaurado.");
}

async function restorePhotos(backupDir, photos) {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const supabaseUrl = process.env.RESTORE_SUPABASE_URL;
  if (!secretKey || !supabaseUrl) {
    console.warn("Fotos não restauradas: defina SUPABASE_SECRET_KEY e RESTORE_SUPABASE_URL do projeto de destino.");
    return;
  }
  const supabase = createClient(supabaseUrl, secretKey, { auth: { persistSession: false } });
  const photosRoot = path.resolve(backupDir, "photos");
  let sent = 0;
  for (const image of photos) {
    const sourceFile = path.resolve(photosRoot, image.sourcePath);
    if (!sourceFile.startsWith(photosRoot + path.sep)) {
      console.warn("Caminho inválido de foto ignorado:", image.sourcePath);
      continue;
    }
    const file = await readFile(sourceFile).catch(() => null);
    if (!file) {
      console.warn("Arquivo ausente no backup:", image.sourcePath);
      continue;
    }
    const { error } = await supabase.storage
      .from("lot-images")
      .upload(image.targetPath, file, { contentType: image.mimeType, upsert: false });
    if (error) console.warn("Falha ao enviar", image.targetPath, error.message);
    else sent += 1;
  }
  console.log(`Fotos: ${sent} de ${photos.length} enviadas.`);
}

function buildRowTransform(source, summary, newOwner) {
  let oldOwner = null;
  if (newOwner !== undefined) {
    if (!UUID_RE.test(newOwner)) throw new Error("--owner precisa ser o UUID do usuário no projeto de destino.");
    if (summary.owners.length > 1) {
      throw new Error("O backup tem mais de um dono; --owner só vale para backups de um único usuário.");
    }
    oldOwner = summary.owners[0] ?? null;
    if (oldOwner) console.log(`Dono reatribuído: ${oldOwner} → ${newOwner}`);
  }

  const rewritePhotoPath = (id, storagePath) => {
    if (!oldOwner || !newOwner) return storagePath;
    if (!storagePath.startsWith(`${oldOwner}/`)) {
      throw new Error(`Foto ${id} fora da pasta do dono original: ${storagePath}`);
    }
    return `${newOwner}/${storagePath.slice(oldOwner.length + 1)}`;
  };

  const transformRow = (table, row) => {
    const next = { ...row };
    if (table === "listings" && !source.hasFipeMatches && next.fipe_match_id != null) {
      next.fipe_match_id = null;
    }
    if (oldOwner && newOwner) {
      if (TABLE_ORDER.includes(table)) {
        next.owner_id = newOwner;
        if (table === "lot_images") {
          next.storage_path = rewritePhotoPath(next.id, next.storage_path);
        }
      } else if (WATCH_ORDER.includes(table)) {
        if (table === "user_profiles") next.user_id = newOwner;
        else next.owner_id = newOwner;
      }
    }
    return next;
  };

  return { transformRow, rewritePhotoPath };
}

async function main() {
  const args = process.argv.slice(2);
  const backupDir = args[0];
  const isApply = args.includes("--apply");
  const ownerIndex = args.indexOf("--owner");
  let newOwner;
  if (ownerIndex >= 0) {
    const candidate = args[ownerIndex + 1];
    if (!candidate || candidate.startsWith("--")) {
      throw new Error("Informe o UUID do usuário logo após --owner.");
    }
    newOwner = candidate;
  }
  if (!backupDir) {
    throw new Error("Informe a pasta do backup: npm run restore -- backups/<data> [--apply] [--owner <id>]");
  }

  const source = await openBackupSource(backupDir);
  console.log(
    `Backup (formato ${source.format}) de ${source.createdAt}`,
    source.counts,
    `${source.migrations.length} migrations`,
  );

  const summary = await inspectAndValidate(source);
  if (summary.clearedLegacyFipe > 0) {
    console.warn(
      `Aviso: backup legado sem fipe_matches; fipe_match_id será limpo em ${summary.clearedLegacyFipe} anúncios (rode db:fipe-match após restaurar).`,
    );
  }
  if (summary.problems.length > 0) {
    console.error("Backup inconsistente:", summary.problems);
    process.exit(1);
  }
  console.log("Integridade do backup: ok.");

  const { transformRow, rewritePhotoPath } = buildRowTransform(source, summary, newOwner);
  const photos = summary.photos.map((photo) => ({
    sourcePath: photo.sourcePath,
    mimeType: photo.mimeType,
    targetPath: rewritePhotoPath(photo.id, photo.sourcePath),
  }));

  if (!isApply) {
    console.log("Simulação concluída. Para restaurar de fato, rode com --apply e RESTORE_DATABASE_URL.");
    return;
  }
  await apply(source, summary, transformRow);
  await restorePhotos(backupDir, photos);
}

main().catch((error) => {
  console.error("Restauração falhou:", error.message);
  process.exit(1);
});
