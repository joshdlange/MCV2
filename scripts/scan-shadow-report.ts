/**
 * Read-only Stage 3 shadow report: compares logged "which version?" and best-of-both evidence with what
 * collectors actually picked. Collector picks are a proxy, not ground truth.
 *
 *   npx tsx scripts/scan-shadow-report.ts [days=7]
 */
import pg from "pg";

const days = Number(process.argv[2] ?? 7);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c default_transaction_read_only=on" });
const { rows } = await pool.query(
  `SELECT picked_card_id AS picked, ranked_card_ids AS ranked, shadow FROM dev_scan_events
   WHERE status = 'success' AND shadow IS NOT NULL AND created_at > now() - make_interval(days => $1)`, [days]);
const picked = rows.filter(r => r.picked);
const top1 = (r: any) => r.ranked?.[0] === r.picked;
const group = (pred: (r: any) => boolean) => {
  const g = picked.filter(pred);
  return { scansWithPick: g.length, pickWasFirst: g.filter(top1).length };
};
const both = picked.filter(r => r.shadow.bothRefTopCardId);
console.log(JSON.stringify({
  days, scans: rows.length, scansWithPick: picked.length,
  versionAmbiguous: group(r => r.shadow.versionAmbiguous),
  versionClear: group(r => !r.shadow.versionAmbiguous),
  byTopReference: Object.fromEntries(["index", "supplement", "replacement", "user-photo"].map(k => [k, group(r => r.shadow.topRef === k)])),
  bestOfBoth: { wouldChangeFirst: rows.filter(r => r.shadow.bothRefTopCardId).length, withPick: both.length,
    currentFirstRight: both.filter(top1).length, bestOfBothRight: both.filter(r => r.shadow.bothRefTopCardId === r.picked).length },
}, null, 1));
await pool.end();
