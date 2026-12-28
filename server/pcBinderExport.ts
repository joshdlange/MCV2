import type { Express, RequestHandler } from "express";
import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { MAX_CARDS_PER_PC_BINDER, parsePositiveId } from "./services/pcBinderSubset";
import { getCardSetIdentity } from "../client/src/lib/setDisplayName";

// Opt in explicitly in production. No shared switch with binder access or sharing.
export function binderExportEnabled() {
  return (
    process.env.PC_BINDER_EXPORT_ENABLED === "true" ||
    (process.env.NODE_ENV === "development" && process.env.PC_BINDER_EXPORT_ENABLED !== "false")
  );
}

export function csvCell(value: unknown) {
  const text = String(value ?? "");
  // Quote every field, and force potentially executable cells to text. Test
  // compatibility forms without normalizing the collector's actual data.
  const unsafe =
    /^[\s\p{Cc}\p{Cf}]*[=+@-]/u.test(text.normalize("NFKC")) || /^[\s\p{Cf}]*[\t\r\n]/u.test(text);
  return `"${unsafe ? "'" : ""}${text.replaceAll('"', '""')}"`;
}

function filename(name: string) {
  const stem = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-zA-Z0-9_-]+/g, " ")
    .slice(0, 60)
    .trim();
  return `MCV - ${stem || "PC Binder"}.csv`;
}

type Row = {
  year: number | null;
  parent: string | null;
  subset: string | null;
  card_number: string;
  name: string;
  variation: string | null;
  owned: boolean;
  quantity: number | null;
};
const normalize = (s?: string | null) => s?.trim().replace(/\s+/g, " ").toLowerCase();
function csv(rows: Row[]) {
  const lines = [
    ["Year", "Set", "Subset", "Card Number", "Card Name", "Variant", "Ownership Status", "Quantity"]
      .map(csvCell)
      .join(","),
  ];
  for (const row of rows) {
    const { masterName, subsetName } = getCardSetIdentity(row.subset ?? "", row.parent);
    const variant = normalize(row.variation) === normalize(subsetName) ? null : row.variation;
    lines.push(
      [
        row.year,
        masterName || row.subset,
        masterName ? subsetName : null,
        row.card_number,
        row.name,
        variant,
        row.owned ? "Owned" : "Missing",
        row.owned && Number(row.quantity) > 0 ? row.quantity : null,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

class ExportError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retry?: number,
  ) {
    super(message);
  }
}

type Db = NodePgDatabase<any>;
async function loadExport(db: Db, userId: number, binderId: number) {
  return db.transaction(async (tx) => {
    // Database clock and atomic upserts serialize concurrent instances on
    // these two account keys only. Any rejection rolls both increments back.
    for (const [seconds, maximum] of [
      // Check the longer window first so simultaneous limits return the real wait.
      [86400, 3],
      [60, 3],
    ]) {
      const key = `pc-export:${seconds}:${userId}`;
      const expired = sql`market_refresh_throttle.started_at <= statement_timestamp() - make_interval(secs => ${seconds})`;
      const {
        rows: [usage],
      } = await tx.execute<{ hits: number; retry: number }>(sql`
        INSERT INTO market_refresh_throttle(key, started_at, hits) VALUES (${key}, statement_timestamp(), 1)
        ON CONFLICT(key) DO UPDATE SET
          hits = CASE WHEN ${expired} THEN 1 ELSE market_refresh_throttle.hits + 1 END,
          started_at = CASE WHEN ${expired} THEN statement_timestamp() ELSE market_refresh_throttle.started_at END
        RETURNING hits, greatest(1, ceil(${seconds} - extract(epoch FROM statement_timestamp() - started_at)))::int AS retry`);
      if (usage.hits > maximum)
        throw new ExportError(
          429,
          `Export limit reached. Try again in ${Math.ceil(usage.retry / 60)} min.`,
          usage.retry,
        );
    }
    // One snapshot for current plan, ownership and saved membership. No cached
    // plan/admin bypass, no dependency on payment provider IDs or public links.
    const { rows } = await tx.execute<
      Row & { eligible: boolean; binder: string | null; member: number | null }
    >(sql`
      WITH account AS (
        SELECT id, (plan = 'SUPER_HERO' AND (subscription_status = 'active' OR complimentary_access_granted_at IS NOT NULL)) AS eligible
        FROM users WHERE id = ${userId}
      )
      SELECT a.eligible, b.name AS binder, p.card_id AS member, cs.year, ms.name AS parent, cs.name AS subset,
        c.card_number, c.name, c.variation, uc.id IS NOT NULL AS owned, uc.quantity
      FROM account a LEFT JOIN pc_binders b ON a.eligible AND b.user_id = a.id AND b.id = ${binderId}
      LEFT JOIN pc_binder_cards p ON p.binder_id = b.id
      LEFT JOIN cards c ON c.id = p.card_id
      LEFT JOIN card_sets cs ON cs.id = c.set_id
      LEFT JOIN main_sets ms ON ms.id = cs.main_set_id
      LEFT JOIN user_collections uc ON uc.user_id = a.id AND uc.card_id = p.card_id
      ORDER BY p.added_at, p.id LIMIT ${MAX_CARDS_PER_PC_BINDER + 1}`);
    if (!rows[0]?.eligible) throw new ExportError(403, "An active Super Hero plan is required to export.");
    if (rows[0].binder == null) throw new ExportError(404, "PC binder not found.");
    if (rows[0].member == null) throw new ExportError(409, "Add a card to this binder before exporting.");
    if (rows.length > MAX_CARDS_PER_PC_BINDER || new Set(rows.map((r) => r.member)).size !== rows.length) {
      throw new ExportError(409, "Binder exceeds its limit or has duplicate records. Contact support.");
    }
    return { name: filename(rows[0].binder), body: csv(rows), count: rows.length };
  });
}

export function registerPcBinderExport(app: Express, authenticate: RequestHandler, db: Db) {
  app.post(
    "/api/pc-binders/:id/export",
    (req, res, next) => {
      res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      const binderId = parsePositiveId(req.params.id);
      res.once("close", () => {
        const outcome =
          !res.writableFinished || res.statusCode >= 500
            ? "failed"
            : res.statusCode === 429
              ? "rate-limited"
              : res.statusCode === 200
                ? "successful"
                : "denied";
        console.info("[PcBinderExport]", {
          userId: (req as any).user?.id ?? null,
          binderId,
          at: new Date().toISOString(),
          rows: outcome === "successful" ? res.locals.exportCount : 0,
          outcome,
        });
      });
      next();
    },
    authenticate,
    async (req, res) => {
      try {
        if (!binderExportEnabled()) throw new ExportError(404, "Binder export is unavailable.");
        const id = parsePositiveId(req.params.id);
        if (
          !id ||
          req.originalUrl.includes("?") ||
          req.headers["transfer-encoding"] ||
          Number(req.headers["content-length"] ?? 0) !== 0
        ) {
          throw new ExportError(400, "Select one binder with no additional parameters.");
        }
        const result = await loadExport(db, (req as any).user.id, id);
        res.locals.exportCount = result.count;
        res.set({
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${result.name}"`,
        });
        res.end(result.body);
      } catch (error) {
        const failure =
          error instanceof ExportError
            ? error
            : new ExportError(500, "Could not export this binder. Please try again.");
        if (failure.retry) res.set("Retry-After", String(failure.retry));
        res.status(failure.status).json({ message: failure.message });
      }
    },
  );
}
