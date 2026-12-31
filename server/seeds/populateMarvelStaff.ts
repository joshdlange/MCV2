import { eq, sql } from 'drizzle-orm';
import { cards, cardSets, mainSets } from '../../shared/schema';
import { db } from '../db';
import lists from './data/marvel-staff.json';

// Both CSVs reversed the number/name labels. Each year's Base and Autograph
// sections matched row-for-row including the job notes. Keep separate card IDs.
const series = [
  { year: 1991, count: 32, number: '17', subject: 'Mike Rockwitz', signed: false, art: '/marvel-staff/1991-mike-rockwitz.webp' },
  { year: 1992, count: 45, number: '1', subject: 'Stan Lee', signed: true, art: '/marvel-staff/1992-stan-lee.webp' },
] as const;
const marker = 'owner_marvel_staff_1991_1992';

export async function populateMarvelStaff(database: Pick<typeof db, 'transaction'|'execute'> = db) {
  const done = sql`select 1 from startup_migrations where name=${marker}`;
  if ((await database.execute(done)).rows.length) return 0;
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    if ((await tx.execute(done)).rows.length) return 0;
    let inserted = 0;
    for (const {year,count,number,subject,signed,art} of series) {
      const list = lists[year];
      if (list.length !== count || list.some((r,i)=>r.cardNumber !== String(i+1) || !r.name || !r.description)
          || list[Number(number)-1].name !== subject) throw Error(`Invalid ${year} staff checklist`);
      const old = `${year} Marvel Employees`;
      const title = `${year} Marvel Staff Series`;
      const slug = `${year}-marvel-employees`;
      const mains = await tx.select().from(mainSets)
        .where(sql`${mainSets.slug}=${slug} or ${mainSets.name} in (${old},${title})`).for('update');
      const main = mains[0];
      if (mains.length !== 1 || main.slug !== slug || main.name !== old || main.thumbnailImageUrl ||
          !main.isActive || main.archivedAt) throw Error(`Review ${year} staff listing`);
      const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId,main.id)).for('update');
      const base = children[0];
      if (children.length !== 1 || base.slug !== `${year}-${slug}-base` || base.year !== year ||
          !base.isActive || base.archivedAt || base.imageUrl || base.isInsertSubset || base.totalCards ||
          (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
        throw Error(`Review ${year} staff base before import`);
      // Preserve legacy links and favorites. The main cover is shared only with the pictured edition.
      await tx.update(mainSets).set({name:title,thumbnailImageUrl:art}).where(eq(mainSets.id,main.id));
      await tx.update(cardSets).set({name:`${title} - Base`,totalCards:count,imageUrl:signed ? null : art})
        .where(eq(cardSets.id,base.id));
      const [auto] = await tx.insert(cardSets).values({
        mainSetId:main.id, name:`${title} - Autograph Cards`, slug:`${slug}-autograph-cards`, year,
        totalCards:count, isInsertSubset:true, isCanonical:true, canonicalSource:'owner_checklist',
        imageUrl:signed ? art : null,
      }).returning({id:cardSets.id});
      for (const [setId,isInsert] of [[base.id,false],[auto.id,true]] as const) {
        const result = await tx.insert(cards).values(list.map(row=>({
          ...row,setId,isInsert,rarity:isInsert?'Insert':'Common',
          frontImageUrl:isInsert===signed && row.cardNumber===number ? art : null,
        }))).returning({id:cards.id});
        if (result.length !== count) throw Error(`Incomplete ${year} staff checklist`);
        inserted += result.length;
      }
    }
    await tx.execute(sql`insert into startup_migrations(name) values(${marker})`);
    return inserted;
  });
}
