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
  /**
   * Color covers have no artwork: `swatch` is a CSS background drawn instead.
   * They unlock once the collector adds their first card (`unlock`), not by level.
   */
  swatch?: string;
  unlock?: "first_card" | "free" | "super_hero";
}

/** Solid comic-style color: dark-to-bright diagonal so white banner buttons always read. */
const color = (from: string, to: string) => `linear-gradient(135deg, ${from} 0%, ${to} 100%)`;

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
  { id: "mjolnir-storm", name: "Mjolnir Storm", description: "A legendary hammer calling down the lightning.", level: 16, active: true, focal: "50% 35%" },
  { id: "optic-blast", name: "Optic Blast", description: "A crimson beam tearing through steel.", level: 17, active: true },
  { id: "symbiote", name: "Symbiote", description: "Living black ooze with flashes of red.", level: 18, active: true },
  { id: "masterpieces-web", name: "Masterpieces", description: "Golden script over a glowing red web.", level: 19, active: true },
  { id: "fantastic-four", name: "Fantastic Four", description: "The blue 4 set in orange rock.", level: 20, active: true },
  { id: "silver-surfer", name: "Silver Surfer", description: "A chrome surfer waxing his board at a cosmic sunset.", level: 21, active: true, focal: "40% 50%" },
  { id: "fallen-helmet", name: "Fallen Helmet", description: "A cracked crimson helmet in the rubble.", level: 22, active: true },
  { id: "symbiote-maw", name: "Symbiote Maw", description: "Fangs, drool and a very long tongue.", level: 23, active: true },
  { id: "vault-chamber", name: "Vault Chamber", description: "A gleaming steel chamber lit in cool blue.", level: 24, active: true },
  { id: "fireworks", name: "Fireworks", description: "A burst of pink and gold fireworks.", level: 25, active: true, focal: "58% 5%" },

  { id: "hells-kitchen", name: "Hell’s Kitchen", description: "A crimson skyline after dark.", level: 26, active: true, focal: "61% 50%" },
  { id: "king-of-atlantis", name: "King of Atlantis", description: "A golden trident rises from the waves.", level: 27, active: true, focal: "70% 50%" },
  { id: "lunar-vengeance", name: "Lunar Vengeance", description: "A white cloak in the moonlight.", level: 28, active: true, focal: "56% 44%" },
  { id: "microflight", name: "Microflight", description: "Golden wings in flight.", level: 29, active: true, focal: "76% 43%" },
  { id: "x-gene", name: "X-Gene", description: "A glowing red X.", level: 30, active: true, focal: "53% 50%" },
  { id: "x-jacket", name: "X-Jacket", description: "A gold X stitched onto worn leather.", level: 31, active: true, focal: "61% 64%" },
  { id: "colossus", name: "Colossus", description: "A steel fist raised against the sparks.", level: 32, active: true, focal: "70% 50%" },
  { id: "bamf", name: "BAMF!", description: "A blue tail poised in the shadows.", level: 33, active: true, focal: "55% 69%" },
  { id: "daily-bugle", name: "Daily Bugle", description: "Octavius strikes again on the front page.", level: 34, active: true, focal: "57% 42%" },

  // Standalone artwork, in supplied order. Neither group is an XP unlock.
  { id: "magnetic-dominion", name: "Magnetic Dominion", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 101, active: true, focal: "78% 50%" },
  { id: "mags-mags-mags", name: "Mags! Mags! Mags!", description: "Free for everyone.", level: 1, unlock: "free", order: 102, active: true, focal: "74% 50%" },
  { id: "mystic-dimensions", name: "Mystic Dimensions", description: "Free for everyone.", level: 1, unlock: "free", order: 103, active: true, focal: "74% 50%" },
  { id: "the-great-hunt", name: "The Great Hunt", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 104, active: true, focal: "62% 50%" },
  { id: "jarvis", name: "Jarvis? You there?", description: "Free for everyone.", level: 1, unlock: "free", order: 105, active: true, focal: "65% 50%" },
  { id: "fallen-grace", name: "Fallen Grace", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 106, active: true, focal: "54% 50%" },
  { id: "different-vault", name: "A different vault", description: "Free for everyone.", level: 1, unlock: "free", order: 107, active: true, focal: "60% 50%" },
  { id: "you-smell-that", name: "You smell that?", description: "Free for everyone.", level: 1, unlock: "free", order: 108, active: true, focal: "65% 50%" },
  { id: "burnt-rubber", name: "Burnt Rubber", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 109, active: true, focal: "71% 50%" },
  { id: "doom-reigns", name: "Doom Reigns", description: "Free for everyone.", level: 1, unlock: "free", order: 110, active: true, focal: "65% 50%" },
  { id: "wakanda-forever", name: "Wakanda Forever", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 111, active: true, focal: "61% 50%" },
  { id: "mindblade", name: "Mindblade", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 112, active: true, focal: "65% 50%" },
  { id: "reality-unbound", name: "Reality unbound", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 113, active: true, focal: "70% 50%" },
  { id: "infinity-ascendant", name: "Infinity Ascendant", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 114, active: true, focal: "74% 50%" },
  { id: "gobbys-grin", name: "Gobby's Grin", description: "Free for everyone.", level: 1, unlock: "free", order: 115, active: true, focal: "78% 50%" },
  { id: "hypnotic-fishbowl", name: "Hypnotic Fishbowl", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 116, active: true, focal: "55% 50%" },
  { id: "behind-blue-eyes", name: "Behind Blue Eyes", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 117, active: true, focal: "61% 50%" },
  { id: "unbreakable-bub", name: "Unbreakable, bub.", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 118, active: true, focal: "65% 50%" },
  { id: "parks-wreck", name: "Parks & Wreck", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 119, active: true, focal: "70% 50%" },

  { id: "see-no-evil", name: "See no Evil", description: "Free for everyone.", level: 1, unlock: "free", order: 120, active: true, focal: "57% 45%" },
  { id: "no-mercy", name: "No Mercy", description: "Exclusive to the SUPER_HERO Cover Pack.", level: 1, unlock: "super_hero", order: 121, active: true, focal: "59% 55%" },
  { id: "magnetos-last-stand", name: "Magneto’s Last Stand", description: "Free for everyone.", level: 1, unlock: "free", order: 122, active: true, focal: "54% 54%" },
  { id: "sentinel-down", name: "Sentinel Down", description: "Free for everyone.", level: 1, unlock: "free", order: 123, active: true, focal: "49% 45%" },

  // Color covers — free for every collector after their first card.
  { id: "color-gamma-green", name: "Gamma Green", description: "Bold radioactive green.", level: 1, unlock: "first_card", active: true, swatch: color("#052e16", "#16a34a") },
  { id: "color-shield-blue", name: "Shield Blue", description: "Star-spangled blue.", level: 1, unlock: "first_card", active: true, swatch: color("#0b1f4d", "#2563eb") },
  { id: "color-royal-purple", name: "Royal Purple", description: "Deep villainous purple.", level: 1, unlock: "first_card", active: true, swatch: color("#2e1065", "#7c3aed") },
  { id: "color-solar-orange", name: "Solar Orange", description: "Blazing flame orange.", level: 1, unlock: "first_card", active: true, swatch: color("#7c2d12", "#f97316") },
  { id: "color-sunburst-gold", name: "Sunburst Gold", description: "Golden-age gold.", level: 1, unlock: "first_card", active: true, swatch: color("#713f12", "#eab308") },
  { id: "color-magenta-pop", name: "Magenta Pop", description: "Hot pink, straight off the page.", level: 1, unlock: "first_card", active: true, swatch: color("#701a75", "#db2777") },
  { id: "color-teal-tide", name: "Teal Tide", description: "Undersea teal.", level: 1, unlock: "first_card", active: true, swatch: color("#134e4a", "#14b8a6") },
  { id: "color-ocean-deep", name: "Ocean Deep", description: "Deep-sea blue.", level: 1, unlock: "first_card", active: true, swatch: color("#082f49", "#0891b2") },
  { id: "color-arctic-silver", name: "Arctic Silver", description: "Cool chrome silver.", level: 1, unlock: "first_card", active: true, swatch: color("#1e293b", "#94a3b8") },
  { id: "color-midnight", name: "Midnight", description: "Stealthy black.", level: 1, unlock: "first_card", active: true, swatch: color("#000000", "#3f3f46") },
  { id: "color-hero-duo", name: "Hero Duo", description: "Classic blue and red.", level: 1, unlock: "first_card", active: true, swatch: color("#1e40af", "#dc2626") },
  { id: "color-sunset", name: "Sunset Strike", description: "Purple fading into orange.", level: 1, unlock: "first_card", active: true, swatch: color("#5b21b6", "#f97316") },
  { id: "color-emerald-gold", name: "Emerald & Gold", description: "Green and gold, regal and sly.", level: 1, unlock: "first_card", active: true, swatch: color("#064e3b", "#ca8a04") },
  { id: "color-cosmic-violet", name: "Cosmic Violet", description: "Starry blue into violet.", level: 1, unlock: "first_card", active: true, swatch: color("#0f172a", "#9333ea") },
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

