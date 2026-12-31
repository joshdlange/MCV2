import { eq, sql } from 'drizzle-orm';
import { cards, cardSets, mainSets } from '../../shared/schema';
import { db } from '../db';

const marker = 'owner_annuals_family_reunion_1990';
const slug = '1990-marvel-annuals-family-reunion';
const thumbnail = `/${slug}.png`;
// Owner numbering follows the supplied order; the crossover text is from each back.
const checklist = [
  ['NNO1', 'Spider-Man', "Spidey's Totally Tiny Adventure (Amazing Spider-Man, Spectacular Spider-Man, Web of Spider-Man Annuals)"],
  ['NNO2', 'Iron Man', 'The Terminus Factor (Avengers, Avengers West Coast, Captain America, Iron Man, Thor Annuals)'],
  ['NNO3', 'Captain America', 'Lifeform (Daredevil, Hulk, Punisher, Silver Surfer Annuals)'],
  ['NNO4', 'Cyclops', 'Days of Future Present (Fantastic Four, New Mutants, Uncanny X-Men, X-Factor Annuals)'],
] as const;

export async function populateFamilyReunion1990(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main || main.name !== '1990 Marvel Annuals Family Reunion' || !main.isActive ||
        main.archivedAt || main.thumbnailImageUrl) throw Error('Review 1990 Annuals listing');
    const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId, main.id)).for('update');
    const base = children[0];
    if (children.length !== 1 || base.slug !== `1990-${slug}-base` || base.year !== 1990 ||
        !base.isActive || base.archivedAt || base.isInsertSubset || base.totalCards || base.imageUrl ||
        (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
      throw Error('Review 1990 Annuals base checklist');
    await tx.insert(cards).values(checklist.map(([cardNumber, name, description]) => ({
      setId: base.id, cardNumber, name, description, rarity: 'Common', isInsert: false,
    })));
    await tx.update(cardSets).set({ totalCards: checklist.length, imageUrl: thumbnail }).where(eq(cardSets.id, base.id));
    await tx.update(mainSets).set({ thumbnailImageUrl: thumbnail }).where(eq(mainSets.id, main.id));
    return checklist.length;
  });
}
