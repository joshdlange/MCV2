import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';
import { eq, inArray, sql } from 'drizzle-orm';
import checklist from './cardfunEternalGlory.json';

const slug = '2026-cardfun-marvel-rivals-eternal-glory';
const title = '2026 CardFun Marvel Rivals - Eternal Glory';
const baseName = 'Basic Refraction Series - Base';
// Reuse the original placeholder IDs and URLs. For a family placeholder,
// retain it for the first CSV variant, creating its siblings separately.
const legacy: Record<string, string> = {
  [baseName]: 'Base',
  'Basic Refraction Series - Silvery': 'Refraction Series',
  'Basic Refraction Series - Orange Limited': 'Orange',
  'Basic Refraction Series - Golden Limited': 'Golden',
  'Basic Refraction Series - Red Limited': 'Red',
  'Basic Refraction Series - Black Limited': 'Black',
  'Hero Positioning Series - Base': 'Hero Positioning Series',
  'Team Up Series': 'Team up Series',
  'Team Up Signature Series - Red Limited': 'Team up Signatures',
  'Hero Signature Series - Golden Limited': 'Hero Signature Series',
  'Glory MVP Series - Glory Limited': 'Glory MVP',
  'Legendary Trophy Series - Bronze Trophy Limited': 'Trophy Theme',
  'Ink Painting Series - Ink Yellow Limited': 'Ink Painting Series',
  'Summer Carnival Series - Waves Limited': 'Summer Carnival Series',
  'Snake Pattern Series - Snake Scales Limited': 'Snake Pattern',
  'Flowing Light Ball Series - Green Limited': 'Flowing Lights',
  'Retro Art Series - Green Limited': 'Retro Art Series',
  'Nirvana Rebirth Series - Blue Limited': 'Nirvana Rebirth Series',
  'X Evolution Series - Rivals Limited': 'X Evolution Series',
};
const normalize = (n: string) => n.toUpperCase().replace(/-/g, '');

export async function seedCardfunEternalGlory(database: Pick<typeof db, 'transaction'> = db) {
  return database.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('seed-cardfun-eternal-glory'))`);
    const claim = await tx.execute(sql`insert into startup_migrations(name) values('owner_eternal_glory_1842')
      on conflict(name) do nothing returning name`);
    if (!claim.rows.length) return 0;
    let [main] = await tx.select().from(mainSets).where(eq(mainSets.slug,slug)).for('update');
    if (!main) [main] = await tx.insert(mainSets).values({name:title,slug,isCanonical:true}).returning();
    if (!main.isActive || main.archivedAt || main.name.trim() !== title) throw Error('Review Eternal Glory master');
    const sets = await tx.select().from(cardSets).where(eq(cardSets.mainSetId,main.id)).for('update');
    const existing = sets.length ? await tx.select().from(cards).where(inArray(cards.setId,sets.map(s=>s.id))).for('update') : [];
    const used = new Set<number>();
    const additions: (typeof cards.$inferInsert)[] = [];
    for (const [name, group] of Object.entries(checklist)) {
      const matches = sets.filter(s => s.name === name || s.name === legacy[name]);
      const isInsert = name !== baseName;
      const totalCards = Object.keys(group.cards).length;
      let set = matches[0];
      if (set) {
        if (matches.length !== 1 || used.has(set.id) || set.archivedAt || !set.isActive || set.year !== 2026 || set.isInsertSubset !== isInsert)
          throw Error(`Review Eternal Glory subset: ${name}`);
        used.add(set.id);
        await tx.update(cardSets).set({name,totalCards}).where(eq(cardSets.id,set.id));
      } else {
        const suffix = isInsert ? name.toLowerCase().replace(/[^a-z0-9]+/g,'-') : 'base';
        [set] = await tx.insert(cardSets).values({name, slug:`${slug}-${suffix}`, year:2026, mainSetId:main.id,
          isCanonical:true, canonicalSource:'owner_checklist', isInsertSubset:isInsert,totalCards}).returning();
      }
      // Trophy and Snake Scales deliberately share MR-GC numbers across subsets.
      const prior = existing.filter(c=>c.setId===set.id);
      const byNumber = new Map(prior.map(c=>[normalize(c.cardNumber),c]));
      if (byNumber.size !== prior.length) throw Error(`Duplicate numbers: ${name}`);
      for (const [cardNumber, subject] of Object.entries(group.cards)) {
        const old = byNumber.get(normalize(cardNumber));
        if (!old) {
          additions.push({setId:set.id, cardNumber, name:subject, isInsert, rarity:isInsert?'Insert':'Common', description:group.note || null});
          continue;
        }
        const phoenix = !isInsert && cardNumber==='MR-A-40' && old.name==='Jean Grey' && subject==='Phoenix';
        if (old.archivedAt || (old.name !== subject && !phoenix)) throw Error(`Review ${name} ${cardNumber}`);
        byNumber.delete(normalize(cardNumber));
        if (old.cardNumber !== cardNumber || phoenix)
          await tx.update(cards).set({cardNumber,name:subject}).where(eq(cards.id,old.id));
      }
      if (byNumber.size) throw Error(`Unmatched cards: ${name}`);
    }
    if (used.size !== sets.length || additions.length + existing.length !== 1842 || Object.keys(checklist).length !== 60)
      throw Error('Review Eternal Glory coverage');
    for (let i=0;i<additions.length;i+=250) await tx.insert(cards).values(additions.slice(i,i+250));
    return additions.length;
  });
}
