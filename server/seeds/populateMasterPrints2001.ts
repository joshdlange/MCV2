import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { cards, cardSets, mainSets } from '../../shared/schema';

const marker = 'owner_masterprints_2001_combined';
const slug = '2001-marvel-master-prints-series-1';
const art = '/2001-master-prints-avengers.png';
const title = '2001 Marvel Master Prints (Series 1)';
type Entry = readonly [name: string, artist: string, distribution?: string];
const base: Entry[] = [
  ['Black Widow', 'J. G. Jones'],
  ['Captain America', 'Travis Charest'],
  ['Daredevil', 'Joe Quesada'],
  ['Elektra', 'Bill Sienkiewicz'],
  ['Elektra', 'Greg Horn'],
  ['Phoenix & Wolverine', 'Ian Churchill'],
  ['Spider-Man', 'John Romita, Jr.'],
  ['Spider-Man & Daredevil', 'Alex Ross'],
  ['The Avengers', 'Alex Ross'],
  ['The Hulk', 'Kaare Andrews'],
  ['The Punisher', 'Tim Bradstreet'],
  ['Wolverine', 'Frank Quitely'],
];
const promos: Entry[] = [
  ['Elektra (Black costume)', 'Greg Horn', 'Promotional handout'],
  ['Elektra (Oil derricks)', 'Greg Horn', 'San Diego Comic-Con'],
  ['Elektra (Red beach)', 'Greg Horn', 'San Diego Comic-Con'],
  ['Elektra (Eiffel Tower)', 'Greg Horn', 'San Diego Comic-Con'],
];

const combined = '2001 Marvel Masterprints';
const secondSlug = '2001-marvel-master-prints-series-2';
const fury = '/2001-master-prints-nick-fury.png';
const seriesTwo: Entry[] = [
  ['Black Widow', 'Jung Choi'],
  ['Daredevil', 'David Mack'],
  ['Elektra', 'Bruce Timm'],
  ['Elektra', 'Greg Horn'],
  ['Ghost Rider', 'Trent Kaniuga'],
  ['Nick Fury', 'Jim Steranko'],
  ['Origin (Wolverine)', 'Joe Quesada'],
  ['Rogue', 'Julie Bell'],
  ['Spider-Man', 'Joe Quesada'],
  ['Storm', 'Leinil Francis Yu'],
  ['Witches', 'Mike Deodato'],
  ['Wolverine & Sabretooth', 'J.H. Williams'],
];

export async function populateMasterPrints2001(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const parents = await tx.select().from(mainSets).where(sql`${mainSets.slug} in (${slug},${secondSlug},'2001-marvel-masterprints')
      or ${mainSets.name}=${combined}`).orderBy(mainSets.id).for('update');
    const main = parents.find(m=>m.slug===slug);
    const old = parents.find(m=>m.slug===secondSlug);
    if (parents.length!==2 || !main || !old || main.name!==title || old.name!=='2001 Marvel Master Prints (Series 2)' ||
        parents.some(m=>!m.isActive || m.archivedAt) || old.thumbnailImageUrl ||
        (main.thumbnailImageUrl && main.thumbnailImageUrl!==art) ||
        (await tx.execute(sql`select 1 from upcoming_sets where published_main_set_id=${old.id} limit 1`)).rows.length)
      throw Error('Review Masterprints parents');
    const children = await tx.select().from(cardSets).where(sql`${cardSets.mainSetId} in (${main.id},${old.id})`).for('update');
    const first = children.find(s=>s.mainSetId===main.id && s.slug===`2001-${slug}-base`);
    const second = children.find(s=>s.mainSetId===old.id && s.slug===`2001-${secondSlug}-base`);
    let promo = children.find(s=>s.mainSetId===main.id && s.slug===`${slug}-promo-cards`);
    // The earlier development import has Series 1 and promos. The live catalog has two empty bases.
    if (!first || !second || children.length!==(promo ? 3 : 2) || first.isInsertSubset || second.isInsertSubset ||
        children.some(s=>s.year!==2001 || !s.isActive || s.archivedAt) || (promo && !promo.isInsertSubset) ||
        (first.imageUrl && first.imageUrl!==art) || second.imageUrl)
      throw Error('Review Masterprints subsets');
    if (!promo) [promo] = await tx.insert(cardSets).values({
      mainSetId:main.id, name:`${combined} - Promo Cards`, slug:`${slug}-promo-cards`, year:2001,
      totalCards:0, isInsertSubset:true, isCanonical:true, canonicalSource:'owner_checklist',
    }).returning();
    let inserted = 0;
    for (const [child,label,list,image,subject] of [
      [first,'Series 1',base,art,'The Avengers'],
      [second,'Series 2',seriesTwo,fury,'Nick Fury'],
      [promo,'Promo Cards',promos,null,null],
    ] as const) {
      const expected = list.map(([name,artist,distribution],i)=>({
        setId:child.id, cardNumber:`NNO${i+1}`, name, isInsert:child.isInsertSubset,
        rarity:child.isInsertSubset?'Insert':'Common', frontImageUrl:name===subject ? image : null,
        description:`Artist: ${artist}` + (distribution ? `\nDistribution: ${distribution}` : ''),
      }));
      const existing = await tx.select().from(cards).where(eq(cards.setId,child.id)).for('update');
      if (child.totalCards!==existing.length || (existing.length && (existing.length!==expected.length ||
          expected.some(r=>!existing.some(c=>!c.archivedAt && c.cardNumber===r.cardNumber && c.name===r.name &&
            c.description===r.description && c.frontImageUrl===r.frontImageUrl && c.isInsert===r.isInsert)))))
        throw Error(`Review Masterprints ${label} before combining`);
      if (!existing.length) {
        await tx.insert(cards).values(expected);
        inserted += expected.length;
      }
      await tx.update(cardSets).set({mainSetId:main.id,name:`${combined} - ${label}`,totalCards:list.length,
        imageUrl:image ?? child.imageUrl}).where(eq(cardSets.id,child.id));
    }
    await tx.update(mainSets).set({name:combined,slug:'2001-marvel-masterprints',thumbnailImageUrl:art}).where(eq(mainSets.id,main.id));
    await tx.update(mainSets).set({isActive:false,archivedAt:new Date()}).where(eq(mainSets.id,old.id));
    return inserted;
  });
}
