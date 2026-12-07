// Read-only export of the canonical card catalog for the bulk image standardization project.
// Usage: npx tsx scripts/catalog-images/export-catalog.ts [--prod]
//   --prod  reads the production database (NEON_DATABASE_URL) inside a READ ONLY transaction.
// Writes to generated-artifacts/catalog-export/: mcv-catalog-cards.csv, mcv-catalog-sets.csv,
// DATA-DICTIONARY.md. No collector identities — only aggregate owner/wishlist counts.
import pg from "pg";
import { mkdirSync, writeFileSync } from "node:fs";
import { compareCardNumbers } from "../../shared/cardNumberSort";

const prod = process.argv.includes("--prod");
const url = prod ? process.env.NEON_DATABASE_URL : process.env.DATABASE_URL;
if (!url) throw new Error("database URL missing");
const outDir = "generated-artifacts/catalog-export";
mkdirSync(outDir, { recursive: true });

// Manufacturer is not stored; it is derived from the master set name (brand keywords, first match).
const BRANDS: [RegExp, string][] = [
  [/upper deck/i, "Upper Deck"], [/topps/i, "Topps"], [/fleer|flair|ultra|skybox|sky box/i, "Fleer/SkyBox"],
  [/rittenhouse/i, "Rittenhouse"], [/panini/i, "Panini"], [/kakawow/i, "Kakawow"], [/card\.?fun/i, "Card.Fun"],
  [/impel/i, "Impel"], [/comic images/i, "Comic Images"], [/marvel ages|marvel universe/i, "Marvel/Fleer"],
  [/johnny lightning/i, "Johnny Lightning"], [/toy biz/i, "Toy Biz"], [/donruss/i, "Donruss"], [/score/i, "Score"],
  [/pepsi/i, "Pepsi"], [/finding unicorn/i, "Finding Unicorn"], [/\bmetal\b/i, "Fleer/SkyBox"], [/\bleaf\b/i, "Leaf"],
  [/ovaltine/i, "Ovaltine"], [/neca/i, "NECA"], [/milton bradley/i, "Milton Bradley"], [/clover press/i, "Clover Press"], [/slamco/i, "Slamco"], [/woolworths/i, "Woolworths"], [/zenka/i, "Zenka"], [/hasbro/i, "Hasbro"],
];
const manufacturer = (name: string | null) => (name && BRANDS.find(([re]) => re.test(name))?.[1]) || "";

