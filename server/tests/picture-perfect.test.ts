// Run only on disposable local Postgres with an empty schema from shared/schema.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import express from "express";
import multer from "multer";
import sharp from "sharp";
import { sql, eq, and } from "drizzle-orm";
import { db, pool } from "../db";
import { storage } from "../storage";
import { registerPhotoTrust } from "../photoTrustRoutes";
import { approvePhoto } from "../services/devApproveCardImage";
import { imageReviewDetails } from "../services/cardPhotoReviewPolicy";
import { historyPage } from "../services/photoHistory";
import { photoState, changeTrust, choosePledge, definePicture, qualify } from "../services/picturePerfect";
import { submitPhoto, validatePhoto, digest } from "../services/photoSubmission";
import { computeUserXp } from "../services/xpService";
import { exportFeedback } from "../../shared/holidayBallot";

const q = async (text: string, values: any[] = []) => (await pool.query(text, values)).rows;
const state = (id: number) => photoState(db, id);
const row = async (id: number) => (await q("select * from pending_card_images where id=$1", [id]))[0];
const pending = async (user: number, card: number, source = "manual_upload", pair = false) => {
  const url = "https://fixture.invalid/" + card;
  return (
    await q(
      `insert into pending_card_images(user_id,card_id,source,front_image_url,back_image_url) values($1,$2,$3,$4,$5) returning id`,
      [user, card, source, url, pair ? url + "b" : null],
    )
  )[0].id;
};
const seed = (
  user: number,
  n: number,
  method: string | null = "single",
  status = "approved",
  source = "manual_upload",
) =>
  q(
    `insert into pending_card_images(user_id,card_id,source,status,front_image_url,review_method,reviewed_by,reviewed_at)
  select $1,i,$5,$4,'https://fixture.invalid/'||i,$3,1,now() from generate_series(1,$2::int) i`,
    [user, n, method, status, source],
  );
const upload = (userId: number, cardId: number) =>
  submitPhoto({
    userId,
    cardId,
    source: "manual_upload",
    frontImageUrl: `https://fixture.invalid/photo${cardId}`,
    frontDigest: "digest" + cardId,
  });

