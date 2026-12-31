// The release build folds this constant and removes preview-only branches.
declare const __MCV_RELEASE__: boolean;
import type { Express, RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import {
  bypassEnabled,
  canInvite,
  changeTrust,
  choosePledge,
  conflict,
  liveEnabled,
  photoState,
  requireReviewer,
} from "./services/picturePerfect";

export function registerPhotoTrust(app: Express, auth: RequestHandler) {
  const handle =
    (fn: (req: any) => Promise<unknown>, admin = false): RequestHandler =>
    async (req: any, res) => {
      res.set("Cache-Control", "private, no-store");
      try {
        if (admin) await requireReviewer(db, req.user.id);
        res.json(await fn(req));
      } catch (e: any) {
        if (!e.statusCode) console.warn("[Photo] request failed", e.code);
        res
          .status(e.statusCode || 500)
          .json({ message: e.statusCode ? e.message : "Unable to check upload privileges." });
      }
    };
  const state = async (req: any) => {
    if (req.method === "GET" && req.query.prompt === "1") {
      // Avoid the history calculation for accounts that cannot have an invitation.
      if (!liveEnabled() || !bypassEnabled() || req.user.isAdmin) return { invite: false, paused: true };
      const candidate = await db.execute(sql`select 1 from pending_card_images p
        where p.user_id=${req.user.id} and p.status='approved'
        and not exists(select 1 from photo_controls c where c.user_id=${req.user.id}
          and (c.restricted or c.pledge='defer' or (c.pledge='accept' and exists
            (select 1 from users u where u.id=c.user_id and u.trusted_uploader))))
        limit 1 offset 29`);
      if (!candidate.rows.length) return { invite: false };
    }
    const s = await photoState(db, req.user.id);
    return {
      count: Math.min(30, s.n),
      trusted: s.trusted,
      active: s.is_admin || (s.trusted && bypassEnabled()),
      invite: canInvite(s),
      earned: !!s.earned_at,
      deferred: s.pledge === "defer",
    };
  };
  app.get("/api/picture-perfect", auth, handle(state));
  app.post(
    "/api/picture-perfect",
    auth,
    handle(async (req) => {
      await choosePledge(req.user.id, req.body?.choice);
      return state(req);
    }),
  );
  app.get(
    "/api/admin/trusted-uploaders",
    auth,
    handle(async (req) => {
      const after = Number(req.query.after ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) throw conflict("Invalid cursor", 400);
      const { rows } =
        await db.execute(sql`select id,username from users u where id>${after}
      ${typeof __MCV_RELEASE__ === 'undefined' && req.acceptanceFixture ? sql`and u.username='mcvqa_photo' and u.firebase_uid is null` : sql``}
      and (trusted_uploader or
      exists(select 1 from photo_controls where user_id=u.id) or
      exists(select 1 from user_badges ub join badges b on b.id=ub.badge_id where ub.user_id=u.id and b.name='Picture Perfect') or
      exists(select 1 from pending_card_images where user_id=u.id and status='approved' offset 29))
      order by id limit 50`);
      const result: Record<string, unknown>[] = [];
      for (const user of rows) {
        const s = await photoState(db, Number(user.id));
        result.push({
          ...user,
          count: s.n,
          trusted: s.trusted,
          restricted: s.restricted,
          uncertain: s.uncertain,
          review: s.review,
          source: s.grant_source,
          granted: s.granted_at,
          revoked: s.revoked_at,
          earned: s.earned_at,
          ambiguous: s.ambiguous,
          bypass: bypassEnabled(),
        });
      }
      return result;
    }, true),
  );
  app.post(
    "/api/admin/trusted-uploaders",
    auth,
    handle(async (req) => {
      const { identifier, userId, trusted, action } = req.body || {};
      const needle = typeof identifier === "string" ? identifier.trim() : "";
      const user = Number.isSafeInteger(userId)
        ? await storage.getUser(userId)
        : needle
          ? (await storage.getUserByUsername(needle)) || (await storage.getUserByEmail(needle))
          : null;
      if (!user) throw conflict("User not found. Check the username or email.", 404);
      if (
        typeof trusted !== "boolean" ||
        (action !== undefined && action !== (trusted ? "restore" : "clear"))
      )
        throw conflict("Invalid trust action", 400);
      await changeTrust(user.id, req.user.id, action ?? (trusted ? "grant" : "revoke"));
      return { id: user.id, username: user.username, trustedUploader: trusted, bypass: bypassEnabled() };
    }, true),
  );
}
