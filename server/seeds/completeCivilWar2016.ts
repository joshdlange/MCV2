import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';
import source from './civilWar2016.json';

const slug = '2016-upper-deck-captain-america-civil-war';
const marker = 'owner_civil_war_2016_checklist';
const baseRows = source['Base Cards'];
// All three CSV parallels have the same 60 numbers and titles as Base.
const groups = {
  ...source, 'Red Foil':baseRows, 'Gold Foil':baseRows, 'Plastic Acetate':baseRows,
};

export async function completeCivilWar2016(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug,slug)).for('update');
    if (!main?.isActive || main.archivedAt || main.name !== '2016 Upper Deck Captain America Civil War')
      throw Error('Review Civil War master');
    const sets = await tx.select().from(cardSets).where(eq(cardSets.mainSetId,main.id)).orderBy(cardSets.id).for('update');
    const base = sets.find(s=>s.slug===`${slug}-${slug}-base`);
    const bios = sets.find(s=>s.slug===`${slug}-team-iron-man-bios`);
    if (!base || !bios || sets.length !== 2 || base.totalCards || base.isInsertSubset || bios.totalCards !== 7 ||
        sets.some(s=>s.year !== 2016 || !s.isActive || s.archivedAt)) throw Error('Review Civil War subsets');
    const prior = await tx.select().from(cards).where(inArray(cards.setId,[base.id,bios.id])).for('update');
    const expected = source['Team Iron Man Bio Cards'];
    if (prior.length !== 7 || expected.length !== 7 || !expected.every(([num,title])=>prior.some(c=>
      c.setId===bios.id && !c.archivedAt && c.cardNumber===num && c.name===title.replaceAll('"',''))))
      throw Error('Review Civil War existing cards');

    const additions: (typeof cards.$inferInsert)[] = [];
    for (const [label, rows] of Object.entries(groups)) {
      if (label === 'Team Iron Man Bio Cards') continue;
      if (!rows.length || new Set(rows.map(([n])=>n)).size !== rows.length || rows.some(([n,t])=>!n || !t))
        throw Error(`Invalid Civil War checklist: ${label}`);
      const isInsert = label !== 'Base Cards';
      let setId = base.id;
      if (isInsert) {
        const suffix = label.toLowerCase().replace(/[^a-z0-9]+/g,'-');
        const [created] = await tx.insert(cardSets).values({
          mainSetId:main.id, name:`${main.name} - ${label}`, slug:`${slug}-${suffix}`, year:2016,
          isCanonical:true, canonicalSource:'owner_checklist', isInsertSubset:true, totalCards:rows.length,
        }).returning({id:cardSets.id});
        setId = created.id;
      }
      for (const [cardNumber,name] of rows) additions.push({setId,cardNumber,name,isInsert,rarity:isInsert?'Insert':'Common'});
    }
    if (Object.keys(groups).length !== 23 || baseRows.length !== 60 || additions.length !== 557)
      throw Error('Review Civil War checklist coverage');
    for (let i=0;i<additions.length;i+=200) await tx.insert(cards).values(additions.slice(i,i+200));
    await tx.update(cardSets).set({totalCards:baseRows.length}).where(eq(cardSets.id,base.id));
    return additions.length;
  });
}
