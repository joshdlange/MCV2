import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { cards, cardSets, mainSets } from '../../shared/schema';

const marker = 'owner_fleer_spider_man_1997_base_blue';
const slug = '1997-fleer-spider-man';
const title = '1997 Fleer Spider-Man';
// Owner checklist for Fleer, intentionally independent of the Ultra listing.
const checklist = [
  'Spider-Man', 'Fortunato', 'Crown', 'Hammerhead', 'Shang-Chi: Master of Kung Fu',
  'Spider-Man vs. the Sentinels', 'Spider-Man vs. Morbius', 'Shoc', 'Ben Reilly vs. Green Goblin', 'Glory Grant vs. the Zombie',
  'Spider-Man', 'Carnage', 'Norman Osborne', 'Hobgoblin', 'Ghost Rider',
  'Spider-Man vs. Carrion', 'Spider-Man vs. Kaine', 'Daredevil', 'Hawkeye', 'Aunt May vs. Dr. Octopus',
  'Spider-Man', 'Bluebird', 'Batwing', 'Scarecrow', 'Radioactive Man',
  'Spider-Man vs. Scorcher', 'Spider-Man vs. Sundown', 'Spider-Man vs. Trapster', 'Ka-Zar', 'Dr. Kafka vs. DK',
  'Spider-Man', 'Molten Man', 'Black Cat', 'Prowler', 'Swarm',
  'Spider-Man vs. Vulture', 'Spider-Man vs. Electro', 'Spider-Man vs. Dr. Octopus', 'X-Man', 'Joe Robertson vs. Dragonfly',
  'Spider-Man', 'Carolyn Trainer', 'Delilah', 'Elektra', 'The Rose',
  'Generation X', 'Thunderbolts', 'Tombstone', 'Dracula', 'Spider-Man vs. Doom-Bot',
  'Spider-Man vs. The Hulk', 'Doctor Strange', 'Spider-Man', 'Gwen Stacy', 'Polestar',
  'Joystick', 'Spider-Man vs. Puma', 'Spider-Man vs. Raptar', 'Silver Sable', 'Betty Brant vs. Dreadknight',
  'Spider-Man', 'Cardiac', 'Rocket Racer', 'Silvermane', 'Shocker',
  'Kingpin', 'Spider-Man vs. Venom', 'Spider-Man vs. The Enforcers', 'Original X-Men', 'J. Jonah Jameson vs. Scorpion',
  'Spider-Man', 'Rhino', 'Kraven', 'Spider-Man vs. Legion of Losers', 'Spider-Man vs. Dragon Man',
  'Mary Jane vs. Chameleon', 'Spider-Man', 'Muse', 'Lizard', 'Jack O’Lantern', 'Checklist',
];

export async function populateFleerSpiderMan1997(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    if (!main?.isActive || main.archivedAt || main.name !== title) throw Error('Review Fleer Spider-Man listing');
    const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId, main.id)).for('update');
    const base = children.find(s => s.slug === `${slug}-${slug}-base`);
    if (!base?.isActive || base.archivedAt || base.year !== 1997 || base.isInsertSubset || base.totalCards ||
        checklist.length !== 81 || checklist[44] !== 'The Rose' || children.some(s => /blue[\s-]*foil/i.test(`${s.slug} ${s.name}`)) ||
        (await tx.execute(sql`select 1 from cards where set_id=${base.id} limit 1`)).rows.length)
      throw Error('Review Fleer Spider-Man base or Blue Foil');
    const [foil] = await tx.insert(cardSets).values({
      mainSetId: main.id, name: `${title} - Blue Foil`, slug: `${slug}-blue-foil`, year: 1997,
      totalCards: checklist.length, isInsertSubset: true, isCanonical: true, canonicalSource: 'owner_checklist',
    }).returning();
    await tx.insert(cards).values([base, foil].flatMap(set => checklist.map((name, index) => ({
      setId: set.id, cardNumber: String(index + 1), name, rarity: 'Common', isInsert: set.isInsertSubset,
    }))));
    await tx.update(cardSets).set({totalCards: checklist.length}).where(eq(cardSets.id, base.id));
    return checklist.length * 2;
  });
}

// Independently gated because the artwork arrived after the checklist.
export async function addFleerRose1997(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values('owner_fleer_1997_blue_rose')
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const result = await tx.execute(sql`update cards c set front_image_url='/1997-fleer-blue-foil-45.webp'
      from card_sets s join main_sets m on m.id=s.main_set_id
      where c.set_id=s.id and m.slug=${slug} and s.slug=${slug+'-blue-foil'}
        and s.is_active and m.is_active and s.archived_at is null and m.archived_at is null
        and c.card_number='45' and c.name='The Rose' and c.archived_at is null and c.front_image_url is null returning c.id`);
    if (result.rows.length !== 1) throw Error('Review Fleer Blue Foil #45 artwork');
    return 1;
  });
}
