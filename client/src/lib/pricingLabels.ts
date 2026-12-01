// User-facing wording for card values. Active eBay listings are asking
// prices and are never described as sales; legacy cached values are never
// described as coming from the current asking-price method.

export interface PriceLabelInput {
  provider?: string;
  source?: string;
  confidence?: string;
  salesCount?: number;
  stale?: boolean;
  avgPrice?: number | null;
}

export function isAskingPrice(p: PriceLabelInput | null | undefined) {
  return !!p && (p.provider === "legacy" || /^(?:LEGACY_ACTIVE_ESTIMATE|EBAY_ASKING_)/.test(p.source ?? ""));
}

/** Short basis label, e.g. "Asking-price estimate". */
export function priceBasisLabel(p: PriceLabelInput | null | undefined): string {
  if (!p || p.avgPrice == null || p.confidence === "unavailable" || (p.avgPrice ?? 0) <= 0) return "Unavailable";
  if (p.provider === "soldgraph") return p.confidence === "limited" ? "Limited sold data" : "Sold-price estimate";
  if (p.source === "EBAY_ASKING_LIMITED" || (isAskingPrice(p) && p.confidence === "limited")) return "Limited listing data";
  if (p.source === "EBAY_ASKING_ESTIMATE") return "Asking-price estimate";
  return "Older asking-price estimate";
}

/** Evidence count, e.g. "12 sold comps" or "5 listings"; null when not meaningful. */
export function evidenceLabel(p: PriceLabelInput | null | undefined): string | null {
  const n = p?.salesCount ?? 0;
  if (!p || n <= 0 || p.avgPrice == null || p.avgPrice <= 0) return null;
  if (p.provider === "soldgraph") return `${n} sold comp${n === 1 ? "" : "s"}`;
  // Legacy rows counted the cheapest listings kept, not comparable listings.
  if (p.source === "EBAY_ASKING_ESTIMATE" || p.source === "EBAY_ASKING_LIMITED") return `${n} listing${n === 1 ? "" : "s"}`;
  return null;
}

/** Tooltip / screen-reader description for compact value chips. */
export function priceTitle(p: PriceLabelInput | null | undefined): string {
  const basis = priceBasisLabel(p);
  const evidence = evidenceLabel(p);
  return `${basis}${evidence ? ` · ${evidence}` : ""}${p?.stale ? " · may be out of date" : ""} (USD)`;
}