/** Active covers a collector at `level` qualifies for by level alone (excludes color covers). */
export function coversForLevel(level: number): VaultCover[] {
  return activeVaultCovers().filter((c) => !c.unlock && c.level <= level);
}

/** Active color covers unlocked by adding a first card. */
export function firstCardCovers(): VaultCover[] {
  return activeVaultCovers().filter((c) => c.unlock === "first_card");
}

/**
 * Level-earned covers a collector has unlocked beyond the original red — the
 * count the Vault Covers announcement shows. Color covers (free after a first
 * card) are not counted, matching the gallery's "N of M unlocked" figure.
 */
export function earnedLevelCoverCount(covers: ReadonlyArray<{ id: string; unlocked: boolean; unlock?: string }>): number {
  return covers.filter((c) => c.unlocked && !c.unlock && c.id !== ORIGINAL_COVER_ID).length;
}

/** Covers whose level falls in (fromLevel, toLevel] — used for level-up notifications. */
export function coversUnlockedBetween(fromLevel: number, toLevel: number): VaultCover[] {
  return activeVaultCovers().filter((c) => !c.unlock && c.level > fromLevel && c.level <= toLevel && c.id !== ORIGINAL_COVER_ID);
}

/**
 * The cover id a profile should actually display: a selected, still-active
 * cover, otherwise the original red banner (represented as null).
 */
export function displayableCoverId(selected: string | null | undefined, ownerPlan?: string): string | null {
  const c = getVaultCover(selected);
  if (!c || !c.active || c.id === ORIGINAL_COVER_ID || (c.unlock === "super_hero" && ownerPlan !== "SUPER_HERO")) return null;
  return c.id;
}
