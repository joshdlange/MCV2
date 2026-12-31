import { eq, sql } from 'drizzle-orm';
import { cards, cardSets, mainSets } from '../../shared/schema';
import { db } from '../db';

const marker = 'owner_animated_guardians_2015';
const slug = '2015-marvel-animated-guardians-of-the-galaxy';
const thumbnail = '/2015-animated-guardians-backs.png';
const checklist = ['Drax', 'Gamora', 'Groot', 'Rocket Raccoon', 'Star-Lord', 'The Milano'] as const;

export async function populateAnimatedGuardians2015(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main || main.name !== "2015 Marvel Animated Guardians of the Galaxy" || !main.isActive ||
        main.archivedAt || main.thumbnailImageUrl) throw Error('Review 2015 Animated Guardians listing');
    const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId, main.id)).for('update');
    const base = children[0];
    if (children.length !== 1 || base.slug !== `2015-${slug}-base` || base.year !== 2015 ||
        !base.isActive || base.archivedAt || base.isInsertSubset || base.totalCards || base.imageUrl ||
        (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
      throw Error('Review 2015 Animated Guardians base checklist');
    await tx.insert(cards).values(checklist.map((name, index) => ({
      setId: base.id, cardNumber: `NNO${index + 1}`, name, rarity: 'Common', isInsert: false,
      description: name === 'The Milano' ? 'Team starship spotlight card' : 'Character spotlight card',
      frontImageUrl: name === 'Rocket Raccoon' ? '/2015-animated-guardians-rocket.webp' : null,
    })));
    await tx.update(cardSets).set({ totalCards: checklist.length, imageUrl: thumbnail }).where(eq(cardSets.id, base.id));
    await tx.update(mainSets).set({ thumbnailImageUrl: thumbnail }).where(eq(mainSets.id, main.id));
    return checklist.length;
  });
}
