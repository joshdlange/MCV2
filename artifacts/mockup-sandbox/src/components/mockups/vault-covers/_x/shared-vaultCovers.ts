// Vault Covers — earned profile banner backgrounds.
//
// This registry is the single source of truth for which covers exist, what
// collector level unlocks them, and whether they are currently selectable.
// The server validates selections against it; the client pairs each `id` with
// artwork in client/src/assets/vault-covers/<id>.webp (+ <id>-thumb.webp).
//
// To add a cover: drop <id>.webp and <id>-thumb.webp into that folder, then
// append an entry below. IDs are permanent — never rename or reuse one.
// Collectors already at or above `level` qualify automatically.
// To retire a cover set `active: false` (history is kept; anyone using it
// falls back to the original red banner).

export const ORIGINAL_COVER_ID = "original";

export interface VaultCover {
  id: string;
  name: string;
  description: string;
  /** Collector Level required. 1 = everyone. */
  level: number;
  /** Gallery order (ascending). Defaults to level. */
  order?: number;
  active: boolean;
  /** CSS object-position for the banner crop, e.g. "50% 40%". */
  focal?: string;
}

export const VAULT_COVERS: VaultCover[] = [
  { id: ORIGINAL_COVER_ID, name: "Original MCV Red", description: "The classic Marvelous Card Vault red.", level: 1, active: true },
  { id: "classic-comic", name: "Classic Comic", description: "Black-and-white speed lines straight off the page.", level: 2, active: true },
  { id: "retro-pop-art", name: "Retro Pop Art", description: "Halftone dots and a burst of blue and gold.", level: 3, active: true },
  { id: "electric-surge", name: "Electric Surge", description: "Crackling lightning across a deep blue sky.", level: 4, active: true, focal: "60% 50%" },
  { id: "gamma-energy", name: "Gamma Energy", description: "A radioactive green blast.", level: 5, active: true },
  { id: "inferno", name: "Inferno", description: "Flames and smoke from a blazing hero.", level: 6, active: true },
  { id: "frozen-realm", name: "Frozen Realm", description: "Ice storms over a frozen world.", level: 7, active: true },
  { id: "storm-city", name: "Storm City", description: "Thunder rolling over the city skyline.", level: 8, active: true },
  { id: "crimson-city", name: "Crimson City", description: "A city skyline under a blood-red sky.", level: 9, active: true },
  { id: "kinetic-chaos", name: "Kinetic Chaos", description: "Charged cards and magenta energy.", level: 10, active: true },
  { id: "emerald-mischief", name: "Emerald Mischief", description: "Green and gold with a trickster's flair.", level: 11, active: true },
  { id: "cosmic-power", name: "Cosmic Power", description: "Nebulas and starfields from deep space.", level: 12, active: true },
  { id: "mutant-academy", name: "Mutant Academy", description: "A grand mansion school for gifted youngsters.", level: 13, active: true, focal: "50% 60%" },
  { id: "adamantium-claws", name: "Adamantium Claws", description: "Slashing steel on black and gold.", level: 14, active: true },
  { id: "black-and-gold", name: "Black & Gold", description: "A sleek black-and-gold vault door.", level: 15, active: true },
];

export function getVaultCover(id: string | null | undefined): VaultCover | undefined {
  if (!id) return undefined;
  return VAULT_COVERS.find((c) => c.id === id);
}

/** Active covers in gallery order. */
export function activeVaultCovers(): VaultCover[] {
  return VAULT_COVERS.filter((c) => c.active).sort(
    (a, b) => (a.order ?? a.level) - (b.order ?? b.level) || a.level - b.level,
  );
}

/** Active covers a collector at `level` qualifies for by level alone. */
export function coversForLevel(level: number): VaultCover[] {
  return activeVaultCovers().filter((c) => c.level <= level);
}

/** Covers whose level falls in (fromLevel, toLevel] — used for level-up notifications. */
export function coversUnlockedBetween(fromLevel: number, toLevel: number): VaultCover[] {
  return activeVaultCovers().filter((c) => c.level > fromLevel && c.level <= toLevel && c.id !== ORIGINAL_COVER_ID);
}

/**
 * The cover id a profile should actually display: a selected, still-active
 * cover, otherwise the original red banner (represented as null).
 */
export function displayableCoverId(selected: string | null | undefined): string | null {
  const c = getVaultCover(selected);
  if (!c || !c.active || c.id === ORIGINAL_COVER_ID) return null;
  return c.id;
}
