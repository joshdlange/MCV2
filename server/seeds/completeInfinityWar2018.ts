import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';
import checklist from './infinityWar2018.json';

const slug = '2018-upper-deck-marvel-avengers-infinity-war';
const marker = 'owner_infinity_war_2018_checklist';
// CSV groups are mapped to existing catalog subsets. Film Cels and Metals share
// their respective SP runs; die-cuts and relics have identical numbers but separate IDs.
// Each row: supplied title, notes, optional reviewed catalog title to preserve.
const groups: Record<string, Record<string, string[]>> = checklist;

export async function completeInfinityWar2018(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main?.isActive || main.archivedAt) throw Error('Review Infinity War master');
    const keys = Object.keys(groups).map(k => `2018-${slug}-${k}`);
    const sets = await tx.select().from(cardSets).where(inArray(cardSets.slug, keys)).orderBy(cardSets.id).for('update');
    if (sets.length !== 27 || sets.length !== keys.length || sets.some(s => !s.isActive || s.archivedAt || s.year !== 2018 || s.mainSetId !== main.id))
      throw Error('Review Infinity War subset mapping');
    const existing = await tx.select({setId:cards.setId, number:cards.cardNumber, name:cards.name, archived:cards.archivedAt})
      .from(cards).where(inArray(cards.setId, sets.map(s => s.id))).for('update');
    const additions: (typeof cards.$inferInsert)[] = [];
    let matched = 0;
    for (const set of sets) {
      const key = set.slug.slice(`2018-${slug}-`.length);
      const prior = existing.filter(c => c.setId === set.id);
      const start = additions.length;
      for (const [number, [name, description, alias]] of Object.entries(groups[key])) {
        const hits = prior.filter(c => c.number === number || (key === 'sketch-artists' && number === '1' &&
          c.number === 'NNO' && (c.name === name || c.name === alias)));
        if (hits.length) {
          const c = hits[0];
          if (hits.length !== 1 || c.archived || (c.name !== name && c.name !== alias))
            throw Error(`Review Infinity War ${key} #${number}`);
          matched++;
          continue;
        }
        additions.push({setId:set.id,cardNumber:number,name,description,isInsert:key !== 'base',rarity:key === 'base' ? 'Common' : 'Insert'});
      }
      const added = additions.length - start;
      if (added) await tx.update(cardSets).set({totalCards:prior.filter(c=>!c.archived).length + added}).where(eq(cardSets.id,set.id));
    }
    if (matched + additions.length !== 457 || Object.keys(groups.base).length !== 90)
      throw Error('Incomplete Infinity War checklist');
    if (additions.length) await tx.insert(cards).values(additions);
    return additions.length;
  });
}
