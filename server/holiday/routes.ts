import type { Express, RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { inChristmas, voteEnd } from "../../shared/holiday";
import { checkChristmas } from "./badge";
import { ballot, rankVotes } from "../../shared/holidayBallot";
import { campaignStatus, launch, testEmail, startWorker } from "./campaign";

async function results(id: number, admin: boolean) {
  const {
    rows: [mine],
  } = await db.execute(
    sql`select choices,suggestion from holiday_ballots where user_id=${id}`,
  );
  const closed = Date.now() >= voteEnd;
  if (!mine && !admin) return { closed };
  const { rows } = await db.execute(
    sql`select choices${admin ? sql`,suggestion` : sql``} from holiday_ballots`,
  );
  return {
    closed,
    mine,
    total: rows.length,
    ranking: rankVotes(rows as { choices: number[] }[]),
    suggestions: admin
      ? rows.map((row) => row.suggestion).filter(Boolean)
      : undefined,
  };
}
export function registerHoliday(app: Express, auth: RequestHandler) {
  const handle =
    (fn: (req: any) => Promise<unknown>, admin = false): RequestHandler =>
    async (req: any, res) => {
      res.set("Cache-Control", "private, no-store");
      if (admin && !req.user.isAdmin) return res.sendStatus(403);
      try {
        res.json(await fn(req));
      } catch (e) {
        console.warn("Holiday request failed", req.path, (e as any)?.code);
        res
          .status(503)
          .json({
            message:
              "Unable to complete this request. Refresh and check the current status.",
          });
      }
    };
  app.post(
    "/api/holiday/visit",
    auth,
    handle(async (req) => ({
      active: inChristmas(),
      earned: await checkChristmas(req.user.id),
    })),
  );
  app.get(
    "/api/roadmap",
    auth,
    handle((req) => results(req.user.id, false)),
  );
  app.post("/api/roadmap", auth, async (req: any, res, next) => {
    const parsed = ballot.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({
          message:
            "Choose 1 to 3 distinct priorities and use up to 750 characters.",
        });
    if (Date.now() >= voteEnd)
      return res.status(409).json({ message: "Voting is closed." });
    const { choices, suggestion } = parsed.data;
    return handle(async () => {
      const open = sql`clock_timestamp() < timestamptz '2027-01-08 00:00 America/Chicago'`;
      const saved =
        await db.execute(sql`insert into holiday_ballots(user_id,choices,suggestion)
        select ${req.user.id},array[${sql.join(
          choices.map((n) => sql`${n}`),
          sql`, `,
        )}]::integer[],${suggestion} where ${open}
        on conflict(user_id) do update set choices=excluded.choices,suggestion=excluded.suggestion,updated_at=now() where ${open} returning user_id`);
      if (!saved.rows.length) throw Error("closed");
      return results(req.user.id, false);
    })(req, res, next);
  });
  app.get(
    "/api/admin/holiday",
    auth,
    handle(
      async (req) => ({
        votes: await results(req.user.id, true),
        campaign: await campaignStatus(),
      }),
      true,
    ),
  );
  app.post(
    "/api/admin/holiday/test",
    auth,
    handle((req) => testEmail(req.body, req.user), true),
  );
  app.post(
    "/api/admin/holiday/launch",
    auth,
    handle((req) => launch(req.body, req.user), true),
  );
  startWorker();
}