// Load the real route registrations without booting unrelated schedulers or providers.
function registerFixture(app: express.Express) {
  const authenticateUser = async (req: any, res: any, next: any) => {
    const id = Number(req.headers["x-fixture"]);
    if (!id) return res.sendStatus(401);
    req.user = { id, isAdmin: id <= 2, plan: "SUPER_HERO" };
    next();
  };
  const routes = fs.readFileSync("server/routes.ts", "utf8");
  const holiday = fs.readFileSync("server/holiday/routes.ts", "utf8");
  const code =
    routes.slice(routes.indexOf("  // User uploads card image"), routes.indexOf("  // ===== CARD PICKER")) +
    routes.slice(
      routes.indexOf("  // POST /api/cards/:cardId/submit-scan-image"),
      routes.indexOf("  // MIGRATION CONSOLE ROUTES"),
    );
  const ctx = {
    app,
    authenticateUser,
    registerPhotoTrust,
    db,
    sql,
    eq,
    and,
    approvePhoto,
    imageReviewDetails,
    submitPhoto,
    digest,
    validatePhoto,
    upload: multer({ storage: multer.memoryStorage() }),
    uploadUserCardImage: async () => `https://fixture.invalid/${Math.random()}`,
    storage: {
      getCard: storage.getCard.bind(storage),
      getPendingCardImage: storage.getPendingCardImage.bind(storage),
      updatePendingCardImage: storage.updatePendingCardImage.bind(storage),
      getUserCollectionItem: async () => ({}),
    },
    badgeService: { checkContributor: async () => {} },
    mockEffects: async () => ({
      emitFeedEvent: () => {},
      notificationService: { createNotification: async () => {} },
    }),
  };
  const js = (text: string) =>
    ts.transpileModule(text, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText;
  new Function(...Object.keys(ctx), js(code.replaceAll(/import\('[^']+'\)/g, "mockEffects()")))(
    ...Object.values(ctx),
  );
  return async () => {
    const { ballot, rankVotes } = await import("../../shared/holidayBallot");
    const { voteEnd } = await import("../../shared/holiday");
    const h = {
      app,
      auth: authenticateUser,
      db,
      sql,
      ballot,
      rankVotes,
      voteEnd,
      campaignStatus: async () => ({}),
    };
    new Function(
      ...Object.keys(h),
      js(
        holiday
          .slice(holiday.indexOf("async function results"), holiday.indexOf("  startWorker();"))
          .replace("export function", "function") + "}\nregisterHoliday(app,auth);",
      ),
    )(...Object.values(h));
  };
}

test(
  "Picture Perfect isolated PostgreSQL + Express",
  { skip: process.env.PICTURE_FIXTURE !== "yes" },
  async (t) => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.equal(pool.options.host ?? new URL(pool.options.connectionString!).hostname, "127.0.0.1");
    assert.match((await q("select current_database() db"))[0].db, /^picture_fixture[0-9]*$/);
    assert.equal((await q("select 1 from users limit 1")).length, 0);
    Object.assign(process.env, {
      PICTURE_PERFECT_ENABLED: "true",
      PICTURE_HISTORY_ENABLED: "true",
      TRUSTED_PHOTOS_ENABLED: "true",
      SCAN_VISUAL_RETRIEVAL: "off",
    });
    await definePicture();
    await definePicture();
    await q(`insert into users(id,firebase_uid,username,email,is_admin,plan) select i,'photo'||i,'photo'||i,i||'@invalid.test',i<=2,case when i=4 then 'SUPER_HERO' else 'SIDE_KICK' end from generate_series(1,23)i;
    insert into card_sets(name,slug,year) values('photos','photos',2026);
    insert into cards(id,set_id,card_number,name,rarity) select i,1,i,'fixture','Base' from generate_series(1,200)i`);
    const app = express();
    app.use(express.json());
    await registerFixture(app)();
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    t.after(async () => {
      server.close();
      await pool.end();
    });
    const call = async (id: number, path: string, body?: any) => {
      const form = body instanceof FormData;
      const res = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/${path}`, {
        method: body ? "POST" : "GET",
        headers: { "x-fixture": String(id), ...(!form ? { "Content-Type": "application/json" } : {}) },
        body: form ? body : JSON.stringify(body),
      });
      return { status: res.status, data: await res.json().catch(() => null) };
    };
    const trust = "admin/trusted-uploaders",
      pp = "picture-perfect",
      queue = "admin/pending-images/";
    await t.test(
      "zero, pending, rejected, automatic, ambiguous, migration, mixed and reversed excluded",
      async () => {
        assert.equal((await state(3)).n, 0);
        await seed(6, 30, null, "pending");
        await seed(6, 30, "rejection", "rejected");
        await seed(6, 30, "automatic");
        await seed(6, 30, null);
        await seed(6, 30, "single", "approved", "import");
        await seed(6, 30, "single", "reversed");
        assert.equal((await state(6)).n, 0);
        assert.equal((await state(6)).ambiguous, 30);
        await seed(3, 29);
        await seed(3, 1, "automatic");
        assert.equal((await state(3)).n, 29);
        assert.equal(await qualify(3), "below");
        assert.equal((await call(3, pp, { choice: "accept" })).status, 409);
      },
    );
    await t.test("single and bulk overlap at 30; duplicate approval loses; pair counts once", async () => {
      const a = await pending(3, 31, "manual_upload", true),
        b = await pending(3, 32, "scan_to_add");
      const results = await Promise.all([
        call(1, queue + a + "/approve", {}),
        call(2, queue + "bulk-approve", { ids: [b, a] }),
      ]);
      assert.equal(results[1].data.approved + (results[0].status === 200 ? 1 : 0), 2);
      assert.equal((await state(3)).n, 31);
      assert.equal((await state(3)).trusted, false);
      assert.equal((await row(a)).status, "approved");
      assert.ok((await row(a)).back_image_url);
      assert.equal((await call(1, queue + a + "/reject", {})).status, 400);
      const xp = await computeUserXp(3);
      assert.equal(xp.badgeXp, 0);
      assert.equal((await call(3, pp + "?prompt=1")).data.invite, true);
      assert.equal(xp.imageXp, 345);
      assert.equal((await q("select 1 from notifications where user_id=3")).length, 0);
      assert.equal((await q("select 1 from xp_events where user_id=3")).length, 0);
    });
    await t.test(
      "SUPER_HERO bulk 29 to 31, report and rejected stay excluded; failed items isolated",
      async () => {
        await seed(4, 29);
        const report = await pending(4, 33, "wrong_image:other"),
          a = await pending(4, 34),
          b = await pending(4, 35),
          r = await pending(4, 36);
        assert.equal((await call(3, queue + r + "/approve", {})).status, 403);
        assert.equal((await call(1, queue + r + "/reject", {})).status, 200);
        const result = await call(1, queue + "bulk-approve", { ids: [report, a, a, b, r, 999999] });
        assert.equal(result.data.approved, 2);
        assert.equal(result.data.failed.length, 4);
        assert.equal((await row(report)).status, "pending");
        await approvePhoto(report, 1, "single");
        assert.equal((await state(4)).n, 31);
        assert.equal((await computeUserXp(4)).badgeXp, 0);
        assert.equal((await call(4, pp + "?prompt=1")).data.invite, true);
      },
    );
    await t.test("defer, reopen and accept; old queue and occupied slots untouched", async () => {
      const p = await pending(3, 37);
      assert.equal((await call(3, pp, { choice: "defer" })).data.deferred, true);
      assert.equal((await call(3, pp)).data.invite, true);
      assert.equal((await state(3)).trusted, false);
      assert.equal((await call(3, pp + "?prompt=1")).data.invite, false);
      assert.equal((await state(3)).earned_at, null);
      const race = await Promise.all([call(3, pp, { choice: "accept" }), call(3, pp, { choice: "accept" })]);
      assert.deepEqual(race.map(r=>r.status).sort(), [200,409]);
      assert.equal(race.find(r=>r.status===200)?.data.active, true);
      assert.equal((await call(3, pp + "?prompt=1")).data.invite, false);
      assert.equal((await computeUserXp(3)).badgeXp, 250);
      assert.equal((await q("select 1 from notifications where user_id=3")).length, 1);
      assert.equal((await row(p)).status, "pending");
      assert.equal((await upload(3, 38)).skipsQueue, true);
      assert.equal((await upload(3, 38)).skipsQueue, false);
      assert.equal((await state(3)).n, 31);
    });
    await t.test("grant, revoke, restore, clear and admin list denied to collectors", async () => {
      for (const body of [
        undefined,
        { trusted: true },
        { trusted: false },
        { action: "restore", trusted: true },
        { action: "clear", trusted: false },
      ])
        assert.equal((await call(3, trust, body && { userId: 3, ...body })).status, 403);
      assert.equal((await call(0, trust)).status, 401);
      assert.equal((await call(1, trust)).status, 200);
    });
    await t.test(
      "revocation committed mid-publication beats stale flag, later approvals and retries",
      async () => {
        const blocker = await pool.connect();
        await blocker.query("begin;select id from users where id=3 for update");
        const revoke = changeTrust(3, 1, "revoke");
        const waitLock = async (n: number) => {
          for (let i = 0; i < 100; i++) {
            if (
              (
                await q(
                  `select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock'`,
                )
              ).length >= n
            )
              return;
            await new Promise((r) => setTimeout(r, 10));
          }
          throw Error("No overlap");
        };
        let incoming;
        try {
          await waitLock(1);
          incoming = upload(3, 39);
          await waitLock(2);
        } finally {
          await blocker.query("commit");
          blocker.release();
        }
        await revoke;
        assert.equal((await incoming!).skipsQueue, false);
        assert.equal((await q("select front_image_url from cards where id=39"))[0].front_image_url, null);
        await approvePhoto(await pending(3, 40), 1, "single");
        await historyPage(0, true);
        assert.equal((await call(3, pp)).data.active, false);
        await assert.rejects(choosePledge(3, "accept"));
        assert.equal((await call(1, trust, { userId: 3, trusted: true })).status, 409);
        assert.equal((await call(1, trust, { userId: 3, trusted: true, action: "restore" })).status, 200);
        assert.equal((await upload(3, 41)).skipsQueue, true);
        assert.equal((await computeUserXp(3)).badgeXp, 250);
      },
    );
    await t.test(
      "historical dry run, prior trust, pre-threshold restriction, uncertain revocations and resumable quiet replay",
      async () => {
        await q(
          `update users set created_at='2020-01-01' where id=9; update users set trusted_uploader=true where id in (7,8)`,
        );
        await changeTrust(10, 1, "revoke");
        for (const id of [8, 9, 10, 11]) await seed(id, 30);
        await seed(11, 30);
        assert.equal((await state(11)).n, 30);
        const before = await historyPage();
        console.log("fixture dry run", before.summary);
        assert.equal(before.summary.awards, 0);
        assert.equal(before.summary.xp, 0);
        assert.equal(before.summary.trustedBelow, 1);
        assert.equal(before.summary.restrictedQualified, 1);
        assert.equal(before.summary.uncertain, 1);
        assert.equal(before.summary.invitations, 3);
        assert.equal(before.summary.grants, 0);
        await changeTrust(11, 1, "revoke");
        const page = await historyPage(0, true, 5);
        await historyPage(page.cursor, true);
        assert.equal((await historyPage(0, true)).results.awarded, 0);
        assert.equal((await state(7)).trusted, true);
        assert.equal((await state(7)).earned_at, null);
        assert.equal((await state(8)).trusted, true);
        assert.equal((await state(9)).eligible, false);
        assert.equal((await state(10)).restricted, true);
        assert.equal((await state(11)).trusted, false);
        assert.equal((await q("select * from notifications where user_id>=7")).length, 0);
        assert.equal((await q("select * from user_badges where user_id>=7 and retro")).length, 0);
        assert.equal((await call(8, pp + "?prompt=1")).data.invite, true);
        await choosePledge(8, "accept");
        assert.equal((await state(8)).grant_source, null);
        assert.equal((await computeUserXp(8)).badgeXp, 250);
        assert.equal((await call(9, pp + "?prompt=1")).data.invite, false);
        await changeTrust(9, 1, "clear");
        assert.equal((await state(9)).eligible, true);
        process.env.PICTURE_PERFECT_ENABLED = "false";
        assert.equal((await upload(7, 42)).skipsQueue, true);
        process.env.PICTURE_PERFECT_ENABLED = "true";
      },
    );
    await t.test(
      "interrupted award after approval; rollback, recover and race reconciliation, award and revocation",
      async () => {
        await seed(12, 29);
        const p = await pending(12, 43);
        await q(
          `alter table admin_audit_logs add constraint fixture_failure check(entity_id<>12 or action_type<>'picture_perfect')`,
        );
        try {
          await approvePhoto(p, 1, "single");
          assert.equal((await row(p)).status, "approved");
          assert.equal((await state(12)).earned_at, null);
          await assert.rejects(choosePledge(12, "accept"));
          assert.equal((await state(12)).trusted, false);
          assert.equal((await state(12)).pledge, null);
          assert.equal((await state(12)).earned_at, null);
        } finally {
          await q("alter table admin_audit_logs drop constraint fixture_failure");
        }
        await choosePledge(12,"accept");
        await Promise.all([
          historyPage(11, true),
          qualify(12),
          qualify(12),
          changeTrust(12, 1, "revoke"),
          approvePhoto(await pending(12, 44), 2, "single"),
        ]);
        assert.equal((await computeUserXp(12)).badgeXp, 250);
        assert.equal((await state(12)).restricted, true);
        assert.equal(
          (await q(`select 1 from admin_audit_logs where entity_id=12 and action_type='picture_perfect'`))
            .length,
          1,
        );
        await q(`update pending_card_images set status='reversed' where user_id=12 and card_id=1`);
        assert.equal((await state(12)).review, true);
      },
    );
    await t.test(
      "older audit proves a submitted back; front-only, mismatched actor and missing audit remain ambiguous",
      async () => {
        await seed(14, 32, null);
        await q(`update pending_card_images set back_image_url=front_image_url||'back' where user_id=14 and card_id<>31;
      insert into admin_audit_logs(admin_user_id,action_type,entity_type,entity_id,notes)
        select case when card_id=32 then 2 else 1 end,'card_image_update','card',card_id,
        '{"source":"photo_approval","pendingImageId":'||id||',"sides":["frontImageUrl","backImageUrl"]}'
        from pending_card_images where user_id=14`);
        const s = await state(14);
        assert.equal(s.n, 30);
        assert.equal(s.ambiguous, 2);
        assert.equal((await historyPage(13, true)).results.awarded, 0);
        assert.equal((await state(14)).trusted, false);
        assert.equal((await historyPage(13, true)).results.awarded, 0);
      },
    );
    await t.test(
      "30th single approval invites without awarding; invite acceptance cannot undo concurrent revocation",
      async () => {
        await seed(15, 29);
        const p = await pending(15, 61);
        const r = await Promise.all([
          call(1, queue + p + "/approve", {}),
          call(2, queue + p + "/approve", {}),
        ]);
        assert.equal(r.filter((x) => x.status === 200).length, 1);
        assert.equal((await state(15)).n, 30);
        assert.equal((await computeUserXp(15)).badgeXp, 0);
        await Promise.allSettled([changeTrust(15, 1, "revoke"), choosePledge(15, "accept")]);
        assert.equal((await state(15)).restricted, true);
        assert.equal((await state(15)).trusted, false);
        await approvePhoto(await pending(15, 62), 1, "bulk");
        assert.equal((await state(15)).n, 31);
        assert.equal((await computeUserXp(15)).badgeXp, (await state(15)).pledge === "accept" ? 250 : 0);
        await changeTrust(16, 1, "revoke");
        await seed(16, 29);
        await approvePhoto(await pending(16, 63), 2, "single");
        assert.equal((await state(16)).eligible, false);
        assert.equal((await computeUserXp(16)).badgeXp, 0);
      },
    );
    await t.test("manual grant below threshold, manual-only subsets and same-byte retries", async () => {
      assert.equal((await call(1, trust, { userId: 17, trusted: true })).status, 200);
      assert.equal((await state(17)).earned_at, null);
      await q(`insert into card_sets(name,slug,year) values('protected','2016-2016-upper-deck-marvel-masterpieces-red-spectrum-foil',2016);
      update cards set set_id=(select id from card_sets where name='protected') where id=65`);
      assert.equal((await upload(17, 65)).skipsQueue, false);
      const send = (n: number) =>
        submitPhoto({
          userId: 18,
          cardId: n,
          frontImageUrl: "https://fixture.invalid/image" + n,
          source: "manual_upload",
          frontDigest: "identical",
        });
      const a = await send(66),
        b = await send(67);
      await approvePhoto(a.pendingImage.id, 1, "single");
      await approvePhoto(b.pendingImage.id, 2, "bulk");
      assert.equal((await state(18)).n, 1);
    });
    await t.test(
      "visual reference preparation failure cannot publish; offline vector persists atomically",
      async () => {
        const { initializeDevScanReferences, saveDevScanReference } =
          await import("../services/devScanReferenceSave");
        const { embedCatalogVisualImage } = await import("../services/catalogVisualModel");
        process.env.SCAN_VISUAL_RETRIEVAL = "on";
        try {
          await initializeDevScanReferences();
          const bad = await submitPhoto({
            userId: 17,
            cardId: 68,
            frontImageUrl: "http://127.0.0.1/blocked",
            source: "manual_upload",
            frontDigest: "invalid",
          });
          assert.equal(bad.skipsQueue, false);
          await assert.rejects(approvePhoto(bad.pendingImage.id, 1, "single"));
          assert.equal((await row(bad.pendingImage.id)).status, "pending");
          const vector = await embedCatalogVisualImage(
            fs.readFileSync("badge_images/picture_perfect.webp"),
            "background",
            { offline: true },
          );
          const url = "https://fixture.invalid/vector";
          await db.transaction(async (tx) => {
            await tx.execute(sql`update cards set front_image_url=${url} where id=69`);
            await saveDevScanReference(tx, 69, { url, vector });
          });
          assert.equal(
            (await q("select embedding from dev_scan_reference_overrides where card_id=69"))[0].embedding
              .length,
            384,
          );
        } finally {
          process.env.SCAN_VISUAL_RETRIEVAL = "off";
        }
      },
    );
    await t.test(
      "multipart type, bytes, size, association, ownership, scan and replacement gates",
      async () => {
        const photo = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } })
          .png()
          .toBuffer();
        const form = (bytes: Buffer, type = "image/png") => {
          const f = new FormData();
          f.append("frontImage", new Blob([new Uint8Array(bytes)], { type }), "f.png");
          return f;
        };
        const path = "cards/45/upload";
        assert.equal((await call(0, path, form(photo))).status, 401);
        for (const f of [form(photo, "text/plain"), form(Buffer.from("bad")), form(Buffer.alloc(5242881))])
          assert.equal((await call(3, path, f)).status, 400);
        assert.equal((await call(3, "cards/99999/upload", form(photo))).status, 404);
        assert.equal((await call(13, path, form(photo))).data.autoApproved, false);
        assert.equal((await call(3, path, form(photo))).data.autoApproved, true);
        const scan = "cards/46/submit-scan-image",
          imageUrl = "https://fixture.invalid/scan";
        await q(
          `insert into scan_uploads(user_id,image_url,photo_digest,top_match_card_id,confidence_level) values(3,$1,'scan',46,'high')`,
          [imageUrl],
        );
        assert.equal((await call(13, scan, { imageUrl })).status, 400);
        assert.equal((await call(3, scan, { imageUrl })).data.autoApproved, true);
        assert.equal((await call(3, scan, { imageUrl })).data.autoApproved, false);
        process.env.TRUSTED_PHOTOS_ENABLED = "false";
        assert.equal((await upload(3, 47)).skipsQueue, false);
        process.env.PICTURE_HISTORY_ENABLED = "false";
        await assert.rejects(historyPage(0, true));
      },
    );
    await t.test(
      "private ballot edit, suggestion, admin results and safe export during voting window",
      { skip: Date.now() >= Date.parse("2027-01-08T06:00:00Z") },
      async () => {
        assert.equal((await call(0, "roadmap")).status, 401);
        assert.equal((await call(5, "roadmap", { choices: [1, 2, 3, 4] })).status, 400);
        await call(5, "roadmap", { choices: [1, 2], suggestion: "first" });
        const edit = await call(5, "roadmap", { choices: [3], suggestion: "=test" });
        assert.equal(edit.data.total, 1);
        assert.deepEqual(edit.data.mine.choices, [3]);
        assert.equal((await call(4, "roadmap")).data.mine, undefined);
        assert.equal((await call(5, "admin/holiday")).status, 403);
        const result = (await call(1, "admin/holiday")).data.votes;
        assert.deepEqual(result.suggestions, ["=test"]);
        assert.ok(exportFeedback(result.suggestions).includes("test"));
      },
    );
    await t.test("concurrent retries only submit one review; changed bytes are separate", async () => {
      const [a,b] = await Promise.all([upload(23,195), upload(23,195)]);
      assert.equal(a.pendingImage.id, b.pendingImage.id);
      const changed = await submitPhoto({userId:23,cardId:195,source:"manual_upload",
        frontDigest:"new",frontImageUrl:"https://fixture.invalid/new"});
      assert.notEqual(a.pendingImage.id,changed.pendingImage.id);
    });
    await t.test("retired cards and subgroups suppress artwork without dropping ownership", async () => {
      const {tileFront, tileBack} = await import('../services/catalogArtwork');
      const {cards} = await import('../../shared/schema');

      await q(`insert into card_sets(name,slug,year) values('hidden','hidden',2026);
        update cards set set_id=(select id from card_sets where slug='hidden'), front_image_url='front', back_image_url='back' where id=196`);
      const read = async () => (await db.select({front:tileFront,back:tileBack}).from(cards).where(eq(cards.id,196)))[0];
      assert.deepEqual(await read(),{front:'front',back:'back'});
      await q(`update cards set archived_at=now() where id=196`);
      assert.deepEqual(await read(),{front:null,back:null});
      await q(`update cards set archived_at=null where id=196;update card_sets set is_active=false where slug='hidden'`);
      assert.deepEqual(await read(),{front:null,back:null});
      await q(`insert into main_sets(name,slug,is_active) values('hidden','hidden',false);
        update card_sets set is_active=true,main_set_id=(select id from main_sets where slug='hidden') where slug='hidden'`);
      assert.deepEqual(await read(),{front:null,back:null});
      await q(`update main_sets set is_active=true where slug='hidden'`);
      assert.deepEqual(await read(),{front:'front',back:'back'});
    });
    await t.test("paired photos: select either side, preserve its opposite, and record only the accepted side", async () => {
      for (const [card, side] of [[197, "back"], [198, "front"]] as const) {
        const id = await pending(23, card, "manual_upload", true);
        await q("update cards set front_image_url='original front',back_image_url='original back' where id=$1", [card]);
        const endpoint = queue + id + "/approve";
        assert.equal((await call(3, endpoint, {onlySide:side})).status, 403);
        assert.equal((await call(1, endpoint, {onlySide:"invalid"})).status, 400);
        assert.equal((await call(1, endpoint, {onlySide:side, overrideImageUrl:"https://fixture.invalid/custom"})).status, 400);
        assert.equal((await call(1, endpoint, {onlySide:side})).status, 200);
        const [saved] = await q('select front_image_url,back_image_url from cards where id=$1',[card]);
        assert.equal(saved.front_image_url, side === 'front' ? `https://fixture.invalid/${card}` : 'original front');
        assert.equal(saved.back_image_url, side === 'back' ? `https://fixture.invalid/${card}b` : 'original back');
        const approved = await row(id);
        assert.equal(approved.status, 'approved');
        assert.equal(approved[side === 'back' ? 'front_image_url' : 'back_image_url'], null);
        const [audit] = await q("select notes from admin_audit_logs where entity_id=$1 and action_type='card_image_update'",[card]);
        assert.deepEqual(JSON.parse(audit.notes).sides,[side+'ImageUrl']);
        assert.equal((await call(1, endpoint, {onlySide:side})).status, 400);
      }
      const single = await pending(23, 199);
      assert.equal((await call(1, queue + single + '/approve', {onlySide:'back'})).status, 400);
      assert.equal((await row(single)).status, 'pending');
    });
    await t.test("30th manual approval adds 10 + 250 only once, independent of trust", async () => {
      const id=24;
      process.env.TRUSTED_PHOTOS_ENABLED="true";
      process.env.PICTURE_HISTORY_ENABLED="true";
      await q("insert into users(id,username,firebase_uid,email,plan) values(24,'threshold','threshold','threshold@invalid.test','SIDE_KICK')");
      await seed(id,29);
      const before=await computeUserXp(id);
      const trigger=await pending(id,180);
      await approvePhoto(trigger,1,'single');
      assert.equal((await computeUserXp(id)).badgeXp,before.badgeXp);
      await choosePledge(id,'defer'); await choosePledge(id,'accept');
      const after=await computeUserXp(id);
      assert.equal(after.imageXp-before.imageXp,10);
      assert.equal(after.badgeXp-before.badgeXp,250);
      assert.equal(after.totalXp-before.totalXp,260);

      await changeTrust(id,1,'revoke'); await changeTrust(id,1,'restore');
      assert.equal(await qualify(id),'existing');
      assert.equal((await computeUserXp(id)).totalXp,after.totalXp);
      assert.equal((await q('select id from user_badges where user_id=24')).length,1);
    });
  },
);
