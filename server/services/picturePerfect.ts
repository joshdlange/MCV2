import { sql } from "drizzle-orm";
import { db } from "../db";
import { badgeService } from "../badge-service";
import { notificationService } from "../notification-service";
import { invalidateUserById } from "../user-cache";

export const picture = {
  name: "Picture Perfect",
  requirement: '{"type":"manual_photos","value":30}',
  description: "With great photography comes great responsibility.",
  hint: "Have 30 distinct card photo submissions manually approved.",
  rarity: "special",
  points: 250,
  icon: "/badge_images/picture_perfect.webp",
};
export const liveEnabled = () => process.env.PICTURE_PERFECT_ENABLED === "true";
export const bypassEnabled = () => process.env.TRUSTED_PHOTOS_ENABLED === "true";
type Executor = Pick<typeof db, "execute">;
export const conflict = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });

// Explicit definition setup only; creation time bounds the unaudited legacy-grant era.
export async function definePicture() {
  if (!liveEnabled() && process.env.PICTURE_HISTORY_ENABLED !== "true")
    throw Error("Picture Perfect disabled");
  await db.transaction(ensurePictureDefinition);
}

async function ensurePictureDefinition(tx: Executor) {
  await tx.execute(sql`insert into badges(name,description,category,icon_url,requirement,rarity,points,unlock_hint)
    values(${picture.name},${picture.description},'Achievement',${picture.icon},${picture.requirement},${picture.rarity},${picture.points},${picture.hint})
    on conflict(name) do nothing`);
  const { rows: [b] } = await tx.execute<{id: number}>(sql`
    select id from badges where name=${picture.name} and is_active
    and description=${picture.description} and icon_url=${picture.icon} and unlock_hint=${picture.hint}
    and requirement=${picture.requirement} and points=${picture.points} and rarity=${picture.rarity} for share`);
  if (!b) throw Error("Picture Perfect definition mismatch");
  return b.id;
}

