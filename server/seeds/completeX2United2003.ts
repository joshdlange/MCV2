import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { adminAuditLogs, mainSets, cardSets, cards } from '../../shared/schema';
import checklist from './x2United2003.json';

const slug = '2003-topps-x2-x-men-united';
const marker = 'owner_x2_united_2003_checklist';
const baseSlug = '2003-topps-x2:-x-men-united-2003-topps-x2:-x-men-united-base';
const priorRoot = 'https://res.cloudinary.com/dgu7hjfvn/image/upload/';
// Only replace the three reviewed fronts; never replace a newer submission.
const replacements: Record<string, [string,string]> = {
  'x-treme-foil:9': ['v1775631587/marvel-cards/card_337310_1775631587229.jpg', '/2003-x2-foil-wolverine.png'],
  'x-citing-clear:C1': ['v1775631658/marvel-cards/card_337297_1775631657784.jpg', '/2003-x2-clear-magneto.png'],
  'x2-movie-memorabilia:NNO': ['v1775631666/marvel-cards/card_337296_1775631665180.jpg', '/2003-x2-costume-lady-deathstrike.png'],
};

export async function completeX2United2003(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main?.isActive || main.archivedAt) throw Error('Review X2 master');
    const sets = await tx.select().from(cardSets).where(eq(cardSets.mainSetId,main.id)).orderBy(cardSets.id).for('update');
    if (sets.length !== 6 || sets.some(s => !s.isActive || s.archivedAt || s.year !== 2003))
      throw Error('Review X2 subset mapping');
    const prior = await tx.select().from(cards).where(inArray(cards.setId,sets.map(s=>s.id))).for('update');
    const additions: (typeof cards.$inferInsert)[] = [];
    let updated = 0;
    for (const [key, rows] of Object.entries(checklist)) {
      const set = sets.find(s => s.slug === (key === 'base' ? baseSlug : `2003-${slug}-${key}`));
      if (!set) throw Error(`Missing X2 subset ${key}`);
      const existing = prior.filter(c => c.setId === set.id);
      const numbers = new Map(existing.map(c => [c.cardNumber,c]));
      if (existing.length !== numbers.size || new Set(rows.map(r=>r[0])).size !== rows.length)
        throw Error(`Duplicate X2 number in ${key}`);
      for (const [cardNumber,name,notes] of rows) {
        const old = numbers.get(cardNumber);
        const image = replacements[`${key}:${cardNumber}`];
        if (!old) {
          if (image) throw Error(`Missing X2 image target ${key}`);
          additions.push({setId:set.id,cardNumber,name,description:notes || null,
            isInsert:key !== 'base',rarity:key === 'base' ? 'Common' : 'Insert'});
          continue;
        }
        numbers.delete(cardNumber);
        const shawn = key === 'autographs' && cardNumber === 'NNO' && old.name === 'Shawn Ashmore';
        if (old.archivedAt || (old.name !== name && !shawn)) throw Error(`Review X2 ${key} ${cardNumber}`);
        if (image) {
          const [priorPath,to] = image;
          if (old.frontImageUrl !== priorRoot + priorPath) throw Error(`X2 front changed: ${key} ${cardNumber}`);
          await tx.update(cards).set({frontImageUrl:to,updatedAt:new Date()}).where(eq(cards.id,old.id));
          await tx.insert(adminAuditLogs).values({actionType:'owner_x2_front_replace',entityType:'card',
            entityId:old.id,entityName:old.name,notes:JSON.stringify({side:'front',from:old.frontImageUrl,to,subset:key,cardNumber})});
          updated++;
        }
      }
      if (numbers.size) throw Error(`Unexpected X2 entries in ${key}`);
      if (set.totalCards !== rows.length) await tx.update(cardSets).set({totalCards:rows.length}).where(eq(cardSets.id,set.id));
    }
    if (updated !== 3 || additions.length + prior.length !== 103) throw Error('Incomplete X2 coverage');
    if (additions.length) await tx.insert(cards).values(additions);
    return additions.length;
  });
}
