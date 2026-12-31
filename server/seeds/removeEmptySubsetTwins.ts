import { sql } from 'drizzle-orm';
import { db } from '../db';
import twins from './data/emptySubsetTwins.json';

// Exact verified pairs only. No fuzzy matching or dependent row changes.
const marker = 'empty_subset_twins_dec31_2026';
export async function removeEmptySubsetTwins(database: Pick<typeof db, 'transaction'|'execute'> = db) {
  const done = sql`select 1 from startup_migrations where name=${marker}`;
  if ((await database.execute(done)).rows.length) return 0;
  if (twins.length !== 20 || new Set(twins.flatMap(t=>[t.emptySlug,t.keepSlug])).size !== 40)
    throw Error('Invalid empty subset review list');
  return database.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    if ((await tx.execute(done)).rows.length) return 0;
    await tx.execute(sql`set local lock_timeout='3s'`);
    // Also guard tables without foreign keys, especially user favorites.
    await tx.execute(sql`lock table user_favorite_sets, share_links, xp_events, processed_sets,
      catalog_image_imports, migration_log_cards, migration_logs, card_set_migrations in share mode`);
    const pairs = sql`jsonb_to_recordset(${JSON.stringify(twins)}::jsonb) as t(parent text,
      "emptySlug" text,"emptyName" text,"keepSlug" text,"keepName" text,count int,identity text)`;
    const locked = await tx.execute(sql`select e.id from ${pairs}
      join main_sets m on m.slug=t.parent and m.is_active and m.archived_at is null
      join card_sets e on e.main_set_id=m.id and e.slug=t."emptySlug" and e.name=t."emptyName"
      join card_sets k on k.main_set_id=m.id and k.slug=t."keepSlug" and k.name=t."keepName"
      where k.is_active and k.archived_at is null and e.is_active and e.archived_at is null
        and e.total_cards=0 and e.image_url is null and nullif(trim(e.description),'') is null
      order by e.id for update of e,k,m`);
    if (locked.rows.length !== twins.length) throw Error('Empty subset identities changed; review required');
    await tx.execute(sql`select c.id from ${pairs} join card_sets s on s.slug=t."keepSlug"
      join cards c on c.set_id=s.id order by c.id for share of c`);
    const removed = await tx.execute(sql`delete from card_sets e using ${pairs}
      where e.slug=t."emptySlug" and not exists(select 1 from cards where set_id=e.id)
      and not exists(select 1 from user_favorite_sets where set_id=e.id)
      and not exists(select 1 from share_links where card_set_id=e.id)
      and not exists(select 1 from xp_events where card_set_id=e.id)
      and not exists(select 1 from processed_sets where set_id=e.id)
      and not exists(select 1 from catalog_image_imports where subset_id=e.id)
      and not exists(select 1 from migration_logs where e.id in (source_set_id,destination_set_id))
      and not exists(select 1 from migration_log_cards where e.id in (old_set_id,new_set_id))
      and not exists(select 1 from card_set_migrations where e.id in (legacy_set_id,canonical_set_id))
      and exists(select 1 from card_sets k join cards c on c.set_id=k.id
        where k.slug=t."keepSlug" and c.archived_at is null group by k.id
        having count(*)=t.count and md5(string_agg(json_build_array(c.card_number,c.name,c.variation)::text,'|' order by c.id))=t.identity)
      returning e.slug`);
    if (removed.rows.length !== twins.length) throw Error('Subset gained references or checklist changed; rolled back');
    await tx.execute(sql`insert into startup_migrations(name) values(${marker})`);
    return removed.rows.length;
  });
}
