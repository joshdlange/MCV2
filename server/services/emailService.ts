import { Resend } from 'resend';
import crypto from 'crypto';
import { db } from '../db';
import { emailLogs, users } from '../../shared/schema';
import { eq } from 'drizzle-orm';
import { passwordResetTemplate } from './emailTemplates';

const DEFAULT_FROM = 'Marvelous Card Vault <no-reply@marvelcardvault.com>';
// Must be the APP deployment: www.marvelcardvault.com is a separate marketing
// site with no /api routes, so unsubscribe links there 404.
const APP_BASE_URL = 'https://app.marvelcardvault.com';

// ============================================================
// One-click unsubscribe (stateless, HMAC-signed by email).
// Any email template that includes the literal {{UNSUBSCRIBE_URL}}
// placeholder is automatically treated as a marketing email:
// sendResendEmail injects a per-recipient unsubscribe link and the
// List-Unsubscribe headers so Gmail/Apple Mail show a native unsubscribe.
// ============================================================

export function unsubscribeToken(email: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    // Never fall back to a guessable secret — that would make unsubscribe
    // links (an unauthenticated state change) trivially forgeable.
    throw new Error('SESSION_SECRET is required to sign unsubscribe tokens');
  }
  return crypto
    .createHmac('sha256', secret)
    .update(email.trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

export function buildUnsubscribeUrl(email: string): string {
  const clean = email.trim().toLowerCase();
  return `${APP_BASE_URL}/api/unsubscribe?e=${encodeURIComponent(clean)}&t=${unsubscribeToken(clean)}`;
}

export function verifyUnsubscribeToken(email: string, token: string): boolean {
  if (!email || !token) return false;
  const expected = unsubscribeToken(email);
  if (token.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  } catch {
    return false;
  }
}

// ============================================================
// Resend client — primary provider for ALL app email.
// Lazily initialized so a missing RESEND_API_KEY never crashes
// unrelated app functionality at startup.
// ============================================================

let resendClient: Resend | null = null;

function getResendClient(): Resend {
  if (!process.env.RESEND_API_KEY) {
    throw new Error(
      'RESEND_API_KEY is not configured. Add it to Replit Secrets to enable email sending.'
    );
  }
  if (!resendClient) {
    resendClient = new Resend(process.env.RESEND_API_KEY);
  }
  return resendClient;
}

async function logEmailToDb(
  to: string,
  subject: string,
  template: string,
  jobName?: string,
  providerMessageId?: string
): Promise<void> {
  try {
    let userId: number | null = null;
    try {
      const user = await db.select({ id: users.id })
        .from(users)
        .where(eq(users.email, to))
        .limit(1);
      userId = user[0]?.id || null;
    } catch (error) {
      console.warn('Could not resolve user ID for email log');
    }

    await db.insert(emailLogs).values({
      userId,
      email: to,
      template,
      subject,
      jobName: jobName || null,
      providerMessageId: providerMessageId || null,
    });
  } catch (error) {
    console.warn('Could not write email_logs entry');
  }
}

export interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  template?: string;
  jobName?: string;
}

export interface ResendEmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
  template?: string;
  jobName?: string;
  /** Stable provider-level idempotency key for retryable transactional sends. */
  idempotencyKey?: string;
  /** Skip the automatic email_logs insert — for callers (lifecycle system)
   * that pre-claim their own log row and update it after the send. */
  skipLog?: boolean;
}

/**
 * Centralized email sending via Resend — primary provider for all app email.
 * Preserves the original sendEmail(to, subject, html, template, jobName) signature
 * so all existing callers (emailTriggers.ts etc.) work without changes.
 *
 * Logs every send to the email_logs table.
 * Throws a clear error if RESEND_API_KEY is missing — callers handle it.
 */
export async function sendEmail(
  to: string,
  subject: string,
  html: string,
  template: string = 'unknown',
  jobName?: string
): Promise<void> {
  await sendResendEmail({ to, subject, html, template, jobName });
}

/**
 * Low-level Resend send — accepts full options including text, from, replyTo.
 * Called by sendEmail (above) and directly by routes that need those extra fields.
 */
export async function sendResendEmail(options: ResendEmailOptions): Promise<string | undefined> {
  const {
    to,
    subject,
    html,
    text,
    from = DEFAULT_FROM,
    replyTo,
    template = 'unknown',
    jobName,
    idempotencyKey,
    skipLog = false,
  } = options;

  let client: Resend;
  try {
    client = getResendClient();
  } catch (error) {
    console.error(`[Resend] Email client unavailable | Template: ${template}`);
    throw new Error('Email service is unavailable');
  }

  try {
    // Marketing emails carry the {{UNSUBSCRIBE_URL}} placeholder — inject a
    // per-recipient signed link and List-Unsubscribe headers for one-click opt-out.
    let finalHtml = html;
    let finalText = text;
    let extraHeaders: Record<string, string> | undefined;
    if (html.includes('{{UNSUBSCRIBE_URL}}')) {
      const unsubUrl = buildUnsubscribeUrl(to);
      finalHtml = finalHtml.split('{{UNSUBSCRIBE_URL}}').join(unsubUrl);
      if (finalText) finalText = finalText.split('{{UNSUBSCRIBE_URL}}').join(unsubUrl);
      extraHeaders = {
        'List-Unsubscribe': `<${unsubUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      };
    }

    const { data, error } = await client.emails.send(
      {
        from,
        to,
        subject,
        html: finalHtml,
        ...(finalText ? { text: finalText } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(extraHeaders ? { headers: extraHeaders } : {}),
      },
      idempotencyKey ? { idempotencyKey } : undefined,
    );

    if (error) {
      throw new Error(`Resend API error: ${error.name || 'unknown'}`);
    }

    if (!skipLog) await logEmailToDb(to, subject, template, jobName, data?.id);
    console.log(`[Resend] Email sent | Template: ${template} | Job: ${jobName || 'immediate'} | Message ID: ${data?.id}`);
    return data?.id;
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    console.error(`[Resend] Error sending email | Template: ${template} | Type: ${errorName}`);
    throw new Error('Email delivery failed');
  }
}

/**
 * Send a branded password reset email via Resend.
 * The reset link is generated by Firebase Auth (token/expiry fully handled by Firebase).
 */
export async function sendPasswordResetEmail(params: {
  to: string;
  resetUrl: string;
  userName?: string;
}): Promise<void> {
  const { to, resetUrl } = params;
  const html = passwordResetTemplate({ email: to }, resetUrl);
  await sendResendEmail({
    to,
    subject: 'Reset Your Password',
    html,
    template: 'password-reset',
  });
}

// Read-only provider quota. A sending-only key may not have permission.
export async function readResendCapacity() {
  type Bucket = { used: number; limit: number | null };
  try {
    const options = { headers: {}, signal: AbortSignal.timeout(6000) };
    const { data, error } = await getResendClient().get<{ emails: { daily: Bucket; monthly: Bucket } }>('/usage', options);
    if(error){ console.warn('Resend capacity unavailable:', error.name);return null; }
    const { daily, monthly } = data!.emails;
    const remaining = ({ used, limit }: Bucket) => {
      if (!Number.isSafeInteger(used) || (limit !== null && !Number.isSafeInteger(limit))) throw Error('Invalid usage');
      return limit === null ? Number.MAX_SAFE_INTEGER : Math.max(0, limit - used);
    };
    return { daily, monthly, available: Math.min(remaining(daily), remaining(monthly)) };
  } catch { return null; }
}
