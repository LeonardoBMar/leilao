import { decodeHtmlEntities, extractJsonLd } from "@/domain/html";
import { type Cents, cents, parseFlexibleBRL } from "@/domain/money";

import { normalizeUrl } from "./catalog";
import type { StructuredMeta } from "./types";

const VEHICLE_LD_TYPES = new Set(["vehicle", "car", "motorcycle", "motorizedbicycle", "product"]);
const MAX_IMPORT_PRICE_CENTS = 500_000_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emptyMeta(): StructuredMeta {
  return {
    title: null,
    description: null,
    brand: null,
    model: null,
    modelYear: null,
    mileageKm: null,
    priceCents: null,
    url: null,
  };
}

function extractOpenGraphMeta(html: string): Pick<StructuredMeta, "title" | "description" | "url"> {
  const ogTitle =
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ??
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(html)?.[1] ??
    /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] ??
    null;
  const ogDesc =
    /<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i.exec(
      html,
    )?.[1] ?? null;
  const ogUrl = /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ?? null;

  return {
    title: ogTitle?.trim() || null,
    description: ogDesc?.trim() || null,
    url: normalizeUrl(ogUrl),
  };
}

function flattenJsonLdNodes(blocks: readonly unknown[]): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  for (const item of blocks) {
    if (!isPlainObject(item)) continue;
    const graph = item["@graph"];
    if (Array.isArray(graph)) {
      for (const graphNode of graph) {
        if (isPlainObject(graphNode)) nodes.push(graphNode);
      }
    } else {
      nodes.push(item);
    }
  }
  return nodes;
}

function isVehicleLdNode(node: Record<string, unknown>): boolean {
  const rawType = node["@type"];
  const types = Array.isArray(rawType)
    ? rawType.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase())
    : typeof rawType === "string"
      ? [rawType.toLowerCase()]
      : [];
  return types.length === 0 || types.some((t) => VEHICLE_LD_TYPES.has(t));
}

function extractOfferPriceCents(offers: unknown): Cents | null {
  if (!offers || typeof offers !== "object") return null;
  const offer = Array.isArray(offers) ? offers[0] : offers;
  if (!isPlainObject(offer)) return null;
  const price = offer.price;
  if (typeof price === "number" && Number.isFinite(price) && price > 0) {
    const candidate = Math.round(price * 100);
    return candidate <= MAX_IMPORT_PRICE_CENTS ? cents(candidate) : null;
  }
  if (typeof price === "string") {
    const parsedPrice = parseFlexibleBRL(price.trim().replace(/[.,]+$/, ""));
    return parsedPrice !== null && parsedPrice > 0 && parsedPrice <= MAX_IMPORT_PRICE_CENTS ? parsedPrice : null;
  }
  return null;
}

function extractBrandName(brand: unknown): string | null {
  if (typeof brand === "string") return brand.trim();
  if (isPlainObject(brand) && typeof brand.name === "string") return brand.name.trim();
  return null;
}

function extractLdYear(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const yr = Number(value);
  return Number.isInteger(yr) && yr >= 1950 && yr <= 2035 ? yr : null;
}

function extractLdMileage(odometer: unknown): number | null {
  if (!isPlainObject(odometer)) return null;
  const km = Number(odometer.value);
  return Number.isFinite(km) && km >= 0 && km <= 2_000_000 ? Math.round(km) : null;
}

function applyJsonLdNode(result: StructuredMeta, node: Record<string, unknown>): void {
  if (!isVehicleLdNode(node)) return;
  if (typeof node.name === "string" && !result.title) result.title = decodeHtmlEntities(node.name.trim());
  if (typeof node.description === "string" && !result.description) {
    result.description = decodeHtmlEntities(node.description.trim());
  }
  const brand = extractBrandName(node.brand);
  if (brand !== null) result.brand = brand;
  if (typeof node.model === "string") result.model = node.model.trim();
  result.modelYear = extractLdYear(node.vehicleModelDate) ?? result.modelYear;
  result.mileageKm = extractLdMileage(node.mileageFromOdometer) ?? result.mileageKm;
  result.priceCents = extractOfferPriceCents(node.offers) ?? result.priceCents;
}

/** Extrai metadados OpenGraph e JSON-LD (`@graph` e `Vehicle`/`Product`) da página HTML. */
export function extractStructuredMeta(html: string): StructuredMeta {
  if (!html.includes("<")) return emptyMeta();
  const result: StructuredMeta = { ...emptyMeta(), ...extractOpenGraphMeta(html) };
  for (const node of flattenJsonLdNodes(extractJsonLd(html))) {
    applyJsonLdNode(result, node);
  }
  return result;
}
