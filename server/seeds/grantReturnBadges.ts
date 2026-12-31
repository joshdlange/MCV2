import { sql } from "drizzle-orm";
import { db } from "../db";
import { NEVER_LEAVE_BADGE_NAME } from "../services/neverLeaveBadgeSeed";

// One owner-authorized correction. Pin both identifiers so a renamed or
// recycled username can never grant badges to another collector.
export async function grantReturnBadges(
  database: Pick<typeof db, "transaction"> = db,
) {
  const marker = "owner_return_pair_20261230";
  return database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${marker}))`);
    if (
      (
        await tx.execute(
          sql`select 1 from startup_migrations where name=${marker}`,
        )
      ).rows.length
    )
      return false;
    const target =
      await tx.execute(sql`select id from users where id=4270 and username='lvlagneto'
      and not exists(select 1 from account_deletion_jobs where user_id=users.id) for update`);
    if (target.rows.length !== 1) throw Error("Return badge recipient changed");
    const pair = await tx.execute(
      sql`select id from badges where name in ('Welcome Back',${NEVER_LEAVE_BADGE_NAME}) and is_active for share`,
    );
    if (pair.rows.length !== 2)
      throw Error("Expected both active return badges");
    for (const badge of pair.rows) {
      await tx.execute(sql`insert into user_badges(user_id,badge_id,retro) values(${target.rows[0].id},${badge.id},true)
        on conflict (user_id,badge_id) do nothing`);
    }
    await tx.execute(
      sql`insert into startup_migrations(name) values(${marker})`,
    );
    return true;
  });
}
