import { eq, inArray, sql } from 'drizzle-orm';
import { cards, cardSets, mainSets } from '../../shared/schema';
import { db } from '../db';
import names from './paniniVersus2022.json';
import snapshot from './emptyListings2026.json';

const cover = '/2022-panini-versus.webp';
const prior = 'https://res.cloudinary.com/dgu7hjfvn/image/upload/v1769894953/main-set-thumbnails/main_set_363_1769894952789.jpg';
const slug = '2022-panini-marvel-versus';
const marker = 'owner_panini_versus_and_empty_masters_20261231';

export async function finishEmptyListings2026(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${marker})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, slug)).for('update');
    const [base] = await tx.select().from(cardSets).where(eq(cardSets.slug, `2022-${slug}-base`)).for('update');
    const rows = Object.entries(names);
    if (!main?.isActive || main.archivedAt || main.thumbnailImageUrl !== prior || !base?.isActive ||
        base.mainSetId !== main.id || base.year !== 2022 || base.isInsertSubset || base.archivedAt ||
        base.imageUrl || base.totalCards || rows.length !== 175 || rows.some(([n],i) => n !== String(i+1)) ||
        (await tx.select({id:cards.id}).from(cards).where(eq(cards.setId,base.id)).limit(1)).length)
      throw Error('Review Panini Versus base before import');
    await tx.insert(cards).values(rows.map(([cardNumber, name]) => ({
      setId: base.id, cardNumber, name, rarity: 'Common', isInsert: false,
    })));
    await tx.update(cardSets).set({totalCards: rows.length, imageUrl: cover}).where(eq(cardSets.id, base.id));
    await tx.update(mainSets).set({thumbnailImageUrl: cover}).where(eq(mainSets.id, main.id));

    // Only the reviewed December snapshot. Keep links and IDs for recovery.
    const expected = new Map(snapshot as [string, string[]][]);
    if (expected.size !== 101 || expected.has(slug) || expected.has('2024-upper-deck-marvel-ant-man-and-the-wasp-quantumania'))
      throw Error('Unexpected empty listing scope');
    const parents = await tx.select().from(mainSets).where(inArray(mainSets.slug,[...expected.keys()])).orderBy(mainSets.id).for('update');
    const ids = parents.map(p => p.id);
    if (ids.length !== expected.size || parents.some(p => !p.isActive || p.archivedAt))
      throw Error('Empty master listing changed');
    const children = await tx.select().from(cardSets).where(inArray(cardSets.mainSetId,ids)).orderBy(cardSets.id).for('update');
    const active = children.filter(s => s.isActive && !s.archivedAt);
    if (active.length !== 102 || active.some(s => s.totalCards !== 0) || parents.some(p => {
      const seen = active.filter(s => s.mainSetId === p.id);
      const wanted = expected.get(p.slug)!;
      return seen.length !== wanted.length || seen.some(s => !wanted.includes(s.slug));
    }) || (await tx.select({id:cards.id}).from(cards).where(inArray(cards.setId,children.map(s => s.id))).limit(1)).length)
      throw Error('Empty subset changed or contains cards');
    const archive = {isActive:false, archivedAt:new Date()};
    await tx.update(cardSets).set(archive).where(inArray(cardSets.id,active.map(s=>s.id)));
    await tx.update(mainSets).set(archive).where(inArray(mainSets.id,ids));
    return rows.length;
  });
}

// Final owner decision: retire only the empty 2024 set, never the 2023 Weekly set.
export async function archiveQuantumania2024(database: Pick<typeof db, 'transaction'> = db) {
  const key = 'owner_skip_quantumania_2024';
  const target = '2024-upper-deck-marvel-ant-man-and-the-wasp-quantumania';
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values(${key})
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, target)).for('update');
    if (!main?.isActive || main.archivedAt || main.thumbnailImageUrl) throw Error('Review 2024 Quantumania listing');
    const children = await tx.select().from(cardSets).where(eq(cardSets.mainSetId, main.id)).for('update');
    const base = children[0];
    if (children.length !== 1 || base.slug !== `2024-${target}-base` || !base.isActive || base.archivedAt ||
        base.totalCards || base.imageUrl || (await tx.select({id:cards.id}).from(cards).where(eq(cards.setId,base.id)).limit(1)).length)
      throw Error('Quantumania checklist changed');
    const archive = {isActive:false, archivedAt:new Date()};
    await tx.update(cardSets).set(archive).where(eq(cardSets.id,base.id));
    await tx.update(mainSets).set(archive).where(eq(mainSets.id,main.id));
    return 1;
  });
}
