import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db';

/**
 * Cancellation feedback: after a collector cancels Super Hero (Stripe or
 * Apple), send ONE optional "why did you cancel?" email and store the answer
 * for review in Admin. No offers, no discounts, no win-back links, and the
 * cancellation itself is never touched.
 */

export const CANCELLATION_REASONS = [
  { value: 'too_expensive', label: 'It costs more than I want to spend' },
  { value: 'not_using', label: "I'm not using it enough" },
  { value: 'missing_cards', label: 'Cards or sets I collect are missing' },
  { value: 'missing_features', label: "It's missing a feature I need" },
  { value: 'values_accuracy', label: "Card values weren't accurate enough" },
  { value: 'technical_issues', label: "Something wasn't working right" },
  { value: 'taking_break', label: "I'm taking a break from collecting" },
  { value: 'other', label: 'Something else' },
] as const;

export type CancellationReason = typeof CANCELLATION_REASONS[number]['value'];
export const REASON_VALUES = new Set<string>(CANCELLATION_REASONS.map((r) => r.value));
export const DETAILS_MAX = 1000;
/** Feedback links stay valid this long after the email is sent. */
export const TOKEN_TTL_MS = 60 * 24 * 60 * 60 * 1000;
/** Only cancellations this recent trigger the email (no backlog sends). */
export const EVENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FEEDBACK_PROVIDERS = new Set(['stripe', 'apple']);
const APP_URL = 'https://app.marvelcardvault.com';

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error('SESSION_SECRET is required to sign feedback links');
  return s;
}

function sign(payload: string): string {
  // Domain-separated from unsubscribe tokens, which sign bare emails.
  return crypto.createHmac('sha256', secret()).update(`cancellation-feedback:${payload}`).digest('hex').slice(0, 32);
}

export function createFeedbackToken(userId: number, provider: string, issuedAt = new Date()): string {
  const payload = `${userId}.${provider}.${issuedAt.getTime()}`;
  return `${payload}.${sign(payload)}`;
}

export function verifyFeedbackToken(token: string, now = new Date()): { userId: number; provider: string } | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 4) return null;
  const [uid, provider, ts, sig] = parts;
  const userId = Number(uid);
  const issued = Number(ts);
  if (!Number.isInteger(userId) || userId <= 0 || !FEEDBACK_PROVIDERS.has(provider) || !Number.isFinite(issued)) return null;
  const expected = sign(`${uid}.${provider}.${ts}`);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  if (issued > now.getTime() + 5 * 60 * 1000 || now.getTime() - issued > TOKEN_TTL_MS) return null;
  return { userId, provider };
}

export function buildFeedbackUrl(userId: number, provider: string, issuedAt = new Date()): string {
  return `${APP_URL}/api/cancellation-feedback?t=${encodeURIComponent(createFeedbackToken(userId, provider, issuedAt))}`;
}

/** Which subscription changes count as a cancellation (payment failures do not). */
export function isCancellationStatus(status: string): boolean {
  return status === 'cancellation_scheduled' || status === 'churned_canceled';
}

/** Pure trigger decision, kept separate so it can be tested without a DB. */
export function shouldRequestFeedback(input: {
  provider: string; status: string; occurredAt: Date; activatedAt: Date | null; now: Date; isProduction: boolean;
}): boolean {
  if (!input.isProduction || !input.activatedAt) return false;
  if (!FEEDBACK_PROVIDERS.has(input.provider) || !isCancellationStatus(input.status)) return false;
  const at = input.occurredAt.getTime();
  if (Number.isNaN(at)) return false;
  if (at < input.activatedAt.getTime()) return false; // never retroactive
  return input.now.getTime() - at <= EVENT_MAX_AGE_MS;
}

/**
 * Called (fire-and-forget) after a subscription transition is applied.
 * Never throws: a feedback email must never affect billing handling.
 */
