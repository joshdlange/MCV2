import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';
import additions from './ironMan2010Additions.json';

const slug = '2010-upper-deck-iron-man-2';
const marker = 'owner_iron_man_2_2010_checklist';
const behind = `${slug}-behind-the-scenes`;

export async function completeIronMan2010(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main?.isActive || main.archivedAt || main.name !== '2010 Upper Deck Iron Man 2')
      throw Error('Review Iron Man 2 master');
    const sets = await tx.select().from(cardSets).where(eq(cardSets.mainSetId,main.id)).for('update');
    const base = sets.find(s => s.slug === `${slug}-${slug}-base`);
    const sketch = sets.find(s => s.slug === `${slug}-sketch-cards`);
    if (!base || !sketch || base.isInsertSubset || base.totalCards || sketch.totalCards !== 1 ||
        [base,sketch].some(s => s.year !== 2010 || s.archivedAt || !s.isActive) ||
        sets.some(s => /behind[ -]+(?:the[ -]+)?scenes/i.test(`${s.name} ${s.slug}`)))
      throw Error('Review Iron Man 2 subset changes');
    // The CSV starts at artist 1, but the existing Irma Ahmed card is unnumbered.
    const prior = await tx.select().from(cards).where(inArray(cards.setId,[base.id,sketch.id])).for('update');
    if (prior.length !== 1 || prior[0].setId !== sketch.id || prior[0].archivedAt ||
        prior[0].cardNumber !== 'NNO' || prior[0].name !== 'Irma AhmedSKH')
      throw Error('Review Iron Man 2 base and sketch identities');
    const [scenes] = await tx.insert(cardSets).values({
      mainSetId:main.id, name:`${main.name} - Behind the Scenes`, slug:behind, year:2010,
      totalCards:20, isCanonical:true, canonicalSource:'owner_checklist', isInsertSubset:true,
    }).returning();
    const groups = [
      [base.id, additions.base, 1, 55],
      [scenes.id, additions['behind-the-scenes'], 56, 75],
      [sketch.id, additions['sketch-cards'], 2, 152],
    ] as const;
    const rows = groups.flatMap(([setId, list, first, last]) => {
      if (list.length !== last-first+1 || list.some(([n,name],i) => n !== String(first+i) || !name))
        throw Error('Invalid Iron Man 2 checklist');
      return list.map(([cardNumber,name,notes]) => ({setId,cardNumber,name,description:notes || null,
        isInsert:setId !== base.id,rarity:setId === base.id ? 'Common' : 'Insert'}));
    });
    await tx.insert(cards).values(rows);
    await tx.update(cardSets).set({totalCards:55}).where(eq(cardSets.id,base.id));
    await tx.update(cardSets).set({totalCards:152}).where(eq(cardSets.id,sketch.id));
    return rows.length;
  });
}
