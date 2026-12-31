import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { mainSets, cardSets, cards } from '../../shared/schema';
import { mergeAuraCards, type AuraPair } from './auraMerge2025';
import data from './aura2025.json';

// Owner Sheet9, all 2,591 codes independently matched to the GTS Kakawow workbook.
const groups: Array<{
  label: string;
  slug: string;
  new: boolean;
  note: string;
  cards: Record<string, string | undefined>;
}> = data;
const parent = '2025-kakawow-aura-marvel';
const chrome = '2025-topps-chrome-marvel';
const prefix = `2025-${parent}-`;
const marker = 'owner_aura_2025_2591';
const variants = [
  '',
  'Black Refractor',
  'Gold Wave Refractor',
  'Orange Lava Refractor',
  'Red Wave Refractor',
  'Refractor',
  'SuperFractor',
];
const suffix = (label: string) => label.toLowerCase().replaceAll(' ', '-');
const iron = variants.map((label) => ({
  label,
  from: label ? `${parent}-${suffix(label)}` : `${prefix}the-legend-of-iron-man-gold`,
  to: `2025-${chrome}-iron-man-gold` + (label ? '-' + suffix(label.replace(' Refractor', '')) : ''),
}));
const retired = [
  `${prefix}base`,
  ...iron.slice(1).flatMap((x) => [x.from, `${prefix}the-legend-of-iron-man-${suffix(x.label)}`]),
];
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const fail = (message: string): never => {
  throw Error(`Aura: ${message}`);
};

