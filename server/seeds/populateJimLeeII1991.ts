import { eq, sql } from 'drizzle-orm';
import { cards, cardSets, mainSets } from '../../shared/schema';
import { db } from '../db';
import checklist from './data/jim-lee-ii-1991.json';

const marker = 'owner_jim_lee_ii_1991';
const slug = '1991-comic-images-marvel-comics-jim-lee-ii';
const box = '/1991-jim-lee-ii-box.webp';
const cover = '/1991-jim-lee-ii-nno.webp';

export async function populateJimLeeII1991(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    // The owner identified the sheet's final entry (46) as the unnumbered cover, not #11 Dr. Doom.
    if (checklist.length !== 46 || checklist[45].name !== '(Cover Card)' ||
        checklist.some((r,i) => !r.name || r.cardNumber !== (i===45 ? 'NNO' : String(i+1))))
      throw Error('Invalid Jim Lee II checklist');
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main || main.name !== '1991 Comic Images Marvel Comics Jim Lee II' || !main.isActive ||
        main.archivedAt || main.thumbnailImageUrl) throw Error('Review 1991 Jim Lee II listing');
    const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId,main.id)).for('update');
    const base = children[0];
    if (children.length !== 1 || base.slug !== `1991-${slug}-base` || base.year !== 1991 ||
        !base.isActive || base.archivedAt || base.isInsertSubset || base.totalCards || base.imageUrl ||
        (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
      throw Error('Review 1991 Jim Lee II base checklist');
    await tx.insert(cards).values(checklist.map(row => ({
      ...row, setId:base.id, rarity:'Common', isInsert:false,
      frontImageUrl:row.cardNumber === 'NNO' ? cover : null,
    })));
    await tx.update(cardSets).set({totalCards:checklist.length,imageUrl:box}).where(eq(cardSets.id,base.id));
    await tx.update(mainSets).set({thumbnailImageUrl:box}).where(eq(mainSets.id,main.id));
    return checklist.length;
  });
}