export async function onSubscriptionTransitionApplied(t: {
  provider: string; userId: number; status: string; occurredAt: Date;
}): Promise<'sent' | 'failed' | 'skipped'> {
  try {
    if (!isCancellationStatus(t.status)) return 'skipped';
    const { getLifecycleActivatedAt, sendCancellationFeedbackEmail } = await import('../jobs/lifecycleEmails');
    const activatedAt = await getLifecycleActivatedAt('cancellation-feedback');
    if (!shouldRequestFeedback({
      provider: t.provider, status: t.status, occurredAt: t.occurredAt, activatedAt,
      now: new Date(), isProduction: !!process.env.REPLIT_DEPLOYMENT,
    })) return 'skipped';

    // Still paying through another provider (e.g. moved from web to Apple)?
    // Then they did not really leave; don't ask.
    const other: any = await db.execute(sql`
      SELECT 1 FROM subscription_truth_snapshots
      WHERE user_id = ${t.userId} AND provider <> ${t.provider} AND status = 'paying' LIMIT 1
    `);
    if ((other.rows ?? other).length) return 'skipped';

    const u: any = await db.execute(sql`
      SELECT id, email, display_name FROM users WHERE id = ${t.userId} LIMIT 1
    `);
    const user = (u.rows ?? u)[0];
    if (!user?.email) return 'skipped';
    const result = await sendCancellationFeedbackEmail(
      { id: Number(user.id), email: user.email, displayName: user.display_name },
      buildFeedbackUrl(Number(user.id), t.provider),
    );
    console.log(`[CancellationFeedback] ${result} for user ${t.userId} (${t.provider})`);
    return result;
  } catch (err) {
    console.error(`[CancellationFeedback] error for user ${t.userId}:`, err);
    return 'failed';
  }
}

export function validateSubmission(reason: unknown, details: unknown): { reason: CancellationReason; details: string | null } | { error: string } {
  const r = String(reason ?? '').trim();
  if (!REASON_VALUES.has(r)) return { error: 'Please pick the reason that fits best.' };
  const d = String(details ?? '').replace(/\r\n/g, '\n').trim();
  if (d.length > DETAILS_MAX) return { error: `Please keep your note under ${DETAILS_MAX} characters.` };
  return { reason: r as CancellationReason, details: d || null };
}

export async function saveFeedback(userId: number, provider: string, reason: CancellationReason, details: string | null): Promise<void> {
  await db.execute(sql`
    INSERT INTO cancellation_feedback (user_id, provider, reason, details)
    VALUES (${userId}, ${provider}, ${reason}, ${details})
    ON CONFLICT (user_id) DO UPDATE SET
      provider = EXCLUDED.provider, reason = EXCLUDED.reason, details = EXCLUDED.details, updated_at = now()
  `);
}

export async function getExistingFeedback(userId: number): Promise<{ reason: string; details: string | null } | null> {
  const r: any = await db.execute(sql`SELECT reason, details FROM cancellation_feedback WHERE user_id = ${userId} LIMIT 1`);
  const row = (r.rows ?? r)[0];
  return row ? { reason: row.reason, details: row.details } : null;
}

export async function getFeedbackSummary(limit = 50) {
  const [counts, recent, sent]: any[] = await Promise.all([
    db.execute(sql`SELECT reason, count(*)::int AS n FROM cancellation_feedback GROUP BY reason`),
    db.execute(sql`
      SELECT f.id, f.provider, f.reason, f.details, f.created_at, f.updated_at, u.username, u.plan
      FROM cancellation_feedback f LEFT JOIN users u ON u.id = f.user_id
      ORDER BY f.updated_at DESC LIMIT ${limit}
    `),
    db.execute(sql`
      SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'failed')::int AS failed
      FROM email_logs WHERE job_name = 'lifecycle-cancellation-feedback'
    `),
  ]);
  const countMap = new Map<string, number>(((counts.rows ?? counts) as any[]).map((r) => [r.reason, Number(r.n)]));
  const s = (sent.rows ?? sent)[0] ?? {};
  const responses = [...countMap.values()].reduce((a, b) => a + b, 0);
  return {
    emailsSent: Number(s.sent ?? 0),
    emailsFailed: Number(s.failed ?? 0),
    responses,
    reasons: CANCELLATION_REASONS.map((r) => ({ value: r.value, label: r.label, count: countMap.get(r.value) ?? 0 })),
    recent: ((recent.rows ?? recent) as any[]).map((r) => ({
      id: Number(r.id),
      username: r.username ?? null,
      currentPlan: r.plan ?? null,
      provider: r.provider,
      reason: r.reason,
      reasonLabel: CANCELLATION_REASONS.find((x) => x.value === r.reason)?.label ?? r.reason,
      details: r.details ?? null,
      submittedAt: new Date(r.updated_at).toISOString(),
    })),
  };
}

