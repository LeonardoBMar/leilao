const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ordm: "º",
  ordf: "ª",
  deg: "°",
};

/** Acentos que as páginas escrevem como entidade (`&atilde;`, `&Ccedil;`): letra + marca combinante. */
const ACCENTS: Record<string, string> = {
  acute: "\u0301",
  grave: "\u0300",
  circ: "\u0302",
  tilde: "\u0303",
  uml: "\u0308",
  cedil: "\u0327",
};

/** Troca entidades HTML (nomeadas comuns, de acento e numéricas) pelo caractere. Entidade desconhecida fica como está. */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name.startsWith("#")) {
      const hex = name[1] === "x" || name[1] === "X";
      const code = hex ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    const named = NAMED_ENTITIES[name];
    if (named !== undefined) return named;
    const accent = /^([a-z])(acute|grave|circ|tilde|uml|cedil)$/i.exec(name);
    const mark = accent?.[2] ? ACCENTS[accent[2].toLowerCase()] : undefined;
    return accent?.[1] && mark ? `${accent[1]}${mark}`.normalize("NFC") : entity;
  });
}

/** Remove tags HTML de forma linear (inclusive `<script>`/`<style>` truncados) preservando texto útil. */
export function stripHtmlToText(input: string): string {
  if (!input.includes("<")) return decodeHtmlEntities(input);
  const withoutScripts = input
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)/gi, " ");
  let out = "";
  let inTag = false;
  for (let i = 0; i < withoutScripts.length; i += 1) {
    const ch = withoutScripts[i];
    if (ch === "<") {
      inTag = true;
      out += " ";
    } else if (ch === ">") {
      inTag = false;
    } else if (!inTag) {
      out += ch;
    }
  }
  return decodeHtmlEntities(out)
    .replace(/[ \t]+/g, " ")
    .replace(/\r?\n\s*\r?\n+/g, "\n")
    .trim();
}

function parseJsonSafe(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return null;
  }
}

/** Todos os blocos `<script type="application/ld+json">` da página; blocos inválidos são ignorados. */
export function extractJsonLd(html: string): unknown[] {
  const blocks: unknown[] = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const parsed = parseJsonSafe(match[1] ?? "");
    if (Array.isArray(parsed)) blocks.push(...parsed);
    else if (parsed !== null) blocks.push(parsed);
  }
  return blocks;
}
