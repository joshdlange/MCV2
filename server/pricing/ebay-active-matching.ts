import { buildSoldQueries, rejectionReason, type PricingCard } from "./soldgraph-matching";

/**
 * eBay ACTIVE-listing valuation (asking prices, never sold prices).
 *
 * Shared, pure logic used by the live refresh and by the offline cohort replay:
 *  - bounded query plan (one primary + at most one broader fallback),
 *  - listing identity matching (reuses the SoldGraph card-number / year /
 *    serial / parallel rules so both providers judge identity the same way),
 *  - active-listing exclusions (lots, breaks, sealed product, reprints,
 *    digital, damaged, graded, autograph/plate contradictions, variation
 *    "pick your card" listings, non-USD or invalid prices),
 *  - median of comparable fixed-price asking prices; auctions and shipping
 *    are reported separately and never mixed into the estimate.
 */

export const EBAY_ACTIVE_METHOD = "ebay_active_median_v2";

/** Minimal subset of the Browse API item_summary we rely on. */
export interface BrowseItem {
  itemId?: string;
  legacyItemId?: string;
  title?: string;
  price?: { value?: string; currency?: string } | null;
  currentBidPrice?: { value?: string; currency?: string } | null;
  buyingOptions?: string[];
  condition?: string;
  conditionId?: string;
  categories?: { categoryId?: string; categoryName?: string }[];
  shippingOptions?: { shippingCost?: { value?: string; currency?: string }; shippingCostType?: string }[];
  itemWebUrl?: string;
  itemGroupType?: string;
  seller?: { username?: string };
}

export type ActiveConfidence = "estimate" | "limited" | "none";

export interface ActiveDecision {
  itemId: string;
  title: string;
  url: string;
  price: number | null;
  currency: string | null;
  shipping: number | null;
  listingType: "fixed_price" | "auction" | "other";
  rejection: string | null;
  exclusion: string | null;
  usable: boolean;
  possibleRepeat: boolean;
}

export interface ActiveAnalysis {
  method: typeof EBAY_ACTIVE_METHOD;
  upstreamCount: number;
  acceptedCount: number;
  rejectedCount: number;
  usableCount: number;
  auctionCount: number;
  rejectionReasons: Record<string, number>;
  median: number | null;
  low: number | null;
  high: number | null;
  /** p75/p25 of usable prices (null with < 3 prices). */
  spreadRatio: number | null;
  medianShipping: number | null;
  medianAuctionBid: number | null;
  confidence: ActiveConfidence;
  limitedReason: "few_listings" | "wide_spread" | null;
  decisions: ActiveDecision[];
}

const norm = (s: string) =>
  s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9/#]+/g, " ").replace(/\s+/g, " ").trim();

/** Autograph wording varies ("Auto", "Autograph", "Signed"); treat as one concept. */
const AUTO_RE = /\b(?:auto|autos|autograph|autographs|autographed|signed|on[- ]card auto)\b/i;
const isAutoTarget = (card: PricingCard) => AUTO_RE.test(`${card.subset} ${card.variation || ""}`);
const isPlateTarget = (card: PricingCard) => /printing plate/i.test(`${card.subset} ${card.variation || ""}`);
const isSealedTarget = (card: PricingCard) => /\b(?:box ?topper|pack|wrapper)\b/i.test(`${card.subset} ${card.variation || ""}`);

