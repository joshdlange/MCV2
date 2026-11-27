import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards, adminAuditLogs } from '../../shared/schema';
import { applyCardMergePairs } from './mergeDuplicateLegacySets';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Card = typeof cards.$inferSelect;

export const MASTERPIECES_WHAT_IF_2016_MARKER = 'repair_masterpieces_what_if_2016';
const masterSlug = '2016-upper-deck-marvel-masterpieces';
const prefix = '2016 Upper Deck Marvel Masterpieces - ';
const regularSlug = '2016-2016-upper-deck-marvel-masterpieces-what-if';
const variants = ['Autograph', 'Printing Plates Black', 'Printing Plates Cyan', 'Printing Plates Magenta', 'Printing Plates Yellow'];
const slugPart = (v: string) => v.toLowerCase().replace(/ /g, '-');
// Older legacy-import buckets (empty plates; a 5-card autograph partial) and
// the newer complete 90-card buckets that collectors already reference.
const legacySlug = (v: string) => `2016-2016-upper-deck-marvel-masterpieces-what-if-${slugPart(v)}`;
const survivorSlug = (v: string) => `2016-upper-deck-marvel-masterpieces-what-if-${slugPart(v)}`;

// Owner-supplied Black printing-plate photos, matched against regular What If... artwork.
export const blackPlateImages = [
  { number: '81', name: 'Thor', attachment: 'image_1795277096700.png',
    url: 'https://res.cloudinary.com/dgu7hjfvn/image/upload/v1795752122/image-admin/catalog-imports/2016-what-if-plate-black-thor-81.png' },
  { number: '51', name: 'Rocket Raccoon', attachment: 'image_1795277088300.png',
    url: 'https://res.cloudinary.com/dgu7hjfvn/image/upload/v1795752122/image-admin/catalog-imports/2016-what-if-plate-black-rocket-51.png' },
  { number: '48', name: 'Scarlet Witch', attachment: 'image_1795277092225.png',
    url: 'https://res.cloudinary.com/dgu7hjfvn/image/upload/v1795752123/image-admin/catalog-imports/2016-what-if-plate-black-scarlet-witch-48.png' },
];

const fail = (m: string): never => { throw new Error(`2016 Masterpieces What If repair: ${m}`); };

