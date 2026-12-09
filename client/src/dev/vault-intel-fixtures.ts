import type { VaultIntelInsight } from "@/components/dashboard/vault-intel";

// DEV-ONLY sample insights for the Vault Intel design preview. Card names,
// sets, images, prices and catalog counts are real production catalog facts
// (read-only lookup, Dec 9 2026); personal counts are sample values.
const CDN = "https://res.cloudinary.com/dgu7hjfvn/image/upload";

const established: VaultIntelInsight[] = [
  {
    key: "set_completion:2576",
    type: "set_completion",
    kind: "Set progress",
    headline: "Three cards from completing 1966 Donruss Marvel Super Heroes",
    detail: "You own 63 of 66. Still missing #7 Captain America, #23 Daredevil and #41 Spider-Man.",
    images: [
      { src: `${CDN}/v1772498778/mcv/sets/1966%20Donruss%20Marvel%20Super%20Heroes/Marvel_Super_Heroes_1966_7.jpg`, alt: "Captain America #7" },
      { src: `${CDN}/v1772498509/mcv/sets/1966%20Donruss%20Marvel%20Super%20Heroes/Marvel_Super_Heroes_1966_23.jpg`, alt: "Daredevil #23" },
      { src: `${CDN}/v1772498680/mcv/sets/1966%20Donruss%20Marvel%20Super%20Heroes/Marvel_Super_Heroes_1966_41.jpg`, alt: "Spider-Man #41" },
    ],
    progress: { owned: 63, total: 66 },
    action: { label: "See missing cards", href: "/my-collection" },
  },
  {
    key: "valuable_card:18550",
    type: "valuable_card",
    kind: "Top card",
    headline: "Your Wolverine 3-D Hologram is your most valuable card",
    detail: "1994 Fleer Marvel Universe · 3-D Holograms #2",
    note: "Estimated $81 from current eBay asking prices · updated Dec 9",
    images: [{ src: `${CDN}/v1772495150/mcv/sets/1994%20Fleer%20Marvel%20Universe/Marvel_Universe_1994_Holograms_2.jpg`, alt: "Wolverine 3-D Hologram #2" }],
    action: { label: "Collection value", href: "/collection/value" },
  },
  {
    key: "rare_owned:19381",
    type: "rare_owned",
    kind: "Seldom seen",
    headline: "Only 2 MCV collectors own this Iron Man",
    detail: "1995 Fleer Marvel Masterpieces · E-Motion Signature Series #52",
    note: "Based on collections tracked in Marvelous Card Vault, not market-wide print rarity.",
    images: [{ src: `${CDN}/v1749600389/marvel-cards/hbnivf3bzlq6apvvf86h.jpg`, alt: "Iron Man #52" }],
    action: { label: "View card", href: "/my-collection" },
  },
  {
    key: "missing_images",
    type: "missing_images",
    kind: "Archive",
    headline: "Some of your cards still have no catalog photo",
    detail: "Most are 2026 Topps Marvel Neon parallels. A photo of your copy helps everyone who owns them.",
    stat: { value: "14", caption: "cards without a photo" },
    action: { label: "Show these cards", href: "/my-collection" },
  },
  {
    key: "new_catalog_cards:2026-topps-vault-marvel",
    type: "new_catalog_cards",
    kind: "Catalog update",
    headline: "1,427 cards joined 2026 Topps Vault Marvel",
    detail: "Added in the last 90 days to a release you collect. Newest: Agatha Harkness.",
    images: [{ src: `${CDN}/v1793288166/marvel-cards/image-admin/card_566460_front_1793288165753_8paljugb.webp`, alt: "Agatha Harkness" }],
    action: { label: "Browse the set", href: "/browse" },
  },
];

const starter: VaultIntelInsight[] = [
  {
    key: "milestone:100",
    type: "milestone",
    kind: "Milestone",
    headline: "Six cards from 100 in your vault",
    detail: "Collectors join the Hundred Club at 100 different cards.",
    stat: { value: "94", caption: "of 100 cards" },
    progress: { owned: 94, total: 100 },
    action: { label: "Add cards", href: "/browse" },
  },
  {
    key: "valuable_card:17843",
    type: "valuable_card",
    kind: "Top card",
    headline: "Your Venom hologram leads your collection",
    detail: "1994 Fleer The Amazing Spider-Man · Holograms #3",
    note: "Estimated $100 from current eBay asking prices · updated Dec 9",
    images: [{ src: `${CDN}/v1749599108/marvel-cards/tos0cmtnjdnnxi5f31bq.jpg`, alt: "Venom Hologram #3" }],
    action: { label: "Collection value", href: "/collection/value" },
  },
  {
    key: "rare_owned:20924",
    type: "rare_owned",
    kind: "Seldom seen",
    headline: "Only 2 MCV collectors own this Apocalypse",
    detail: "1996 Ultra Marvel Onslaught #53",
    note: "Based on collections tracked in Marvelous Card Vault, not market-wide print rarity.",
    images: [{ src: `${CDN}/v1749601524/marvel-cards/pkzbjbygxkh4h3zlannn.jpg`, alt: "Apocalypse #53" }],
    action: { label: "View card", href: "/my-collection" },
  },
];

/** `intel` = insight type to feature first, or "single" for a one-insight vault. */
export function vaultIntelPreview(intel: string, scenario: string): VaultIntelInsight[] {
  const pool = scenario === "starter" ? starter : established;
  if (intel === "single") return [pool[0]];
  const at = Math.max(0, pool.findIndex((i) => i.type === intel));
  return [...pool.slice(at), ...pool.slice(0, at)];
}
