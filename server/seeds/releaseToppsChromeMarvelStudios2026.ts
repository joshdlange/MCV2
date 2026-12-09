import { db } from '../db';
import { upcomingSets, mainSets, cardSets, cards } from '../../shared/schema';
import { eq, sql } from 'drizzle-orm';
import { catalogSlug, validateChecklist } from '../../shared/upcomingRelease';
import checklist from './data/topps-chrome-marvel-studios-2026.json';

/**
 * Owner-approved early release (Dec 9, 2026) of 2026 Topps Chrome Marvel Studios.
 *
 * The owner supplied the full checklist before the product's Dec 23 street date
 * and asked for it to appear in Browse Cards as if released. This publishes the
 * catalog and retires the existing upcoming announcement in one transaction,
 * using the same locks as the upcoming-release publisher.
 *
 * Checklist: server/seeds/data/topps-chrome-marvel-studios-2026.json, built from
 * the owner's spreadsheet. Only "Base" is a base subset; everything else is an
 * insert (owner rule). Spreadsheet clean-ups: the Daredevil: Born Again rows
 * (auto-incremented to "Season 3…26") are one Season 2 subset; Actor's Notes
 * rows sharing a number are one dual card; TA- rows repeated under Dual
 * Autographs belong to Trio Autographs and are not duplicated. Notes become
 * card descriptions.
 *
 * Starter images: Cyclops Base #194 and Doctor Doom SuperFractor #200.
 */

const MARKER = 'release_topps_chrome_marvel_studios_2026';
const SET_NAME = '2026 Topps Chrome Marvel Studios';
const EXPECTED_SUBSETS = 56;
const EXPECTED_CARDS = 5679;

type CardRow = { number: string; name: string; description?: string };
type SubsetRow = { name: string; isInsert: boolean; cards: CardRow[] };

export const studiosImages: Record<string, Record<string, string>> = {
  'Base': {
    '194': 'https://res.cloudinary.com/dgu7hjfvn/image/upload/v1796856506/image-admin/catalog-imports/2026-topps-chrome-marvel-studios-base-cyclops-194.png',
  },
  'SuperFractor 1 of 1': {
    '200': 'https://res.cloudinary.com/dgu7hjfvn/image/upload/v1796856505/image-admin/catalog-imports/2026-topps-chrome-marvel-studios-superfractor-doctor-doom-200.png',
  },
};

export function studiosChecklist(): SubsetRow[] {
  const data = checklist as SubsetRow[];
  validateChecklist(data);
  const total = data.reduce((n, s) => n + s.cards.length, 0);
  if (data.length !== EXPECTED_SUBSETS || total !== EXPECTED_CARDS) {
    throw new Error(`Studios checklist count mismatch (${data.length} subsets, ${total} cards)`);
  }
  const base = data.filter(s => !s.isInsert);
  if (base.length !== 1 || base[0].name !== 'Base') throw new Error('Studios checklist must have exactly one base subset');
  const cyclops = data.find(s => s.name === 'Base')!.cards.find(c => c.number === '194');
  const doom = data.find(s => s.name === 'SuperFractor 1 of 1')?.cards.find(c => c.number === '200');
  if (cyclops?.name !== 'Cyclops' || doom?.name !== 'Doctor Doom') throw new Error('Studios starter image targets do not match');
  return data;
}

export async function releaseToppsChromeMarvelStudios2026(database: Pick<typeof db, 'transaction' | 'execute'> = db) {
  const done = await database.execute(sql`SELECT 1 FROM startup_migrations WHERE name = ${MARKER}`);
  if (done.rows.length) return false;
  const data = studiosChecklist();

  return database.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('upcoming-candidate-approval'))`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('upcoming-catalog-publication'))`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${MARKER}))`);
    if ((await tx.execute(sql`SELECT 1 FROM startup_migrations WHERE name = ${MARKER}`)).rows.length) return false;

    const announcements = await tx.select().from(upcomingSets)
      .where(sql`lower(trim(${upcomingSets.setName})) = lower(${SET_NAME})`).for('update');
    if (announcements.length > 1) throw new Error('Multiple Topps Chrome Marvel Studios announcements require reconciliation');
    const announcement = announcements[0];
    if (announcement?.publishedMainSetId) throw new Error('Topps Chrome Marvel Studios announcement is already published');

    const slug = catalogSlug(SET_NAME);
    if ((await tx.select({ id: mainSets.id }).from(mainSets).where(eq(mainSets.slug, slug))).length) {
      throw new Error('Catalog set 2026 Topps Chrome Marvel Studios already exists; resolve before release');
    }
    const subsetSlugs = data.map(s => `${slug}-${catalogSlug(s.name)}`);
    const taken = await tx.execute(sql`SELECT slug FROM card_sets WHERE slug LIKE ${slug + '-%'}`);
    if (taken.rows.some((r: any) => subsetSlugs.includes(r.slug))) throw new Error('Studios subset slug already in use');

    const now = new Date();
    const [main] = await tx.insert(mainSets).values({
      name: SET_NAME, slug, thumbnailImageUrl: announcement?.thumbnailUrl ?? null,
      isActive: true, isCanonical: true, canonicalSource: 'owner_checklist', createdAt: now,
    }).returning({ id: mainSets.id });

    let inserted = 0;
    for (const subset of data) {
      const [child] = await tx.insert(cardSets).values({
        name: subset.name, slug: `${slug}-${catalogSlug(subset.name)}`, year: 2026,
        mainSetId: main.id, isActive: true, isCanonical: true, canonicalSource: 'owner_checklist',
        isInsertSubset: subset.isInsert, totalCards: subset.cards.length,
      }).returning({ id: cardSets.id });
      const images = studiosImages[subset.name] ?? {};
      for (let offset = 0; offset < subset.cards.length; offset += 500) {
        await tx.insert(cards).values(subset.cards.slice(offset, offset + 500).map(c => ({
          setId: child.id, name: c.name, cardNumber: c.number, description: c.description ?? null,
          isInsert: subset.isInsert, rarity: subset.isInsert ? 'Insert' : 'Common',
          frontImageUrl: images[c.number] ?? null, createdAt: now,
        })));
      }
      inserted += subset.cards.length;
    }

    if (announcement) {
      await tx.update(upcomingSets).set({
        status: 'released', isActive: false, publishedMainSetId: main.id,
        stagedChecklist: validateChecklist(data), releaseError: null, updatedAt: now,
      }).where(eq(upcomingSets.id, announcement.id));
    }
    await tx.execute(sql`INSERT INTO startup_migrations (name) VALUES (${MARKER})`);
    console.log(`[Studios 2026] Released ${data.length} subsets, ${inserted} cards${announcement ? '; retired upcoming announcement' : ''}`);
    return true;
  });
}
