import { sql } from "drizzle-orm";
import { db } from "../db";
import { photoState, picture, qualify } from "./picturePerfect";

// A page, not a worker. The cursor is the last fully processed account. A failed
// write stops the page; replaying from that cursor revalidates the failed account.
export async function historyPage(after = 0, apply = false, size = 25) {
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isInteger(size) || size < 1 || size > 50)
    throw Error("Invalid page");
  if (apply && process.env.PICTURE_HISTORY_ENABLED !== "true") throw Error("History disabled");
  const page = await db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read read only`);
    await tx.execute(sql`set local statement_timeout='5s'`);
    const { rows } = await tx.execute(sql`select id from users u where id>${after} and (trusted_uploader
      or exists(select 1 from pending_card_images where user_id=u.id and status='approved')
      or exists(select 1 from photo_controls where user_id=u.id)
      or exists(select 1 from user_badges ub join badges b on b.id=ub.badge_id where ub.user_id=u.id and b.name=${picture.name}))
      order by id limit ${size}`);
    const states: Awaited<ReturnType<typeof photoState>>[] = [];
    for (const { id } of rows) states.push(await photoState(tx, Number(id)));
    return states;
  });
  const count = (test: (s: (typeof page)[number]) => unknown) => page.filter(test).length;
  const awards = count((s) => s.n >= 30 && !s.earned_at && !s.review && s.pledge === "accept" && !!s.pledge_at);
  const summary = {
    contributors: count((s) => s.n > 0),
    qualified: count((s) => s.n >= 30),
    trusted: count((s) => s.n >= 30 && s.trusted),
    untrusted: count((s) => s.n >= 30 && !s.trusted),
    restricted: count((s) => s.restricted),
    restrictedQualified: count((s) => s.restricted && s.n >= 30),
    uncertain: count((s) => s.uncertain && s.n >= 30),
    review: count((s) => s.review || (s.uncertain && s.n >= 30) || Number(s.ambiguous) > 0),
    trustedBelow: count((s) => s.trusted && s.n < 30),
    ambiguous: page.reduce((a, s) => a + Number(s.ambiguous), 0),
    excluded: page.reduce((a, s) => a + Number(s.excluded), 0),
    awards,
    xp: awards * picture.points,
    invitations: count((s) => s.eligible),
    grants: 0,
  };
  const results = { awarded: 0, existing: 0, historical: 0, below: 0, failed: 0 };
  let cursor = after;
  for (const s of page) {
    if (apply) {
      try {
        results[await qualify(Number(s.id))]++;
      } catch {
        results.failed++;
        break;
      }
    }
    cursor = Number(s.id);
  }
  return { summary, results, cursor, done: !results.failed && page.length < size };
}