/** Title rules for listings that are not a single comparable raw card. */
function nonComparableReason(card: PricingCard, title: string, item: BrowseItem): string | null {
  const t = norm(title);
  if (item.itemGroupType) return "multi_variation_listing";
  if (/\b(?:lot|lots|bundle|playset|complete set|base set|team set|master set|set of \d+|you pick|u pick|pick your|pick a card|choose|singles)\b/.test(t) ||
      /\b\d+\s*(?:card lot|cards|pcs|pieces|count|ct)\b/.test(t) ||
      /\b(?:x\s?[2-9]|[2-9]\s?x)\b/.test(t) || /\(\s*[2-9]\s*\)/.test(title) ||
      /#\s*\d+[a-z]?\s*(?:&|,|and)\s*#?\s*\d+/i.test(title) || /#\d+\s*-\s*#?\d+\b/.test(title) ||
      new Set([...title.matchAll(/#\s*([a-z]*-?\d+)/gi)].map(m => m[1].toLowerCase())).size > 1) return "lot_or_multi_card";
  if (/\b(?:case break|box break|random|break|breaks|spot|mystery|repack|repacks)\b/.test(t)) return "break_or_repack";
  const targetWords = new Set(norm(`${card.parent} ${card.subset} ${card.variation || ""}`).split(" "));
  const sealed = [...t.matchAll(/\b(?:sealed|hobby box|blaster|booster|wax box|wax pack|pack|packs|box|boxes|case|tin|binder|album|wrapper)\b/g)]
    .map(m => m[0]).filter(w => !targetWords.has(w));
  if (!isSealedTarget(card) && sealed.length) return "sealed_or_packaging";
  if (/\b(?:digital|nft|topps bunt|code card|virtual)\b/.test(t)) return "digital";
  if (/\b(?:reprint|reprints|rp|proxy|custom|replica|fan art|aceo|novelty|homemade|unofficial|art card)\b/.test(t)) return "reproduction";
  if (/\b(?:comic book|graphic novel|poster|figure|funko|t shirt|tshirt|shirt|hoodie|pin|keychain|puzzle|sticker book|magazine|book)\b/.test(t)) return "unrelated_merchandise";
  if (/\b(?:damaged|crease|creased|creases|poor condition|torn|tear|water damage|stained|as is|miscut|off center|ink mark|trimmed)\b/.test(t) ||
      /\b(?:for parts|damaged)\b/i.test(item.condition || "")) return "damaged";
  if (item.conditionId === "2750" || /\bgraded\b/i.test(item.condition || "") ||
      /\b(?:psa|bgs|cgc|sgc|csg|hga|tag|beckett|graded|slab|slabbed|gem mint|gem mt)\b/.test(t) ||
      /\b(?:psa|bgs|cgc|sgc)\s*\d/.test(t)) return "graded";
  if (!isAutoTarget(card) && AUTO_RE.test(title) && !/\bfacsimile\b/i.test(title)) return "autograph_variant";
  if (isAutoTarget(card) && !AUTO_RE.test(title)) return "missing_autograph";
  if (isPlateTarget(card) && !/printing plate|\bplate\b/i.test(title)) return "missing_printing_plate";
  return null;
}

/** Normalize autograph wording on both sides before the shared identity rules run. */
function identityView(card: PricingCard, title: string): { card: PricingCard; title: string } {
  const swap = (s: string) => s.replace(/\b(?:autographs|autographed|autograph|autos|signed)\b/gi, "auto");
  // "Iceman" vs catalog "Ice Man", "Spiderman" vs "Spider-Man": same words, different spacing.
  const nameWords = card.name.match(/[a-z0-9]+/gi) ?? [];
  if (nameWords.length > 1) {
    title = title.replace(new RegExp(`\\b${nameWords.join("[\\s-]*")}\\b`, "gi"), card.name);
  }
  // Sellers often omit the manufacturer. Omission is tolerated only when the
  // title names no manufacturer at all; a different manufacturer still fails.
  const parentMakers = norm(card.parent).match(MANUFACTURER_RE) ?? [];
  if (parentMakers.length && !(norm(title).match(MANUFACTURER_RE) ?? []).length) {
    title = `${title} ${parentMakers.join(" ")}`;
  }
  // Printing plates are one-of-one by nature; "1/1" is not a different serial parallel.
  if (isPlateTarget(card)) title = title.replace(/\b1\s*\/\s*1\b/g, " ");
  return {
    card: { ...card, subset: swap(card.subset), variation: card.variation ? swap(card.variation) : card.variation,
      siblings: card.siblings.map(swap) },
    title: swap(title),
  };
}

export function listingType(item: BrowseItem): ActiveDecision["listingType"] {
  const opts = item.buyingOptions ?? [];
  if (opts.includes("AUCTION")) return "auction";
  if (opts.includes("FIXED_PRICE")) return "fixed_price";
  return "other";
}

function money(m?: { value?: string; currency?: string } | null): { amount: number | null; currency: string | null } {
  if (!m || m.value == null) return { amount: null, currency: m?.currency ?? null };
  const s = String(m.value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(s)) return { amount: null, currency: m.currency ?? null };
  return { amount: Number(s), currency: m.currency ?? null };
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2) * 100) / 100;
};
const quantile = (sorted: number[], q: number) => {
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** Spread at which three or more listings are still treated as limited data. */
export const WIDE_SPREAD_RATIO = 4;

export function analyzeActiveListings(card: PricingCard, items: BrowseItem[]): ActiveAnalysis {
  const seen = new Set<string>();
  const repeatKeys = new Map<string, number>();
  const decisions: ActiveDecision[] = items.map((item, index) => {
    const id = item.itemId || item.legacyItemId || `idx:${index}`;
    const title = item.title || "";
    const { amount, currency } = money(item.price);
    const ship = item.shippingOptions?.[0]?.shippingCost;
    const shipping = ship && (ship.currency ?? "USD") === "USD" ? money(ship).amount : null;
    const type = listingType(item);
    let rejection: string | null = seen.has(id) ? "duplicate_listing" : null;
    seen.add(id);
    if (!rejection) rejection = nonComparableReason(card, title, item);
    if (!rejection) {
      const view = identityView(card, title);
      rejection = rejectionReason(view.card, { title: view.title, condition: item.condition } as any);
    }
    let exclusion: string | null = null;
    if (!rejection) {
      if (amount == null || !Number.isFinite(amount) || amount <= 0) exclusion = "invalid_price";
      else if (currency !== "USD") exclusion = "non_usd";
      else if (type === "auction") exclusion = "auction";
      else if (type !== "fixed_price") exclusion = "unsupported_listing_type";
    }
    // Same seller, same price, same normalized title: probably one listing
    // posted more than once. Flagged for review, not excluded automatically.
    const key = `${item.seller?.username ?? ""}|${amount}|${norm(title)}`;
    repeatKeys.set(key, (repeatKeys.get(key) ?? 0) + 1);
    return {
      itemId: id, title, url: item.itemWebUrl || "", price: amount, currency, shipping, listingType: type,
      rejection, exclusion, usable: !rejection && !exclusion, possibleRepeat: false,
      _key: key,
    } as ActiveDecision & { _key: string };
  });
  for (const d of decisions as (ActiveDecision & { _key?: string })[]) {
    d.possibleRepeat = (repeatKeys.get(d._key!) ?? 0) > 1 && !!d._key && !d._key.startsWith("|");
    delete d._key;
  }
  const usable = decisions.filter(d => d.usable);
  const prices = usable.map(d => d.price!).sort((a, b) => a - b);
  const auctions = decisions.filter(d => !d.rejection && d.exclusion === "auction");
  const auctionBids = items
    .filter((it, i) => decisions[i].exclusion === "auction")
    .map(it => money(it.currentBidPrice ?? it.price))
    .filter(m => m.currency === "USD" && m.amount != null && m.amount > 0)
    .map(m => m.amount!);
  const ships = usable.map(d => d.shipping).filter((s): s is number => s != null);
  const spreadRatio = prices.length >= 3 && quantile(prices, 0.25) > 0
    ? Math.round((quantile(prices, 0.75) / quantile(prices, 0.25)) * 100) / 100 : null;
  let confidence: ActiveConfidence = prices.length >= 3 ? "estimate" : prices.length ? "limited" : "none";
  let limitedReason: ActiveAnalysis["limitedReason"] = prices.length && prices.length < 3 ? "few_listings" : null;
  if (confidence === "estimate" && spreadRatio != null && spreadRatio > WIDE_SPREAD_RATIO) {
    confidence = "limited";
    limitedReason = "wide_spread";
  }
  const rejectionReasons: Record<string, number> = {};
  for (const d of decisions) {
    const r = d.rejection ?? d.exclusion;
    if (r) rejectionReasons[r] = (rejectionReasons[r] ?? 0) + 1;
  }
  return {
    method: EBAY_ACTIVE_METHOD,
    upstreamCount: items.length,
    acceptedCount: decisions.filter(d => !d.rejection).length,
    rejectedCount: decisions.filter(d => d.rejection).length,
    usableCount: usable.length,
    auctionCount: auctions.length,
    rejectionReasons,
    median: median(prices),
    low: prices[0] ?? null,
    high: prices.at(-1) ?? null,
    spreadRatio,
    medianShipping: median(ships),
    medianAuctionBid: median(auctionBids),
    confidence,
    limitedReason,
    decisions,
  };
}

const MANUFACTURER_RE = /\b(?:upper deck|skybox|sky box|fleer|topps|impel|donruss|panini|rittenhouse)\b/g;
const MANUFACTURER_WORDS = /\b(?:upper deck|skybox|fleer|topps|impel|donruss|panini|rittenhouse)\b/gi;

/**
 * Bounded query plan: the primary query carries the full identity (year,
 * product, character, number, subset words); the single fallback drops the
 * subset words and manufacturer names that sellers frequently omit. Matching,
 * not the query, decides identity, so a broader fallback cannot admit wrong
 * parallels.
 */
export function buildActiveQueries(card: PricingCard): string[] {
  const [full, withoutDetail] = buildSoldQueries(card);
  const broader = withoutDetail.replace(MANUFACTURER_WORDS, " ").replace(/\s+/g, " ").trim();
  const serial = `${card.subset} ${card.variation || ""}`.match(/\/\s*(\d+)/)?.[1];
  const fallback = serial && !broader.includes(`/${serial}`) ? `${broader} /${serial}` : broader;
  return [...new Set([full, fallback])].slice(0, 2);
}

/** Browse API filter string: USD-denominated, no arbitrary $500 ceiling. */
export const ACTIVE_SEARCH_FILTER =
  "price:[0.01..1000000],priceCurrency:USD,buyingOptions:{FIXED_PRICE|AUCTION},deliveryCountry:US," +
  "conditionIds:{1000|1500|2000|2500|3000|4000|5000}";
