/**
 * Chave de comparação de nomes de lugar: sem acento, maiúsculas e espaços simples.
 * "São Carlos", "SAO CARLOS" e " são  carlos " viram "SAO CARLOS".
 */
export function normalizePlaceName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’`]/g, "")
    .replace(/-/g, " ")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Separa "MARCA/MODELO" do jeito que os leiloeiros costumam escrever ("HYUNDAI/HB20 COMFORT (4P)").
 * Sem barra, não dá para saber onde termina a marca: devolve só o modelo.
 */
export function splitBrandModel(title: string): { brand: string | null; model: string | null } {
  const trimmed = title.trim();
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash === trimmed.length - 1) return { brand: null, model: trimmed || null };
  return { brand: trimmed.slice(0, slash).trim(), model: trimmed.slice(slash + 1).trim() };
}

/**
 * Chave para casar a cidade da fonte com o município do IBGE: (nome normalizado, UF).
 * O Distrito Federal tem um único município (Brasília); as fontes escrevem a região administrativa
 * ("TAGUATINGA", "CEILANDIA"), então todo lugar do DF vira Brasília.
 */
export function municipalityKey(city: string, state: string): string {
  const uf = state.trim().toUpperCase();
  return `${uf === "DF" ? "BRASILIA" : normalizePlaceName(city)}|${uf}`;
}

const STATE_BY_NAME: Record<string, string> = {
  ACRE: "AC",
  ALAGOAS: "AL",
  AMAPA: "AP",
  AMAZONAS: "AM",
  BAHIA: "BA",
  CEARA: "CE",
  "DISTRITO FEDERAL": "DF",
  "ESPIRITO SANTO": "ES",
  GOIAS: "GO",
  MARANHAO: "MA",
  "MATO GROSSO": "MT",
  "MATO GROSSO DO SUL": "MS",
  "MINAS GERAIS": "MG",
  PARA: "PA",
  PARAIBA: "PB",
  PARANA: "PR",
  PERNAMBUCO: "PE",
  PIAUI: "PI",
  "RIO DE JANEIRO": "RJ",
  "RIO GRANDE DO NORTE": "RN",
  "RIO GRANDE DO SUL": "RS",
  RONDONIA: "RO",
  RORAIMA: "RR",
  "SANTA CATARINA": "SC",
  "SAO PAULO": "SP",
  SERGIPE: "SE",
  TOCANTINS: "TO",
};

/** UF a partir da sigla ou do nome por extenso ("SÃO PAULO", "sp"). Desconhecido: `null`. */
export function stateCode(value: string): string | null {
  const normalized = normalizePlaceName(value);
  if (Object.values(STATE_BY_NAME).includes(normalized)) return normalized;
  return STATE_BY_NAME[normalized] ?? null;
}

/**
 * Resolve a chave canônica de município IBGE (`BRASILIA|DF`, `SAO CARLOS|SP`) a partir de cidade e UF/nome de estado.
 * Aceita `city` ausente no Distrito Federal (município único) e rejeita UF desconhecida ou cidade vazia nos demais estados.
 */
export function resolveMunicipalityLookup(
  city: string | null,
  state: string | null,
): { key: string; nameKey: string; state: string } | null {
  if (!state) return null;
  const uf = stateCode(state);
  if (!uf) return null;
  if (!city && uf !== "DF") return null;
  const nameKey = uf === "DF" ? "BRASILIA" : normalizePlaceName(city ?? "");
  if (!nameKey) return null;
  return { key: `${nameKey}|${uf}`, nameKey, state: uf };
}
