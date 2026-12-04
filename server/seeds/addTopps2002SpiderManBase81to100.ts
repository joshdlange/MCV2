import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';

/**
 * Owner-supplied 2002 Topps Spider-Man (movie) checklist: the base subset is
 * 100 cards, but only #1–80 were imported. Adds #81–100 with the owner's names
 * and corrects the set total to 100. Existing cards are untouched.
 * #81 and #83 reuse the verified front images from the archived legacy
 * "marvel 2002 topps spider man movie" set (matched by slug + number + name).
 */
export const TOPPS_2002_SM_BASE_SLUG = '2002-topps-spider-man-2002-topps-spider-man-base';
const LEGACY_SLUG = 'marvel-2002-topps-spider-man-movie';
const IMAGE_FROM_LEGACY: Record<string, string> = { '81': 'spider-man forever', '83': 'directing a super-hero' };

export const TOPPS_2002_SM_MISSING: ReadonlyArray<readonly [string, string]> = [
  ['81', 'Spider-Man Forever!'],
  ['82', 'From Comics to Screen'],
  ['83', 'Directing a Super-Hero'],
  ['84', 'When Evil Meets Good'],
  ['85', "Inside Osborn's Psyche"],
  ['86', 'Eight-Legged Movie Stars'],
  ['87', "He's Spider-Man"],
  ['88', 'MJ in a Jam... Again'],
  ['89', 'A Moving Making Challenge'],
  ['90', 'Making Metropolitan Mayhem'],
  ['91', "What's he doing here - did he kill somebody or"],
  ['92', 'Let\'s see now. "CAUGHT IN THE ACT: SPIDER-MAN'],
  ['93', "What do you mean, 'he didn't kidnap this guy,"],
  ['94', 'Okay, so when you\'re right, you\'re right. "The'],
  ['95', "The Daily Bugle isn't some two-bit scandal rag"],
  ['96', 'How did a greenhorn like Parker manage to get'],
  ['97', 'I think it\'s time to run our "anti-web" campai'],
  ['98', "Who's the kook with the glasses? Maybe he's go"],
  ['99', 'The idea of that wall crawling menace trying t'],
  ['100', 'Checklist'],
];

export async function addTopps2002SpiderManBase81to100(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('add_topps_2002_spider_man_base_81_100'))`);
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, '2002-topps-spider-man'));
    const [base] = await tx.select().from(cardSets).where(eq(cardSets.slug, TOPPS_2002_SM_BASE_SLUG));
    if (!main || !base) return false; // catalog not present in this environment
    if (base.mainSetId !== main.id || base.year !== 2002 || base.archivedAt) {
      throw new Error('2002 Topps Spider-Man base identity mismatch');
    }
    const live = await tx.select({ cardNumber: cards.cardNumber, name: cards.name })
      .from(cards).where(and(eq(cards.setId, base.id), isNull(cards.archivedAt)));
    const byNumber = new Map(live.map(c => [c.cardNumber, c.name.toLowerCase()]));
    // Anchor checks: this really is the owner's checklist.
    if (!byNumber.get('1')?.startsWith('a movie at last') || byNumber.get('80') !== 'remembering loved ones') {
      throw new Error('2002 Topps Spider-Man base checklist mismatch');
    }
    for (const [num, name] of TOPPS_2002_SM_MISSING) {
      const existing = byNumber.get(num);
      if (existing && existing !== name.toLowerCase()) throw new Error(`2002 Topps Spider-Man #${num} is "${existing}", expected "${name}"`);
    }
    const toAdd = TOPPS_2002_SM_MISSING.filter(([num]) => !byNumber.has(num));
    if (toAdd.length) {
      const images = new Map<string, string>();
      const [legacy] = await tx.select({ id: cardSets.id }).from(cardSets).where(eq(cardSets.slug, LEGACY_SLUG));
      if (legacy) {
        const rows = await tx.select({ cardNumber: cards.cardNumber, name: cards.name, front: cards.frontImageUrl })
          .from(cards).where(and(eq(cards.setId, legacy.id), inArray(cards.cardNumber, Object.keys(IMAGE_FROM_LEGACY))));
        for (const r of rows) {
          if (r.front && r.name.toLowerCase() === IMAGE_FROM_LEGACY[r.cardNumber]) images.set(r.cardNumber, r.front);
        }
      }
      await tx.insert(cards).values(toAdd.map(([cardNumber, name]) => ({
        setId: base.id, cardNumber, name, rarity: 'Common', isInsert: false,
        frontImageUrl: images.get(cardNumber) ?? null,
      })));
    }
    const total = live.length + toAdd.length;
    if (base.totalCards !== total) await tx.update(cardSets).set({ totalCards: total }).where(eq(cardSets.id, base.id));
    return toAdd.length > 0;
  });
}
