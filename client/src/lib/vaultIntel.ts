import type { VaultIntelInsight } from "@/components/dashboard/vault-intel";
import type { IntelType } from "./dashboardAnalytics";
import { getCardSetIdentity } from "./setDisplayName";
import { formatCardName, formatSetName } from "./formatTitle";

/**
 * Turns the facts returned by GET /api/vault-intel into Vault Intel copy.
 * Pure and deterministic: every number comes from the server; nothing is
 * invented or generated.
 */

export type IntelCard = {
  id: number; name: string; number: string; image: string | null;
  setId: number; setName: string; mainSetName: string | null;
};
type IntelSet = { id: number; name: string; slug: string; mainSetName: string | null; mainSetSlug: string | null };
export type PriceBasis = "sold" | "asking" | "asking_limited" | "asking_legacy";

export type IntelFact =
  | { type: "set_completion"; key: string; set: IntelSet; owned: number; total: number; missingCount: number; missing: IntelCard[] }
  | { type: "milestone"; key: string; count: number; threshold: number; badgeName: string }
  | { type: "valuable_card"; key: string; card: IntelCard; price: number; basis: PriceBasis; priceUpdatedAt: string; rank: number; isTop: boolean }
  | { type: "rare_owned"; key: string; card: IntelCard; owners: number }
  | { type: "missing_images"; key: string; card: IntelCard; count: number }
  | { type: "new_catalog_cards"; key: string; set: IntelSet; newCount: number; newest: IntelCard[] }
  | { type: "latest_addition"; key: string; card: IntelCard; acquiredAt: string };