export async function reconcileAura2025(tx?: Tx): Promise<number> {
  if (!tx) return db.transaction((t) => reconcileAura2025(t));
  if ((await tx.execute(sql`SELECT 1 FROM startup_migrations WHERE name=${marker}`)).rows.length) return 0;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('merge_duplicate_legacy_sets'))`);
  const claim = await tx.execute(
    sql`INSERT INTO startup_migrations(name) VALUES(${marker}) ON CONFLICT DO NOTHING RETURNING name`,
  );
  if (!claim.rows.length) return 0;
  const parents = await tx
    .select()
    .from(mainSets)
    .where(inArray(mainSets.slug, [parent, chrome]))
    .orderBy(mainSets.id)
    .for('update');
  const aura = parents.find((m) => m.slug === parent),
    topps = parents.find((m) => m.slug === chrome);
  if (!aura || !topps || parents.some((m) => !m.isActive || m.archivedAt)) return fail('missing parent');
  const sets = await tx
    .select()
    .from(cardSets)
    .where(and(eq(cardSets.mainSetId, aura.id), eq(cardSets.isActive, true), isNull(cardSets.archivedAt)))
    .orderBy(cardSets.id)
    .for('update');
  const targets = await tx
    .select()
    .from(cardSets)
    .where(
      inArray(
        cardSets.slug,
        iron.map((v) => v.to),
      ),
    )
    .orderBy(cardSets.id)
    .for('update');
  const bySlug = new Map([...sets, ...targets].map((s) => [s.slug, s]));
  if (
    sets.length !== 132 ||
    targets.length !== 7 ||
    targets.some((s) => s.mainSetId !== topps.id || s.archivedAt || !s.isActive) ||
    retired.some((s) => !bySlug.has(s)) ||
    groups.some((g) => g.new === bySlug.has(g.slug))
  )
    return fail('subset drift');
  const retiring = sets.filter((s) => retired.includes(s.slug)).map((s) => s.id);
  const retiringIds = sql.join(
    retiring.map((id) => sql`${id}`),
    sql`, `,
  );
  if (
    (
      await tx.execute(sql`SELECT 1 FROM user_favorite_sets WHERE set_id IN (${retiringIds})
    UNION ALL SELECT 1 FROM share_links WHERE card_set_id IN (${retiringIds}) LIMIT 1`)
    ).rows.length
  )
    return fail('new favorites or links on retired subsets');
  const read = (ids: number[]) =>
    tx
      .select()
      .from(cards)
      .where(and(inArray(cards.setId, ids), isNull(cards.archivedAt)))
      .orderBy(cards.id)
      .for('update');
  const original = await read(sets.map((s) => s.id));
  const destination = await read(targets.map((s) => s.id));
  // Exact reviewed source identities, including each duplicate's subset, name and variation.
  // Deliberately excludes local IDs, prices, images and collector activity.
  const fingerprint =
    await tx.execute(sql`SELECT md5(string_agg(row_to_json(x)::text,',' ORDER BY row_to_json(x)::text)) AS signature FROM (
    SELECT s.slug,c.card_number,c.name,coalesce(c.variation,'') FROM main_sets m JOIN card_sets s ON s.main_set_id=m.id
    JOIN cards c ON c.set_id=s.id WHERE m.slug=${parent} AND s.is_active AND s.archived_at IS NULL AND c.archived_at IS NULL) x`);
  if (fingerprint.rows[0]?.signature !== '8734d54aa1aba2664e4eaf30ec37122e' || destination.length !== 70)
    return fail('card identity drift');
  const pairs: AuraPair[] = [];
  for (const v of iron) {
    for (let n = 1; n <= 10; n++) {
      const name = `Iron Man${v.label ? ` [${v.label}]` : ''} #IM-${n}`;
      const source = original.find(
        (c) => c.setId === bySlug.get(v.from)?.id && c.cardNumber === String(n) && c.name === name,
      );
      const target = destination.find(
        (c) =>
          c.setId === bySlug.get(v.to)?.id &&
          c.cardNumber === `IM-${n}` &&
          c.name === 'Iron Man' &&
          !c.variation,
      );
      if (!source || !target) return fail(`unverified Chrome identity ${name}`);
      pairs.push({ source, target });
    }
  }
  const numbers = new Map<string, typeof original>();
  for (const card of original.filter((c) => c.cardNumber.startsWith('AM-'))) {
    const num = card.cardNumber.replace(/^AM-IIG-/, 'AM-IIGI-');
    numbers.set(num, [...(numbers.get(num) ?? []), card]);
  }
  const created = await tx
    .insert(cardSets)
    .values(
      groups
        .filter((g) => g.new)
        .map((g) => ({
          slug: g.slug,
          name: `${aura.name} - ${g.label}`,
          mainSetId: aura.id,
          year: 2025,
          isCanonical: true,
          canonicalSource: 'owner_checklist',
        })),
    )
    .returning();
  for (const s of created) bySlug.set(s.slug, s);
  const desired = groups.map((g) => ({
    id: bySlug.get(g.slug)!.id,
    name: `${aura.name} - ${g.label === 'Base card' ? 'Base' : g.label}`,
    note: g.note,
    total: Object.keys(g.cards).length,
  }));
  const additions: (typeof cards.$inferInsert)[] = [];
  const changed: Array<{ id: number; sid: number; num: string; name: string }> = [];
  const expected = new Map<string, { sid: number; name: string }>();
  for (const group of groups) {
    const sid = bySlug.get(group.slug)!.id;
    for (const [num, name] of Object.entries(group.cards)) {
      if (!name || expected.has(num)) return fail(`invalid source ${num}`);
      expected.set(num, { sid, name });
      const hits = numbers.get(num) ?? [];
      if (!hits.length) {
        additions.push({
          setId: sid,
          cardNumber: num,
          name,
          description: group.note,
          rarity: 'Insert',
          isInsert: true,
        });
        continue;
      }
      const keep =
        hits.find((c) => c.setId === sid && c.name === name) ?? hits.find((c) => c.setId === sid) ?? hits[0];
      for (const source of hits) if (source.id !== keep.id) pairs.push({ source, target: keep });
      if (keep.setId !== sid || keep.name !== name || keep.cardNumber !== num)
        changed.push({ id: keep.id, sid, num, name });
      numbers.delete(num);
    }
  }
  if (
    numbers.size ||
    additions.length !== 30 ||
    expected.size !== 2591 ||
    groups.length !== 139 ||
    created.length !== 20
  )
    return fail('checklist coverage');
  // Rollback evidence contains catalog metadata only, never collector details.
  await tx.execute(sql`INSERT INTO admin_audit_logs(action_type,entity_type,entity_id,entity_name,notes)
    VALUES ('aura_catalog_before','main_set',${aura.id},${aura.name},${JSON.stringify({
      sets: sets.map(({ id, slug, name, description, totalCards, isCanonical }) => ({
        id,
        slug,
        name,
        description,
        totalCards,
        isCanonical,
      })),
      created: created.map((s) => s.id),
      cards: original
        .filter((c) => changed.some((x) => x.id === c.id))
        .map(({ id, setId, name, cardNumber }) => ({ id, setId, name, cardNumber })),
      inserted: additions.map((c) => c.cardNumber),
      merges: pairs.map(({ source, target }) => [source.id, target.id]),
    })})`);
  await mergeAuraCards(tx, pairs);
  await tx.execute(sql`UPDATE cards c SET set_id=x.sid,card_number=x.num,name=x.name
    FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) x(id int,sid int,num text,name text) WHERE c.id=x.id`);
  await tx.insert(cards).values(additions);
  await tx
    .update(cardSets)
    .set({ isActive: false, isCanonical: false, archivedAt: new Date(), totalCards: 0 })
    .where(inArray(cardSets.id, retiring));
  await tx.execute(sql`UPDATE card_sets s SET name=x.name,description=x.note,total_cards=x.total,is_canonical=true
    FROM jsonb_to_recordset(${JSON.stringify(desired)}::jsonb) x(id int,name text,note text,total int) WHERE s.id=x.id`);
  const after = await read([...sets, ...created].map((s) => s.id));
  for (const c of after) {
    const e = expected.get(c.cardNumber);
    if (!e || e.sid !== c.setId || e.name !== c.name)
      return fail(`unexpected final identity ${c.cardNumber}`);
    expected.delete(c.cardNumber);
  }
  if (expected.size || after.length !== 2591 || (await read(targets.map((s) => s.id))).length !== 70)
    return fail('incomplete result');
  return pairs.length;
}
