import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';
import checklist from './spiderMan3Checklist.json';

const slug = '2007-rittenhouse-spider-man-3';
const marker = 'owner_rittenhouse_spider_man_3_2007';
const newGroups = new Set([
  'checklist', 'case-topper-costume-cards', 'dealer-incentive-autograph-costume-card',
  '2008-expansion-set-a-autograph-card', '2008-expansion-set-a-costume-cards',
  '2008-expansion-set-b-lenticular-cards', '2008-expansion-set-b-prop-relic-cards',
]);
// Keep the two legacy NNO identities. New cards in those subsets start at NNO2.
const legacy: Record<string,string> = {
  autographs: 'Avi AradAU', 'dealer-incentive-sketches': 'Jonathan D. GordonSKH',
};

export async function completeSpiderMan3(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main?.isActive || main.archivedAt || main.name !== '2007 Rittenhouse Spider-Man 3')
      throw Error('Review Spider-Man 3 master');
    const sets = await tx.select().from(cardSets).where(eq(cardSets.mainSetId,main.id)).orderBy(cardSets.id).for('update');
    if (sets.length !== 10 || sets.some(s=>!s.isActive || s.archivedAt || s.year !== 2007))
      throw Error('Review Spider-Man 3 subset changes');
    const prior = await tx.select().from(cards).where(inArray(cards.setId,sets.map(s=>s.id))).for('update');
    const additions: (typeof cards.$inferInsert)[] = [];
    let matched = 0;
    for (const [key, {label,rows}] of Object.entries(checklist)) {
      const target = key === 'base' ? `${slug}-${slug}-base` : `${slug}-${key}`;
      let set = sets.find(s=>s.slug===target);
      if (newGroups.has(key)) {
        if (set) throw Error(`Unexpected existing subset ${key}`);
        [set] = await tx.insert(cardSets).values({
          mainSetId:main.id, name:`${main.name} - ${label}`, slug:target,
          year:key.startsWith('2008-') ? 2008 : 2007, isInsertSubset:true,
          isCanonical:true, canonicalSource:'owner_checklist', totalCards:rows.length,
        }).returning();
      }
      if (!set) throw Error(`Missing Spider-Man 3 subset ${key}`);
      const existing = prior.filter(c=>c.setId===set.id);
      const byNumber = new Map(existing.map(c=>[c.cardNumber,c]));
      if (existing.length !== byNumber.size || rows.length !== new Set(rows.map(r=>r[0])).size)
        throw Error(`Duplicate numbers in ${key}`);
      for (const [cardNumber,name,note] of rows) {
        const old = byNumber.get(cardNumber);
        if (old) {
          // Printed numbers identify inserts even where the captions differ.
          if (old.archivedAt || (cardNumber.startsWith('NNO') && (cardNumber !== 'NNO' || legacy[key] !== old.name)))
            throw Error(`Review ${key} ${cardNumber}`);
          byNumber.delete(cardNumber);
          matched++;
        } else {
          additions.push({setId:set.id,cardNumber,name,description:note || null,
            isInsert:key !== 'base',rarity:key === 'base' ? 'Common' : 'Insert'});
        }
      }
      if (byNumber.size) throw Error(`Unmatched Spider-Man 3 entries in ${key}`);
      if (set.totalCards !== rows.length) await tx.update(cardSets).set({totalCards:rows.length}).where(eq(cardSets.id,set.id));
    }
    if (matched !== 40 || additions.length !== 105 || checklist.base.rows.length !== 70)
      throw Error('Review Spider-Man 3 checklist coverage');
    await tx.insert(cards).values(additions);
    return additions.length;
  });
}
