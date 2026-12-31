import { eq, sql } from 'drizzle-orm';
import { cards, cardSets, mainSets } from '../../shared/schema';
import { db } from '../db';

const marker = 'owner_crunch_n_munch_1994';
const slug = '1994-crunch-n-munch-marvel-super-heroes';
const thumbnail = '/1994-crunch-n-munch-poster.webp';
const checklist = ['Cable', 'Cyclops', 'Gambit', 'Jean Grey', 'Spider-Man', 'Wolverine'] as const;

export async function populateCrunchNMunch1994(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main || main.name !== "1994 Crunch 'N Munch Marvel Super Heroes" || !main.isActive ||
        main.archivedAt || main.thumbnailImageUrl) throw Error('Review 1994 Crunch N Munch listing');
    const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId, main.id)).for('update');
    const base = children[0];
    if (children.length !== 1 || base.slug !== `1994-${slug}-base` || base.year !== 1994 ||
        !base.isActive || base.archivedAt || base.isInsertSubset || base.totalCards || base.imageUrl ||
        (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
      throw Error('Review 1994 Crunch N Munch base checklist');
    await tx.insert(cards).values(checklist.map((name, index) => ({
      setId: base.id, cardNumber: `NNO${index + 1}`, name, rarity: 'Common', isInsert: false,
      description: name === 'Spider-Man' ? 'Horizontal layout' : 'Vertical character portrait',
      frontImageUrl: name === 'Wolverine' ? '/1994-crunch-n-munch-wolverine.webp' : null,
    })));
    await tx.update(cardSets).set({ totalCards: checklist.length, imageUrl: thumbnail }).where(eq(cardSets.id, base.id));
    await tx.update(mainSets).set({ thumbnailImageUrl: thumbnail }).where(eq(mainSets.id, main.id));
    return checklist.length;
  });
}