/** Consolidates duplicate What If... parallel buckets; never merges plates into regular What If.... */
export async function repairMasterpiecesWhatIf2016Tx(tx: Tx) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${MASTERPIECES_WHAT_IF_2016_MARKER}))`);
  if ((await tx.execute(sql`SELECT 1 FROM startup_migrations WHERE name=${MASTERPIECES_WHAT_IF_2016_MARKER}`)).rows.length)
    return { repaired: false };
  const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, masterSlug));
  if (!main) return { repaired: false, skipped: true };
  const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId, main.id));
  const bySlug = (slug: string) => children.find(s => s.slug === slug) ?? fail(`missing ${slug}`);

  const regular = bySlug(regularSlug);
  const regularCards = await tx.select().from(cards).where(eq(cards.setId, regular.id));
  const names = new Map<string, string>();
  for (const c of regularCards) {
    if (c.archivedAt) continue;
    if (names.has(c.cardNumber)) fail(`duplicate regular #${c.cardNumber}`);
    names.set(c.cardNumber, c.name);
  }
  if (names.size !== 90 || [...Array(90)].some((_, i) => !names.has(String(i + 1)))) fail('regular checklist is not 1-90');

  const before = { legacyCards: 0, archivedSets: 0, merged: 0, renamedCards: 0 };
  const survivors = new Map<string, Card[]>();
  for (const v of variants) {
    const legacy = bySlug(legacySlug(v));
    const survivor = bySlug(survivorSlug(v));
    for (const s of [legacy, survivor]) if (s.archivedAt || !s.isActive || s.year !== 2016) fail(`${s.slug} not active`);
    if (legacy.name !== `${prefix}What If... ${v}` ||
        ![`${prefix}What If... - ${v}`, `${prefix}What If... ${v}`].includes(survivor.name)) fail(`${v} name conflict`);

    // Survivor: exactly 1-90 matching the regular checklist (autographs may carry the import's "AU," suffix).
    const rows = (await tx.select().from(cards).where(eq(cards.setId, survivor.id))).filter(c => !c.archivedAt);
    const seen = new Set<string>();
    for (const c of rows) {
      const expected = names.get(c.cardNumber);
      const ok = expected && (c.name === expected || (v === 'Autograph' && c.name === `${expected}AU,`));
      if (!ok || seen.has(c.cardNumber)) fail(`${v} survivor card #${c.cardNumber} "${c.name}"`);
      seen.add(c.cardNumber);
    }
    if (seen.size !== 90) fail(`${v} survivor has ${seen.size} cards`);
    const suffixed = rows.filter(c => c.name !== names.get(c.cardNumber));
    for (const c of suffixed) {
      await tx.update(cards).set({ name: names.get(c.cardNumber)! }).where(eq(cards.id, c.id));
    }
    before.renamedCards += suffixed.length;
    survivors.set(v, rows);

    // Legacy bucket: only cards that match the checklist may be folded into the survivor.
    const legacyRows = await tx.select().from(cards).where(eq(cards.setId, legacy.id));
    const pairs: Array<{ dup: number; surv: number }> = [];
    for (const c of legacyRows) {
      if (c.archivedAt) continue;
      if (names.get(c.cardNumber) !== c.name) fail(`legacy ${v} card #${c.cardNumber} "${c.name}" is not a checklist duplicate`);
      pairs.push({ dup: c.id, surv: rows.find(r => r.cardNumber === c.cardNumber)!.id });
    }
    before.legacyCards += legacyRows.length;
    await applyCardMergePairs(tx, pairs, MASTERPIECES_WHAT_IF_2016_MARKER, { imageTransferMode: 'missing-only', preserveCollectionMetadata: true });
    before.merged += pairs.length;
    await tx.update(cardSets).set({ isActive: false, archivedAt: new Date(), totalCards: 0 }).where(eq(cardSets.id, legacy.id));
    await tx.update(cardSets).set({ name: `${prefix}What If... ${v}`, totalCards: 90 }).where(eq(cardSets.id, survivor.id));
    before.archivedSets++;
  }

  const left = await tx.execute(sql`
    SELECT count(*)::int n FROM cards WHERE archived_at IS NULL
      AND set_id IN (SELECT id FROM card_sets WHERE slug IN (${sql.join(variants.map(v => sql`${legacySlug(v)}`), sql`, `)}))`);
  if (Number(left.rows[0].n) !== 0) fail('legacy buckets still hold live cards');

  const black = survivors.get('Printing Plates Black')!;
  for (const img of blackPlateImages) {
    const card = black.find(c => c.cardNumber === img.number);
    if (!card || card.name !== img.name) fail(`Black plate #${img.number} identity`);
    const [current] = await tx.select().from(cards).where(eq(cards.id, card!.id));
    if (current.frontImageUrl === img.url) continue;
    if (current.frontImageUrl) fail(`Black plate #${img.number} already has a different image`);
    await tx.update(cards).set({ frontImageUrl: img.url }).where(eq(cards.id, current.id));
    await tx.insert(adminAuditLogs).values({
      actionType: 'card_image_update', entityType: 'card', entityId: current.id,
      entityName: `${img.name} #${img.number} (What If... Printing Plates Black)`,
      notes: JSON.stringify({ source: MASTERPIECES_WHAT_IF_2016_MARKER, attachment: img.attachment,
        sides: ['front'], oldFrontImageUrl: null, newFrontImageUrl: img.url }),
    });
  }

  await tx.insert(adminAuditLogs).values({
    actionType: MASTERPIECES_WHAT_IF_2016_MARKER, entityType: 'main_set', entityId: main.id, entityName: main.name,
    notes: JSON.stringify({ ...before, images: blackPlateImages.map(i => `#${i.number}`) }),
  });
  await tx.execute(sql`INSERT INTO startup_migrations(name) VALUES(${MASTERPIECES_WHAT_IF_2016_MARKER})`);
  return { repaired: true, ...before };
}

export async function repairMasterpiecesWhatIf2016(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(tx => repairMasterpiecesWhatIf2016Tx(tx));
}

export const masterpiecesWhatIfSlugs = { regularSlug, legacySlug, survivorSlug, variants };