// The caller supplies only the fixed owner identity already used by the startup
// avatar seed. No request input, collector history, trust or messaging involved.
export async function awardOwnerPicture(ownerEmail: string) {
  if (process.env.NODE_ENV !== 'production' || process.env.REPLIT_DEPLOYMENT !== '1') return 'disabled';
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='2s'`);
    const marker = await tx.execute(sql`insert into startup_migrations(name)
      values ('picture_perfect_owner_verification_v1') on conflict(name) do nothing returning name`);
    if (!marker.rows.length) return 'complete';
    const {rows} = await tx.execute<{id:number; linked:boolean; is_admin:boolean}>(sql`
      select id, is_admin, nullif(trim(firebase_uid),'') is not null as linked from users
      where lower(trim(email))=${ownerEmail} limit 2 for update`);
    if (rows.length !== 1 || !rows[0].is_admin || !rows[0].linked) throw Error('Owner unavailable');
    const badge = await ensurePictureDefinition(tx);
    return await badgeService.insertAward(tx, rows[0].id, badge, true) ? 'awarded' : 'existing';
  });
}

export async function lockCollector(tx: Executor, id: number) {
  const {
    rows: [u],
  } = await tx.execute(sql`select id,is_admin,trusted_uploader from users where id=${id} for update`);
  if (!u) throw conflict("Account unavailable", 404);
  return u;
}
export async function requireReviewer(tx: Executor, actor: number) {
  const check = await tx.execute(sql`select id from users where id=${actor} and is_admin`);
  if (!check.rows.length) throw conflict("Admin access required", 403);
}

// One row per finalized submission, not per side. A repeated side contributes nothing;
// a pair containing a genuinely new side still contributes at most one. Never infer a
// review from status or reviewer identity alone. The old photo_approval audit
// proves a human action only with a different actor and the exact card/queue IDs.
// Overrides could substitute the FRONT, never the back: only credit an audited
// submitted back in this legacy format. No attempts to parse arbitrary log text.
export async function photoState(tx: Executor, id: number) {
  const {
    rows: [row],
  } = await tx.execute<{
    id: number;
    trusted: boolean;
    is_admin: boolean;
    restricted: boolean;
    uncertain: boolean;
    revoked_at: Date | null;
    granted_at: Date | null;
    grant_source: string | null;
    pledge: string | null;
    pledge_at: Date | null;
    earned_at: Date | null;
    badge: number | null;
    points: number;
    rarity: string;
    requirement: string;
    is_active: boolean;
    threshold: number | null;
    n: number;
    ambiguous: number;
    excluded: number;
    invalid: boolean;
  }>(sql`with history as (
    select p.*, reviewed_by <> user_id and reviewed_at is not null and rejection_reason is null
      and source in ('manual_upload','scan_to_add') and (
        review_method in ('single','bulk') or (review_method is null and back_image_url is not null and exists (
          select 1 from admin_audit_logs a where a.action_type='card_image_update' and a.entity_type='card'
            and a.entity_id=p.card_id and a.admin_user_id=p.reviewed_by and a.notes in (
              '{"source":"photo_approval","pendingImageId":'||p.id||',"sides":["backImageUrl"]}',
              '{"source":"photo_approval","pendingImageId":'||p.id||',"sides":["frontImageUrl","backImageUrl"]}'
            )
        ))) as manual
    from pending_card_images p where user_id=${id} and status='approved'
  ), first_use as (
    select h.id, manual,
      row_number() over(partition by url order by reviewed_at,h.id,side) url_use,
      row_number() over(partition by coalesce(hash,url) order by reviewed_at,h.id,side) byte_use
    from history h cross join lateral (values
      (front_digest,case when review_method is not null then front_image_url end,1),
      (back_digest,back_image_url,2)) sides(hash,url,side)
    where (manual or review_method in ('automatic','admin_auto')) and url like 'https://%' and length(url)>8
  ), counted as (select distinct id from first_use where manual and url_use=1 and byte_use=1)
  select u.id,u.trusted_uploader trusted,u.is_admin,
    coalesce(c.restricted,false) restricted, c.revoked_at,c.granted_at,c.grant_source,c.pledge,c.pledge_at,
    (not u.trusted_uploader and c.cleared_at is null and not coalesce(c.restricted,false)
      and (b.id is null or u.created_at <= b.created_at)) uncertain,
    ub.earned_at, b.id badge,b.points,b.rarity,b.requirement,b.is_active,
    (select count(*)::int from counted) n,
    (select h.id from counted join history h using(id) order by h.reviewed_at,h.id offset 29 limit 1) as threshold,
    (select count(*)::int from history where review_method is null and manual is not true) ambiguous,
    (select count(*)::int from history where (manual or review_method not in ('automatic','admin_auto')) and id not in (select id from counted)) excluded,
    exists(select 1 from pending_card_images where user_id=u.id and review_method in ('single','bulk','invalidated')
      and (status <> 'approved' or review_method='invalidated' or rejection_reason is not null)) invalid
    from users u left join photo_controls c on c.user_id=u.id left join badges b on b.name=${picture.name}
    left join user_badges ub on ub.user_id=u.id and ub.badge_id=b.id where u.id=${id}`);
  if (!row) throw conflict("Account unavailable", 404);
  const review = Boolean(row.invalid || (row.earned_at && Number(row.n) < 30));
  return {
    ...row,
    n: Number(row.n),
    review,
    eligible:
      Number(row.n) >= 30 && (!row.trusted || !row.earned_at) && !row.is_admin && !row.restricted && !row.uncertain && !review,
  };
}

async function audit(tx: Executor, id: number, actor: number | null, action: string, notes: object) {
  await tx.execute(sql`insert into admin_audit_logs(admin_user_id,entity_type,entity_id,action_type,notes)
    values(${actor},'user',${id},${action},${JSON.stringify(notes)})`);
}

type PhotoState = Awaited<ReturnType<typeof photoState>>;
export function canInvite(s: PhotoState) {
  return !!(liveEnabled() && bypassEnabled() && s.eligible && s.badge && s.is_active &&
    s.requirement === picture.requirement && s.points === picture.points && s.rarity === picture.rarity);
}

async function awardAccepted(tx: Executor, id: number, s: PhotoState, retro: boolean) {
  if (s.earned_at) return false;
  if (!s.badge || !s.is_active || s.points !== picture.points ||
      s.requirement !== picture.requirement || s.rarity !== picture.rarity)
    throw Error("Missing or mismatched badge");
  if (!(await badgeService.insertAward(tx, id, Number(s.badge), retro))) return false;
  await audit(tx, id, null, "picture_perfect", {
    count: s.n, threshold: s.threshold, retro, points: s.points, source: "pledge",
  });
  return true;
}

// A history run can repair a missing award, never substitute for consent.
export async function qualify(id: number) {
  if (process.env.PICTURE_HISTORY_ENABLED !== "true") throw Error("History disabled");
  return db.transaction(async tx => {
    await lockCollector(tx, id);
    const s = await photoState(tx, id);
    if (s.earned_at) return "existing" as const;
    if (s.n < 30 || s.review) return "below" as const;
    if (s.pledge !== "accept" || !s.pledge_at) return "historical" as const;
    return await awardAccepted(tx, id, s, true) ? "awarded" as const : "existing" as const;
  });
}

export async function choosePledge(id: number, choice: "accept" | "defer") {
  if (!liveEnabled() || !bypassEnabled() || !["accept", "defer"].includes(choice))
    throw conflict("Invitation unavailable");
  const awarded = await db.transaction(async tx => {
    await lockCollector(tx, id);
    const s = await photoState(tx, id);
    if (!canInvite(s)) throw conflict("Invitation unavailable");
    const accept = choice === "accept";
    await tx.execute(sql`insert into photo_controls(user_id,pledge,pledge_at) values(${id},${choice},now())
      on conflict(user_id) do update set pledge=excluded.pledge,pledge_at=now()`);
    if (accept && !s.trusted) {
      await tx.execute(sql`update users set trusted_uploader=true where id=${id}`);
      await tx.execute(sql`update photo_controls set grant_source='pledge',granted_at=now() where user_id=${id}`);
    }
    await audit(tx, id, null, "photo_pledge", { choice, version: 2, count: s.n });
    return accept && await awardAccepted(tx, id, s, false);
  });
  invalidateUserById(id);
  if (awarded) await notificationService.createBadgeNotification(id, picture.name, picture.rarity)
    .catch(() => console.warn("[Picture] notification unavailable", id));
}

export type TrustAction = "grant" | "revoke" | "restore" | "clear";
export async function changeTrust(id: number, actor: number, action: TrustAction) {
  await db.transaction(async (tx) => {
    await lockCollector(tx, id);
    await requireReviewer(tx, actor);
    const s = await photoState(tx, id);
    if (
      !["grant", "restore", "revoke", "clear"].includes(action) ||
      (s.restricted && action === "grant") ||
      (action === "restore" && !s.restricted) ||
      (action === "clear" && (s.trusted || (!s.uncertain && !s.restricted)))
    )
      throw conflict("Review the current restriction and use explicit restoration.");
    const grant = action === "grant" || action === "restore";
    await tx.execute(sql`insert into photo_controls(user_id,restricted,cleared_at) values(${id},${action === "revoke"},now())
      on conflict(user_id) do update set restricted=excluded.restricted, cleared_at=now()`);
    if (grant)
      await tx.execute(
        sql`update photo_controls set granted_at=now(),grant_source=${action} where user_id=${id}`,
      );
    if (action === "revoke")
      await tx.execute(sql`update photo_controls set revoked_at=now() where user_id=${id}`);
    await tx.execute(sql`update users set trusted_uploader=${grant} where id=${id}`);
    await audit(tx, id, actor, "photo_" + action, { count: s.n, previous: s.trusted, earned: !!s.earned_at });
  });
  invalidateUserById(id);
}
