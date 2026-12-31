import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { cards, cardSets, mainSets } from '../../shared/schema';

const marker = 'owner_marvel_cyber_base_2020';
const slug = '2020-upper-deck-marvel-cyber';
const thumbnail = '/2020-marvel-cyber-cover.webp';
// Printed card numbers are binary, not decimal. Confirmed against
// https://www.tcdb.com/Checklist.cfm/sid/239996/2020-Upper-Deck-Marvel-Cyber
const checklist = [
  'Captain America', 'Hulk', 'Wolverine', 'Spider-Man', 'Captain Marvel', 'Thor', 'Hercules',
  'Taskmaster', 'Daredevil', 'Doctor Strange', 'Black Panther', 'Magneto', 'Professor X', 'Iron Man',
] as const;

export async function populateMarvelCyber2020(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main || main.name !== '2020 Upper Deck Marvel Cyber' || !main.isActive ||
        main.archivedAt || main.thumbnailImageUrl) throw Error('Review Marvel Cyber listing');
    const [base] = await tx.select().from(cardSets).where(eq(cardSets.slug, `2020-${slug}-base`)).for('update');
    if (!base || base.mainSetId !== main.id || base.year !== 2020 || !base.isActive || base.archivedAt ||
        base.isInsertSubset || base.totalCards || base.imageUrl ||
        (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
      throw Error('Review Marvel Cyber base checklist');
    await tx.insert(cards).values(checklist.map((name, index) => ({
      setId: base.id, cardNumber: (index + 1).toString(2), name, rarity: 'Common', isInsert: false,
      description: `Decimal equivalent: ${index + 1}`,
      frontImageUrl: name === 'Spider-Man' ? '/2020-marvel-cyber-spider-man.webp' : null,
    })));
    await tx.update(cardSets).set({ totalCards: checklist.length, imageUrl: thumbnail }).where(eq(cardSets.id, base.id));
    await tx.update(mainSets).set({ thumbnailImageUrl: thumbnail }).where(eq(mainSets.id, main.id));
    return checklist.length;
  });
}