export type VaultIntelResponse = { day: string; insights: IntelFact[] };

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** "Three" for small counts, "1,427" otherwise. */
export function countWord(n: number, capital = false): string {
  const w = n >= 0 && n <= 10 ? WORDS[n] : n.toLocaleString("en-US");
  return capital ? w.charAt(0).toUpperCase() + w.slice(1) : w;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** "1966 Donruss Marvel Super Heroes" for base subsets, else "Master · Subset". */
export function setLabel(setName: string, mainSetName: string | null): string {
  const { masterName, subsetName } = getCardSetIdentity(clean(setName), clean(mainSetName) || null);
  const master = clean(masterName);
  const subset = clean(subsetName);
  if (!master) return formatSetName(subset);
  if (subset === "Base Cards" || subset === master) return formatSetName(master);
  return `${formatSetName(master)} · ${formatSetName(subset)}`;
}

const cardName = (c: IntelCard) => formatCardName(clean(c.name)) || "Untitled card";
const num = (c: IntelCard) => (clean(c.number) ? `#${clean(c.number)}` : "");
const cardLine = (c: IntelCard) => [setLabel(c.setName, c.mainSetName), num(c)].filter(Boolean).join(" ");
const image = (c: IntelCard) => (c.image ? [{ src: c.image, alt: `${cardName(c)} ${num(c)}`.trim() }] : []);

export function formatUsd(v: number): string {
  return v >= 100
    ? `$${Math.round(v).toLocaleString("en-US")}`
    : `$${v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });
}

/** Sold and asking-price estimates are always labelled differently. */
export function priceNote(price: number, basis: PriceBasis, updatedAt: string): string {
  const v = formatUsd(price);
  const when = shortDate(updatedAt);
  const suffix = when ? ` · updated ${when}` : "";
  switch (basis) {
    case "sold": return `Estimated ${v} from recent eBay sold prices${suffix}`;
    case "asking": return `Estimated ${v} from current eBay asking prices${suffix}`;
    case "asking_limited": return `Rough estimate of ${v} from limited eBay listing data${suffix}`;
    case "asking_legacy": return `Older estimate of ${v} from eBay asking prices${suffix}`;
  }
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function describeInsight(f: IntelFact): VaultIntelInsight & { type: IntelType } {
  switch (f.type) {
    case "set_completion": {
      const label = setLabel(f.set.name, f.set.mainSetName);
      const shown = f.missing.map((c) => [num(c), cardName(c)].filter(Boolean).join(" "));
      const rest = f.missingCount - shown.length;
      const missingText = rest > 0 ? `${shown.join(", ")} and ${countWord(rest)} more` : joinList(shown);
      return {
        key: f.key, type: f.type, kind: "Set progress",
        headline: f.missingCount === 1 ? `One card from completing ${label}` : `${countWord(f.missingCount, true)} cards from completing ${label}`,
        detail: `You own ${f.owned.toLocaleString("en-US")} of ${f.total.toLocaleString("en-US")}.${missingText ? ` Still missing ${missingText}.` : ""}`,
        images: f.missing.flatMap(image),
        stat: { value: `${f.owned}/${f.total}`, caption: "cards owned" },
        progress: { owned: f.owned, total: f.total },
        action: { label: "See missing cards", href: `/my-collection?set=${f.set.id}&view=missing` },
      };
    }
    case "milestone": {
      const left = f.threshold - f.count;
      return {
        key: f.key, type: f.type, kind: "Milestone",
        headline: `${countWord(left, true)} ${left === 1 ? "card" : "cards"} from ${f.threshold.toLocaleString("en-US")} in your vault`,
        detail: `The ${f.badgeName} badge unlocks at ${f.threshold.toLocaleString("en-US")} different cards.`,
        stat: { value: f.count.toLocaleString("en-US"), caption: `of ${f.threshold.toLocaleString("en-US")} cards` },
        progress: { owned: f.count, total: f.threshold },
        action: { label: "Add cards", href: "/browse" },
      };
    }
    case "valuable_card": {
      const name = cardName(f.card);
      // "Highest-valued" only when the server confirmed coverage and evidence.
      const headline = f.isTop ? `${name} is your highest-valued card`
        : f.rank === 1 ? `${name} stands out in your vault`
        : `${name} is one of your higher-valued cards`;
      return {
        key: f.key, type: f.type, kind: "Value",
        headline,
        detail: cardLine(f.card),
        note: priceNote(f.price, f.basis, f.priceUpdatedAt),
        images: image(f.card),
        stat: { value: formatUsd(f.price), caption: "estimated value" },
        action: { label: "Collection value", href: "/collection/value" },
      };
    }
    case "rare_owned": {
      const name = cardName(f.card);
      return {
        key: f.key, type: f.type, kind: "Seldom seen",
        headline: f.owners <= 1 ? `You're the only MCV collector with this ${name}` : `Only ${countWord(f.owners)} MCV collectors own this ${name}`,
        detail: cardLine(f.card),
        note: "Based on collections tracked in Marvelous Card Vault, not market-wide print rarity.",
        images: image(f.card),
        action: { label: "View card", cardId: f.card.id },
      };
    }
    case "missing_images": {
      const name = cardName(f.card);
      return {
        key: f.key, type: f.type, kind: "Photo needed",
        headline: `Your ${name} still needs a catalog photo`,
        detail: `${cardLine(f.card)}. A photo of your copy helps every collector who owns it.`,
        stat: { value: f.count.toLocaleString("en-US"), caption: f.count === 1 ? "card without a photo" : "of your cards without a photo" },
        action: { label: "Add a photo", cardId: f.card.id },
      };
    }
    case "new_catalog_cards": {
      const label = setLabel(f.set.name, f.set.mainSetName);
      const newest = f.newest[0];
      const href = f.set.mainSetSlug ? `/browse/${f.set.mainSetSlug}/${f.set.slug}` : "/browse";
      return {
        key: f.key, type: f.type, kind: "Catalog update",
        headline: f.newCount === 1 ? `A new card joined ${label}` : `${countWord(f.newCount, true)} new cards joined ${label}`,
        detail: `Added since you started collecting it.${newest ? ` Newest: ${cardName(newest)}${num(newest) ? ` ${num(newest)}` : ""}.` : ""}`,
        images: f.newest.flatMap(image),
        stat: { value: f.newCount.toLocaleString("en-US"), caption: f.newCount === 1 ? "new card" : "new cards" },
        action: { label: "Browse the set", href },
      };
    }
    case "latest_addition": {
      const when = shortDate(f.acquiredAt);
      return {
        key: f.key, type: f.type, kind: "Latest addition",
        headline: `Your latest addition: ${cardName(f.card)}`,
        detail: [cardLine(f.card), when ? `added ${when}` : ""].filter(Boolean).join(" · "),
        images: image(f.card),
        action: { label: "View card", cardId: f.card.id },
      };
    }
  }
}
