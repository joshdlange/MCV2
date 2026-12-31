import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { cards, cardSets, mainSets } from '../../shared/schema';

const marker = 'owner_women_of_marvel_base_2008';
const slug = '2008-rittenhouse-women-of-marvel';
const checklist = [
  'Checklist', 'Arachne', 'Arsenic', 'Aurora', 'Black Cat',
  'Black Widow', 'Blink', 'Bruiser', 'Callisto', 'Crystal',
  'Dark Phoenix', 'Dazzler', 'Doctor Octopus', 'Domino', 'Echo',
  'Elektra', 'Emma Frost', 'Enchantress', 'Gwen Stacy', 'Hawkeye',
  'Hela', 'Hepzibah', 'Hollow', 'Husk', 'Invisible Woman',
  'Jean Grey', 'Jessica Jones Cage', 'Jolt', 'Joystick', 'Layla Miller',
  'Lilandra Neramani', 'Lilith', 'Lucy In the Sky', 'Madame Masque', 'Madame Web',
  'Madelyne Pryor', 'Magik', 'Magma', 'Marrow', 'Marvel Girl',
  'Mary Jane Watson-Parker', 'Moonstone', 'Ms. Marvel', 'Mystique', 'Nahrees',
  'Namora', 'Nocturne', 'Nova', 'Polaris', 'Power Princess',
  'Psylocke', 'Quasar', 'Rogue', 'Satana', 'Scarlet Witch',
  'Scorpion', 'Sersi', 'Shadow Cat', 'Shanna', 'She-Hulk',
  'Sif', 'Siryn', 'Sister Grimm', 'Songbird', 'Spider Woman',
  'Spider-Girl', 'Spiral', 'Stepford Cuckoos', 'Storm', 'Sunpyre',
  'Surge', 'Talisman', 'Tigra', 'Titania', 'Typhoid Mary',
  'Ultron', 'Viper', 'White Tiger', 'Wicked', 'Wolfsbane', 'X-23',
];

export async function populateWomenOfMarvel2008(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    const [base] = await tx.select().from(cardSets).where(eq(cardSets.slug, `2008-${slug}-base`)).for('update');
    if (!main?.isActive || main.archivedAt || !base?.isActive || base.mainSetId !== main.id ||
        base.year !== 2008 || base.archivedAt || base.isInsertSubset || base.totalCards ||
        checklist.length !== 81 || checklist[66] !== 'Spiral' ||
        (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
      throw Error('Review 2008 Women of Marvel base checklist');
    await tx.insert(cards).values(checklist.map((name, i) => ({
      setId: base.id, cardNumber: String(i + 1), name, rarity: 'Common', isInsert: false,
      frontImageUrl: i === 66 ? '/2008-women-of-marvel-spiral.webp' : null,
    })));
    await tx.update(cardSets).set({totalCards: checklist.length}).where(eq(cardSets.id, base.id));
    return checklist.length;
  });
}