// ── Collector-facing page (server-rendered, dark theme) ─────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function shell(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} | Marvelous Card Vault</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0b0d12;color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.5}
.wrap{max-width:560px;margin:0 auto;padding:32px 16px 48px}.card{background:#14171e;border:1px solid #2a2d34;border-radius:14px;padding:28px 22px}
.eyebrow{margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:2px;color:#ED1D24;text-transform:uppercase}
h1{margin:0 0 10px;font-size:24px;line-height:1.25;overflow-wrap:anywhere}p{margin:0 0 16px;color:#b6bcc6;font-size:15px;overflow-wrap:anywhere}
fieldset{border:0;padding:0;margin:0 0 18px}legend{font-weight:600;margin-bottom:10px;font-size:15px}
label.opt{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;margin-bottom:8px;border:1px solid #2f333c;border-radius:10px;background:#1a1e26;cursor:pointer;font-size:15px;overflow-wrap:anywhere}
label.opt:hover{border-color:#4b5160}label.opt input{margin-top:3px;accent-color:#ED1D24;flex:none;width:18px;height:18px}
label.opt:has(input:checked){border-color:#ED1D24;background:#231518}
.note-label{display:block;font-weight:600;margin-bottom:6px;font-size:15px}.hint{font-size:13px;color:#8a919c;margin:6px 0 0}
textarea{width:100%;min-height:110px;padding:12px;border-radius:10px;border:1px solid #3a3f4a;background:#1d2129;color:#fff;font:inherit;font-size:15px;resize:vertical}
textarea::placeholder{color:#8a919c}textarea:focus,label.opt:focus-within{outline:2px solid #ED1D24;outline-offset:2px}
button{margin-top:18px;width:100%;padding:14px 18px;border:0;border-radius:10px;background:#ED1D24;color:#fff;font-weight:700;font-size:16px;cursor:pointer}
button:focus-visible{outline:2px solid #fff;outline-offset:2px}.err{background:#3a1416;border:1px solid #7f1d1d;color:#fecaca;padding:10px 12px;border-radius:8px;margin-bottom:16px;font-size:14px}
.brand{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:18px;font-weight:800;letter-spacing:1.5px;color:#fff;font-size:18px}.brand img{border-radius:6px}.foot{text-align:center;font-size:12px;color:#6b7280;margin-top:18px}
a.btn{display:inline-block;padding:12px 20px;border-radius:10px;background:#ED1D24;color:#fff;text-decoration:none;font-weight:700}
</style></head><body><div class="wrap"><div class="brand"><img src="/email-assets/brand-mark.png" alt="" width="28" height="28"> MARVELOUS CARD VAULT</div><div class="card">${body}</div>
<p class="foot">Marvelous Card Vault is not affiliated with Marvel, Disney, Upper Deck, Topps, or any card manufacturer.</p></div></body></html>`;
}

export function renderFeedbackForm(token: string, opts: { selected?: string | null; details?: string | null; error?: string | null; updating?: boolean } = {}): string {
  const options = CANCELLATION_REASONS.map((r) => `<label class="opt"><input type="radio" name="reason" value="${r.value}"${opts.selected === r.value ? ' checked' : ''} required> <span>${esc(r.label)}</span></label>`).join('');
  return shell('Why did you cancel?', `
<p class="eyebrow">One quick question</p>
<h1>What led you to cancel Super Hero?</h1>
<p>Your cancellation is already done, and this will not change your account. Answering is optional, and it goes only to the Marvelous Card Vault team.</p>
${opts.updating ? '<p>You already answered. You can change your answer below.</p>' : ''}
${opts.error ? `<div class="err" role="alert">${esc(opts.error)}</div>` : ''}
<form method="post" action="/api/cancellation-feedback">
<input type="hidden" name="t" value="${esc(token)}">
<fieldset><legend>Pick the reason that fits best</legend>${options}</fieldset>
<label class="note-label" for="details">Anything else you want to tell us? (optional)</label>
<textarea id="details" name="details" maxlength="${DETAILS_MAX}" placeholder="Anything you want the team to know">${esc(opts.details ?? '')}</textarea>
<p class="hint">Up to ${DETAILS_MAX} characters.</p>
<button type="submit">Send Feedback</button>
</form>`);
}

export function renderFeedbackThanks(): string {
  return shell('Thank you', `
<p class="eyebrow">Feedback received</p>
<h1>Thank you for telling us</h1>
<p>Every answer is read by the team and helps decide what we build and fix next.</p>
<p>Your vault and every card in it stay right where you left them.</p>
<a class="btn" href="${APP_URL}">Back to Marvelous Card Vault</a>`);
}

export function renderFeedbackInvalid(): string {
  return shell('Link expired', `
<h1>This link has expired</h1>
<p>This feedback link is invalid or has expired. Nothing about your account has changed.</p>
<a class="btn" href="${APP_URL}">Back to Marvelous Card Vault</a>`);
}