const PLACEHOLDER = /card-placeholder|placeholder/i;
function imageInfo(u: string | null) {
  if (!u || !u.trim()) return { avail: "missing", host: "none" };
  if (PLACEHOLDER.test(u)) return { avail: "placeholder", host: "placeholder" };
  if (/res\.cloudinary\.com/i.test(u)) return { avail: "available", host: "cloudinary" };
  if (/comc\.com/i.test(u)) return { avail: "available", host: "comc" };
  if (u.startsWith("/")) return { avail: "available", host: "local_upload" };
  return { avail: "available", host: "external" };
}
// Serial numbering is not a stored field; this is a hint pulled from subset/card text (e.g. "/99", "1/1").
function serialHint(...texts: (string | null)[]) {
  for (const t of texts) {
    if (!t) continue;
    const m = t.match(/(?:#'?d\s*)?\/\s?(\d{1,5})\b|\b1\s*of\s*1\b|\bone of one\b|\bnumbered\b|#'d/i);
    if (m) return m[1] ? `/${m[1]}` : m[0];
  }
  return "";
}
const csv = (v: unknown) => {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const db = new pg.Client({ connectionString: url });
await db.connect();
await db.query("BEGIN READ ONLY");
const sets = (await db.query(`
  SELECT s.id, s.name, s.slug, s.year, s.total_cards, s.is_active, s.is_canonical, s.is_insert_subset,
         s.archived_at IS NOT NULL AS archived, s.main_set_id, m.name AS main_name, m.slug AS main_slug,
         m.is_active AS main_active, m.archived_at IS NOT NULL AS main_archived
  FROM card_sets s LEFT JOIN main_sets m ON m.id = s.main_set_id`)).rows;
const cards = (await db.query(`
  SELECT c.id, c.set_id, c.card_number, c.name, c.variation, c.is_insert, c.rarity, c.description,
         c.front_image_url, c.back_image_url, c.archived_at IS NOT NULL AS archived,
         COALESCE(o.n, 0) AS owners, COALESCE(w.n, 0) AS wishers
  FROM cards c
  LEFT JOIN (SELECT card_id, count(DISTINCT user_id) n FROM user_collections GROUP BY 1) o ON o.card_id = c.id
  LEFT JOIN (SELECT card_id, count(DISTINCT user_id) n FROM user_wishlists GROUP BY 1) w ON w.card_id = c.id`)).rows;
await db.query("COMMIT");
await db.end();

const setById = new Map(sets.map((s) => [s.id, s]));
// Checklist order: natural card-number order within the subset, card ID as tie-breaker.
const bySet = new Map<number, any[]>();
for (const c of cards) (bySet.get(c.set_id) ?? bySet.set(c.set_id, []).get(c.set_id)!).push(c);
const order = new Map<number, number>();
const activeCounts = new Map<number, { active: number; front: number; back: number }>();
for (const [setId, list] of bySet) {
  list.sort((a, b) => compareCardNumbers(a.card_number, b.card_number) || a.id - b.id);
  let i = 0;
  const cnt = { active: 0, front: 0, back: 0 };
  for (const c of list) {
    if (c.archived) continue;
    order.set(c.id, ++i);
    cnt.active++;
    if (imageInfo(c.front_image_url).avail === "available") cnt.front++;
    if (imageInfo(c.back_image_url).avail === "available") cnt.back++;
  }
  activeCounts.set(setId, cnt);
}
const status = (c: any, s: any) =>
  c.archived ? "archived_card"
  : !s ? "orphan_subset"
  : s.archived ? "archived_subset"
  : !s.is_active ? "inactive_subset"
  : s.main_set_id && (s.main_archived || s.main_active === false) ? "archived_master_set"
  : "active";

const cardHeader = ["mcv_card_id", "master_set_id", "master_set_name", "master_set_slug", "release_year", "manufacturer_derived",
  "subset_id", "subset_name", "subset_slug", "subset_is_insert", "card_number", "card_name", "variation", "is_insert", "rarity",
  "serial_numbering_hint", "checklist_order", "front_image_url", "front_image_status", "front_image_host",
  "back_image_url", "back_image_status", "distinct_owners", "distinct_wishlisters", "catalog_status"];
const rows = [cardHeader.join(",")];
cards.sort((a, b) => {
  const sa = setById.get(a.set_id), sb = setById.get(b.set_id);
  return (sa?.main_set_id ?? 0) - (sb?.main_set_id ?? 0) || a.set_id - b.set_id
    || compareCardNumbers(a.card_number, b.card_number) || a.id - b.id;
});
const statusCounts: Record<string, number> = {};
for (const c of cards) {
  const s = setById.get(c.set_id);
  const f = imageInfo(c.front_image_url), bk = imageInfo(c.back_image_url);
  const st = status(c, s);
  statusCounts[st] = (statusCounts[st] ?? 0) + 1;
  rows.push([c.id, s?.main_set_id, s?.main_name, s?.main_slug, s?.year, manufacturer(s?.main_name ?? s?.name),
    c.set_id, s?.name, s?.slug, s?.is_insert_subset, c.card_number, c.name, c.variation, c.is_insert, c.rarity,
    serialHint(s?.name, c.name, c.variation, c.description), order.get(c.id) ?? "",
    c.front_image_url, f.avail, f.host, c.back_image_url, bk.avail, c.owners, c.wishers, st].map(csv).join(","));
}
writeFileSync(`${outDir}/mcv-catalog-cards.csv`, rows.join("\n") + "\n");

const setHeader = ["record_type", "master_set_id", "master_set_name", "master_set_slug", "subset_id", "subset_name", "subset_slug",
  "release_year", "manufacturer_derived", "subset_is_insert", "subset_is_canonical", "stored_total_cards",
  "active_card_count", "active_with_front_image", "active_with_back_image", "status"];
const setRows = [setHeader.join(",")];
const mains = new Map<number, any[]>();
for (const s of sets) if (s.main_set_id) (mains.get(s.main_set_id) ?? mains.set(s.main_set_id, []).get(s.main_set_id)!).push(s);
const sortedSets = [...sets].sort((a, b) => (a.main_set_id ?? 1e9) - (b.main_set_id ?? 1e9) || a.id - b.id);
let lastMain: number | null = null;
for (const s of sortedSets) {
  if (s.main_set_id && s.main_set_id !== lastMain) {
    lastMain = s.main_set_id;
    const subs = mains.get(s.main_set_id)!;
    const live = subs.filter((x) => !x.archived && x.is_active);
    const sum = (k: "active" | "front" | "back") => live.reduce((n, x) => n + (activeCounts.get(x.id)?.[k] ?? 0), 0);
    setRows.push(["master_set", s.main_set_id, s.main_name, s.main_slug, "", "", "", s.year, manufacturer(s.main_name), "", "",
      live.reduce((n, x) => n + (x.total_cards ?? 0), 0), sum("active"), sum("front"), sum("back"),
      s.main_archived || s.main_active === false ? "archived" : "active"].map(csv).join(","));
  }
  const k = activeCounts.get(s.id) ?? { active: 0, front: 0, back: 0 };
  setRows.push(["subset", s.main_set_id, s.main_name, s.main_slug, s.id, s.name, s.slug, s.year, manufacturer(s.main_name ?? s.name),
    s.is_insert_subset, s.is_canonical, s.total_cards, k.active, k.front, k.back,
    s.archived ? "archived" : !s.is_active ? "inactive" : "active"].map(csv).join(","));
}
writeFileSync(`${outDir}/mcv-catalog-sets.csv`, setRows.join("\n") + "\n");

const stamp = new Date().toISOString();
writeFileSync(`${outDir}/DATA-DICTIONARY.md`, `# MCV catalog export — data dictionary

Exported ${stamp} from the ${prod ? "PRODUCTION" : "development"} database (read-only transaction).
Cards: ${cards.length} rows, one per unique MCV card ID. Status breakdown: ${Object.entries(statusCounts).map(([k, v]) => `${k} ${v}`).join(", ")}.
No collector identities are included — only per-card counts.

## Hierarchy
- **Master set** (\`master_set_*\`): the product release, e.g. "2025 Topps Chrome Deadpool". A small number of subsets have no master set (blank master columns).
- **Subset** (\`subset_*\`): a checklist within the master set — base, inserts, and every parallel. **Parallels are separate subsets** (e.g. "… Gold Refractor"), each with its own card IDs. A parallel copy of a base card is a different MCV card ID; always match on subset + number.
- \`variation\` is a free-text card-level field; it is currently unused in production (empty), so parallel identity comes from the subset.

## Columns (mcv-catalog-cards.csv)
- \`mcv_card_id\` — permanent internal ID. The only key the importer will accept.
- \`card_number\` — exactly as stored (text). Alphanumeric numbers and leading zeros are preserved (\`007\`, \`AU-3\`, \`P1\`). Open in a text editor or import as text; spreadsheets may strip zeros.
- \`release_year\` — the subset's year.
- \`manufacturer_derived\` — NOT stored in MCV; derived from the master set name by brand keyword (Topps, Upper Deck, Fleer/SkyBox, Rittenhouse, Panini…). Blank when no brand word appears (mostly older/odd releases such as \"Marvel 1992 X-Men Series 1\").
- \`subset_is_insert\` / \`is_insert\` — insert flags at subset and card level.
- \`serial_numbering_hint\` — NOT a stored field. Pulled from subset/card text when it contains "/99", "1 of 1", "numbered", etc. Blank does not mean unnumbered.
- \`checklist_order\` — 1-based position within the subset using MCV's natural card-number sort (1, 2, 10; AU-3 before AU-24), card ID as tie-breaker. MCV does not store an official printed checklist order, so this can differ from the manufacturer's sheet for unusual numbering (letter-only codes, mixed prefixes). Blank for archived cards.
- \`front_image_status\` / \`back_image_status\`:
  - \`available\` — a real image URL is stored.
  - \`placeholder\` — the generic "card placeholder" image; treat as missing.
  - \`missing\` — no URL.
  Availability means a URL is stored; it does not guarantee the remote file is still reachable.
- \`front_image_host\` — \`cloudinary\` (MCV's hosting), \`comc\`, \`external\`, \`placeholder\`, \`none\`.
- \`distinct_owners\` / \`distinct_wishlisters\` — number of distinct collectors with the card in their collection / wishlist.
- \`catalog_status\`:
  - \`active\` — valid import target.
  - \`archived_card\` — card retired (merged/duplicate). Do not target.
  - \`archived_subset\` / \`inactive_subset\` / \`archived_master_set\` — the card's subset or set is retired or hidden. Do not target without owner review.
  - \`orphan_subset\` — subset missing (should not occur).

## mcv-catalog-sets.csv
One \`master_set\` row followed by its \`subset\` rows. \`stored_total_cards\` is the expected count recorded on the subset (may be 0/stale for older imports); \`active_card_count\` is the live count of active cards. Front/back counts include only \`available\` images on active cards. Master-set rows total their active subsets.
`);
console.log(`cards ${cards.length}`, statusCounts, `sets ${sets.length}`, `wrote ${outDir}`);
