import { compareCardNumbers } from "../../../shared/cardNumberSort";
import { getCardSetIdentity } from "./setDisplayName";

// Presentation-only grouping for the public shared Wishlist page:
// release (year + master set) → subset → cards in natural card-number order.

export interface SharedWishlistCard {
  id: number;
  name: string;
  cardNumber: string;
  frontImageUrl: string | null;
  backImageUrl?: string | null;
  variation?: string | null;
  rarity?: string | null;
  description?: string | null;
  isInsert: boolean;
  setName: string | null;
  year?: number | null;
  mainSetName?: string | null;
}

export interface WishlistSubsetGroup {
  key: string;
  label: string;
  isBase: boolean;
  cards: SharedWishlistCard[];
}

export interface WishlistReleaseGroup {
  key: string;
  year: number | null;
  masterName: string;
  subsets: WishlistSubsetGroup[];
  count: number;
}

export type ReleaseOrder = "oldest" | "newest";

/** Year, master set and short subset label ("Base" for base subsets). */
export function wishlistCardIdentity(card: SharedWishlistCard) {
  const setName = card.setName?.trim() || "";
  const { masterName, subsetName } = getCardSetIdentity(setName, card.mainSetName);
  const master = masterName || setName || "Unknown Set";
  const isBase = subsetName === "Base Cards" || subsetName === master;
  return {
    year: card.year ?? null,
    masterName: master,
    subsetLabel: isBase ? "Base" : subsetName || "Base",
    isBase: isBase || !subsetName,
  };
}

/** Shows the year only when the master set name doesn't already start with it. */
export function releaseTitle(year: number | null, masterName: string) {
  if (year == null || masterName.startsWith(`${year} `)) return masterName;
  return `${year} ${masterName}`;
}

export function matchesWishlistSearch(card: SharedWishlistCard, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const id = wishlistCardIdentity(card);
  const number = card.cardNumber?.toLowerCase() ?? "";
  const bareQuery = q.replace(/^#/, "");
  const haystack = [card.name, id.masterName, id.subsetLabel, card.setName, card.variation, id.year]
    .filter(Boolean).join(" ").toLowerCase();
  return haystack.includes(q) || (bareQuery !== "" && number === bareQuery) || number.startsWith(bareQuery);
}

export function groupSharedWishlist(cards: SharedWishlistCard[], order: ReleaseOrder = "oldest"): WishlistReleaseGroup[] {
  const releases = new Map<string, WishlistReleaseGroup & { subsetMap: Map<string, WishlistSubsetGroup> }>();
  for (const card of cards) {
    const id = wishlistCardIdentity(card);
    const releaseKey = `${id.year ?? ""}|${id.masterName}`;
    let release = releases.get(releaseKey);
    if (!release) {
      release = { key: releaseKey, year: id.year, masterName: id.masterName, subsets: [], count: 0, subsetMap: new Map() };
      releases.set(releaseKey, release);
    }
    const subsetKey = card.setName || id.subsetLabel;
    let subset = release.subsetMap.get(subsetKey);
    if (!subset) {
      subset = { key: subsetKey, label: id.subsetLabel, isBase: id.isBase, cards: [] };
      release.subsetMap.set(subsetKey, subset);
    }
    subset.cards.push(card);
    release.count++;
  }

  const direction = order === "oldest" ? 1 : -1;
  return Array.from(releases.values())
    .map(({ subsetMap, ...release }) => ({
      ...release,
      subsets: Array.from(subsetMap.values())
        .map((subset) => ({
          ...subset,
          cards: [...subset.cards].sort((a, b) => compareCardNumbers(a.cardNumber, b.cardNumber) || a.id - b.id),
        }))
        .sort((a, b) => Number(b.isBase) - Number(a.isBase) || a.label.localeCompare(b.label)),
    }))
    .sort((a, b) => {
      const ya = a.year ?? (order === "oldest" ? Infinity : -Infinity);
      const yb = b.year ?? (order === "oldest" ? Infinity : -Infinity);
      if (ya !== yb) return (ya - yb) * direction;
      return a.masterName.localeCompare(b.masterName);
    });
}
