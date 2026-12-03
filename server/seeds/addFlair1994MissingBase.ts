import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';

/**
 * Owner-supplied 1994 Flair Marvel Annual checklist: base cards 135–149 have no
 * printed number on the card, so they were never imported. Adds the 15 cards
 * by their checklist position (no images) and corrects the set total to 150.
 * Existing cards (including the two printed #8 cards and no #6) are untouched.
 */
export const FLAIR_1994_BASE_SLUG = '1994-1994-flair-marvel-annual-base';
export const FLAIR_1994_MISSING: ReadonlyArray<readonly [string, string]> = [
  ['135', 'Carnage'],
  ['136', 'Venom'],
  ['137', 'Spider-Demon'],
  ['138', 'Shriek'],
  ['139', 'Spider-Man'],
  ['140', 'Venom Lives'],
  ['141', 'Cyclops'],
  ['142', 'Jean Grey'],
  ['143', 'Bishop'],
  ['144', 'Warpath'],
  ['145', 'Rogue'],
  ['146', 'Domino'],
  ['147', 'Boom Boom'],
  ['148', 'Wolverine'],
  ['149', 'Havok'],
];

export async function addFlair1994MissingBase(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('add_flair_1994_missing_base'))`);
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, '1994-flair-marvel-annual'));
    const [base] = await tx.select().from(cardSets).where(eq(cardSets.slug, FLAIR_1994_BASE_SLUG));
    if (!main || !base) return false; // catalog not present in this environment
    if (base.mainSetId !== main.id || base.year !== 1994 || base.archivedAt) {
      throw new Error('1994 Flair base identity mismatch');
    }
    const live = await tx.select({ cardNumber: cards.cardNumber, name: cards.name })
      .from(cards).where(and(eq(cards.setId, base.id), isNull(cards.archivedAt)));
    const byNumber = new Map(live.map(c => [c.cardNumber, c.name.toLowerCase()]));
    // Anchor checks: this really is the owner's checklist.
    if (byNumber.get('1') !== 'the thing' || byNumber.get('134') !== 'justice' || byNumber.get('150') !== 'checklist') {
      throw new Error('1994 Flair base checklist mismatch');
    }
    const toAdd = FLAIR_1994_MISSING.filter(([num]) => !byNumber.has(num));
    // A card already at a position must be the expected one; never duplicate or overwrite.
    for (const [num, name] of FLAIR_1994_MISSING) {
      const existing = byNumber.get(num);
      if (existing && existing !== name.toLowerCase()) throw new Error(`1994 Flair #${num} is "${existing}", expected "${name}"`);
    }
    if (toAdd.length) {
      await tx.insert(cards).values(toAdd.map(([cardNumber, name]) => ({
        setId: base.id, cardNumber, name, rarity: 'Common', isInsert: false,
      })));
    }
    const total = live.length + toAdd.length;
    if (base.totalCards !== total) await tx.update(cardSets).set({ totalCards: total }).where(eq(cardSets.id, base.id));
    return toAdd.length > 0;
  });
}
