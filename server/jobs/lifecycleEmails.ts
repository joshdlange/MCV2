/**
 * Lifecycle Email System v1 — Marvel Card Vault
 * ---------------------------------------------
 * Journey-based lifecycle emails driven by user behavior, per
 * .agents/skills/mcv-lifecycle-marketing/SKILL.md.
 *
 * ACTIVE now:
 *   - lifecycle-welcome              (sent at onboarding completion, new signups only)
 *   - lifecycle-first-card-nudge     (hourly cron; 24h after signup, zero cards)
 *   - lifecycle-empty-vault          (v2; hourly cron; onboarded 7+ days, zero cards, post-v1-launch signups only)
 *   - lifecycle-collection-momentum  (v2; hourly cron; 1-9 cards, stalled 7+ days, stall began after v2 launch)
 *
 * DRAFT (templates + eligibility counts only, active:false — flip one at a
 * time AFTER admin preview/test, never all at once):
 *   - all remaining journey emails defined in LIFECYCLE_EMAILS below,
 *     including the v3 set (payment-failed, subscription-cancelled,
 *     near-limit-500, tightened pc-binder-prompt/upgrade, missing-image,
 *     share-binder). The two billing emails are event-wired to the Stripe
 *     webhook but stay silent until their active flag is flipped.
 *
 * Hard rules enforced here:
 *   - GLOBAL FREQUENCY CAP: no user receives more than ONE lifecycle/marketing
 *     email every LIFECYCLE_CAP_DAYS (14) days. Transactional email (password
 *     reset, billing, image approval/rejection, trades, badges) never routes
 *     through this module and is exempt. The welcome email is intentionally
 *     EXEMPT from the cap (it is the account-creation email; otherwise the
 *     24h nudge could never send) but IS logged and can never send twice.
 *   - NO RETROACTIVE SENDS: welcome + nudge only apply to users created on or
 *     after LIFECYCLE_LAUNCH_DATE. Existing users are never backfilled.
 *   - Idempotency: every send is logged to email_logs with a distinct
 *     job_name; every job dedupes off email_logs before sending.
 *   - marketingOptIn gates every lifecycle send except the welcome email.
 */

import { CronJob } from 'cron';
import { db, pool } from '../db';
import { users, userCollections, userWishlists, pcBinders, pcBinderShareLinks, emailLogs, cards } from '../../shared/schema';
import { and, eq, ne, sql } from 'drizzle-orm';
import { sendResendEmail } from '../services/emailService';
import { buildReactivationFacts, composeReactivationContent, type ReactivationFacts } from '../services/reactivationPersonalization';

// Users created before this date never receive the welcome/nudge sequence.
// Set to the date this system shipped — do not move it backwards.
export const LIFECYCLE_LAUNCH_DATE = new Date('2026-08-08T00:00:00Z');

// v2 journeys (empty-vault follow-up, collection momentum) launched this date.
// Prevents retroactive blasts: momentum only fires for stalls that BEGIN after
// this date (last card add >= v2 launch); empty-vault only targets post-v1-launch
// signups (who received welcome/nudge). Do not move backwards.
export const LIFECYCLE_V2_LAUNCH_DATE = new Date('2026-08-10T00:00:00Z');

export const LIFECYCLE_CAP_DAYS = 14;
const NUDGE_BATCH_LIMIT = 50; // per hourly run — well under Resend limits

// App deployment, NOT www (separate marketing site without app routes).
const APP_URL = 'https://app.marvelcardvault.com';

/** Replies to the personal reactivation note go to the founder. */
const FOUNDER_REPLY_TO = 'josh@marvelcardvault.com';
/** Gradual rollout: at most this many personal reactivation emails per 24h. */
export const REACTIVATION_DAILY_LIMIT = 20;
/** Phase switch. false = phase 1 (only collectors who never received the
 *  generic dormant-engaged email). Flip to true only after the owner reviews
 *  phase 1 results; phase 2 then adds earlier generic recipients who stayed
 *  inactive since that email and received it 30+ days ago. */
export const REACTIVATION_INCLUDE_PRIOR_GENERIC = false;

/** Preview-only example (admin preview/test sends have no real collector). */
const SAMPLE_REACTIVATION_FACTS: ReactivationFacts = {
  cardCount: 248, lastLogin: '2026-10-01T00:00:00.000Z',
  nearSet: { setName: 'Base', mainSetName: '1992 Marvel Masterpieces', owned: 97, total: 100, missingCount: 3,
    missing: [{ number: '12', name: 'Daredevil' }, { number: '58', name: 'Punisher' }, { number: '91', name: 'Venom' }],
    url: `${APP_URL}/browse` },
  catalogAdds: { count: 14, topSetName: 'Base', topMainSetName: '1994 Fleer Marvel Masterpieces' },
  topCard: null,
  newFeatures: ['Vault Covers you earn as you level up', 'shareable wishlists'],
};
const BRAND_RED = '#EF4444';
const DARK_BG = '#0F172A';
const CARD_BG = '#1E293B';
const TEXT_PRIMARY = '#F1F5F9';
const TEXT_SECONDARY = '#94A3B8';
const LOGO_URL = 'https://res.cloudinary.com/dgu7hjfvn/image/upload/v1765655501/marvel-card-vault/email-logo.png';

// ---------------------------------------------------------------------------
// Reusable MCV-branded hero images (v3). Emails render perfectly WITHOUT them:
// a null url means "no hero yet" and the template simply skips the image row.
// To activate a hero, upload the optimized image (600px wide, <150KB, PNG/JPG,
// original MCV art only — NO Marvel/Disney/Topps/Upper Deck characters, logos,
// or real card art) to Cloudinary under marvel-card-vault/email/<key> and put
// the delivery URL here. Never place critical info or promo codes only in
// images.
// ---------------------------------------------------------------------------

export type HeroImageKey =
  // Legacy shared heroes (still used by emails Joshua hasn't drawn custom art for yet)
  | 'email-hero-vault-starter'
  | 'email-hero-keep-building'
  | 'email-hero-upgrade'
  | 'email-hero-pc-binder'
  | 'email-hero-complete-the-vault'
  | 'email-hero-community'
  // Per-email custom heroes (Joshua's headline art, Aug 2026). Key = email key.
  | 'email-hero-welcome'
  | 'email-hero-first-card-nudge'
  | 'email-hero-empty-vault'
  | 'email-hero-collection-momentum'
  | 'email-hero-subscription-cancelled'
  | 'email-hero-near-limit-500'
  | 'email-hero-pc-binder-prompt'
  | 'email-hero-pc-binder-upgrade'
  | 'email-hero-wishlist-nudge'
  | 'email-hero-new-set-announcement'
  | 'email-hero-reactivation'
  | 'email-hero-dormant-empty-vault'
  | 'email-hero-winback-90'
  | 'email-hero-babycomeback'
  | 'email-hero-share-binder'
  | 'email-hero-dormant-missing-image'
  | 'email-hero-dormant-started'
  | 'email-hero-dormant-engaged'
  | 'email-hero-dormant-upgrade';

// Optimized 1200x600 JPGs (<150KB) live in client/public/email-assets/ and are
// served at /email-assets/<key>.jpg in both dev (vite publicDir) and prod
// (vite build copies public/ into dist/public).
// CRITICAL: hero assets are served by THE APP deployment (app.marvelcardvault.com).
// marvelcardvault.com is a SEPARATE marketing-site project that does NOT have
// these files — never use it for email assets.
export const EMAIL_ASSET_BASE_URL = 'https://app.marvelcardvault.com';
/** Current in-app brand mark (white hero on red tile), served from client/public/email-assets. */
const BRAND_MARK_URL = `${EMAIL_ASSET_BASE_URL}/email-assets/brand-mark.png`;
export const HERO_IMAGES: Record<HeroImageKey, { url: string | null; alt: string }> = {
  'email-hero-vault-starter':      { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-vault-starter.jpg`,      alt: 'A glowing collector vault with trading cards.' },
  'email-hero-keep-building':      { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-keep-building.jpg`,      alt: 'Stacks of trading cards and binder pages in a collector workspace.' },
  'email-hero-upgrade':            { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-upgrade.jpg`,            alt: 'Premium trading cards glowing with red and gold energy.' },
  'email-hero-pc-binder':          { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-pc-binder.jpg`,          alt: 'A custom binder filled with organized trading cards.' },
  'email-hero-complete-the-vault': { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-complete-the-vault.jpg`, alt: 'Trading cards glowing as part of a collector vault.' },
  'email-hero-community':          { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-community.jpg`,          alt: 'A connected collection of trading cards and collectors.' },
  // Custom per-email heroes — headline text is baked into the art, so alt text
  // repeats the headline for image-blocked clients and screen readers.
  'email-hero-welcome':                { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-welcome.jpg`,                alt: 'Welcome to the Vault!' },
  'email-hero-first-card-nudge':       { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-first-card-nudge.jpg`,       alt: 'Your vault is waiting.' },
  'email-hero-empty-vault':            { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-empty-vault.jpg`,            alt: 'Empty vault?!?' },
  'email-hero-collection-momentum':    { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-collection-momentum.jpg`,    alt: 'Whoa! Good start.' },
  'email-hero-subscription-cancelled': { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-subscription-cancelled.jpg`, alt: 'Super Hero or Side Kick?' },
  'email-hero-near-limit-500':         { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-near-limit-500.jpg`,         alt: 'Side Kicks can\'t carry much more...' },
  'email-hero-pc-binder-prompt':       { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-pc-binder-prompt.jpg`,       alt: 'Show off how you collect with PC Binders.' },
  'email-hero-pc-binder-upgrade':      { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-pc-binder-upgrade.jpg`,      alt: 'Behold! My binder!' },
  'email-hero-wishlist-nudge':         { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-wishlist-nudge.jpg`,         alt: 'I need that!' },
  'email-hero-new-set-announcement':   { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-new-set-announcement.jpg`,   alt: 'New sets added!' },
  'email-hero-reactivation':           { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-reactivation.jpg`,           alt: 'Your vault is waiting...' },
  'email-hero-dormant-empty-vault':    { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-dormant-empty-vault.jpg`,    alt: 'More than you might think.' },
  'email-hero-winback-90':             { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-winback-90.jpg`,             alt: 'So. Many. Upgrades!' },
  'email-hero-babycomeback':           { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-babycomeback.jpg`,           alt: 'Thanks for trying Marvel Card Vault — come back with 2 months of Super Hero for $5 off.' },
  'email-hero-share-binder':           { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-share-binder.jpg`,           alt: 'I wish I could only track certain characters...' },
  'email-hero-dormant-missing-image':  { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-dormant-missing-image.jpg`,  alt: 'Will you be the hero?' },
  'email-hero-dormant-started':        { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-dormant-started.jpg`,        alt: 'Hero? Are you there?' },
  'email-hero-dormant-engaged':        { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-dormant-engaged.jpg`,        alt: "Now's the time." },
  'email-hero-dormant-upgrade':        { url: `${EMAIL_ASSET_BASE_URL}/email-assets/email-hero-dormant-upgrade.jpg`,        alt: 'MCV is waaay more than just a tracker.' },
};

// ---------------------------------------------------------------------------
// Hero image preflight — verifies each hero URL actually serves an image.
// Used by the admin Lifecycle panel so broken images are surfaced BEFORE any
// send instead of silently shipping broken emails. Cached for 60s.
// ---------------------------------------------------------------------------
export type HeroReachability = 'reachable' | 'unreachable' | 'not_configured';
let heroPreflightCache: { at: number; result: Record<string, { url: string | null; status: HeroReachability }> } | null = null;

export async function checkHeroImages(): Promise<Record<string, { url: string | null; status: HeroReachability }>> {
  if (heroPreflightCache && Date.now() - heroPreflightCache.at < 60_000) return heroPreflightCache.result;
  const result: Record<string, { url: string | null; status: HeroReachability }> = {};
  await Promise.all((Object.keys(HERO_IMAGES) as HeroImageKey[]).map(async (key) => {
    const url = HERO_IMAGES[key].url;
    if (!url) { result[key] = { url, status: 'not_configured' }; return; }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      let res = await fetch(url, { method: 'HEAD', signal: ctrl.signal, redirect: 'follow' });
      if (res.status === 405 || res.status === 501) {
        // Some servers reject HEAD; fall back to a GET we discard.
        res = await fetch(url, { method: 'GET', signal: ctrl.signal, redirect: 'follow' });
      }
      clearTimeout(timer);
      const isImage = (res.headers.get('content-type') || '').startsWith('image/');
      result[key] = { url, status: res.ok && isImage ? 'reachable' : 'unreachable' };
    } catch {
      result[key] = { url, status: 'unreachable' };
    }
  }));
  heroPreflightCache = { at: Date.now(), result };
  return result;
}

// ---------------------------------------------------------------------------
// Shared lifecycle template (dark theme + unsubscribe + non-affiliation footer)
// ---------------------------------------------------------------------------

export function lifecycleTemplate(opts: {
  preheader: string;
  heading: string;
  paragraphs: string[];
  ctaLabel: string;
  ctaUrl: string;
  /** Optional promo/coupon code rendered in a highlighted box above the CTA. */
  codeBlock?: { code: string; note: string };
  /** Optional small-print line rendered directly under the CTA button. */
  footnote?: string;
  /** Optional reusable hero image category. Skipped if no asset uploaded yet. */
  heroKey?: HeroImageKey;
  /** Optional small all-caps label rendered above the headline. */
  eyebrow?: string;
  /** Optional personalized stat/value rows rendered between body copy and CTA.
   *  Only pass values that eligibility rules GUARANTEE are truthful. */
  stats?: { label: string; value: string }[];
  /** 'current' = Marvelous Card Vault branding: compact header with the in-app
   *  brand mark + wordmark, no hero, renamed footer. Older templates keep the
   *  legacy header until they are reviewed one by one. */
  brand?: 'legacy' | 'current';
}): { html: string; text: string } {
  const current = opts.brand === 'current';
  const hero = !current && opts.heroKey ? HERO_IMAGES[opts.heroKey] : null;
  const brandName = current ? 'Marvelous Card Vault' : 'Marvel Card Vault';
  const heroHtml = hero?.url
    ? `<tr><td style="padding:0;"><img src="${hero.url}" alt="${hero.alt}" width="600" style="width:100%;max-width:600px;height:auto;display:block;"></td></tr>`
    : '';
  const eyebrowHtml = opts.eyebrow
    ? `<p style="margin:0 0 10px;font-size:12px;font-weight:700;letter-spacing:2px;color:#ED1D24;text-transform:uppercase;">${opts.eyebrow}</p>`
    : '';
  const statsHtml = opts.stats?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;background-color:#16181d;border:1px solid #2a2d34;border-radius:8px;">
        ${opts.stats.map(s2 => `<tr>
          <td style="padding:12px 16px;font-size:13px;color:#9aa0a8;border-bottom:1px solid #2a2d34;">${s2.label}</td>
          <td style="padding:12px 16px;font-size:13px;font-weight:700;color:#ffffff;text-align:right;border-bottom:1px solid #2a2d34;">${s2.value}</td>
        </tr>`).join('')}
      </table>`
    : '';
  const paragraphsHtml = opts.paragraphs
    .map(p => `<p style="margin: 0 0 20px; font-size: 16px; line-height: 1.6; color: ${TEXT_SECONDARY};">${p}</p>`)
    .join('\n');
  const codeBlockHtml = opts.codeBlock ? `
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%"><tr><td style="padding:4px 0 8px;">
            <div style="border:2px dashed ${BRAND_RED};border-radius:10px;background-color:${DARK_BG};padding:20px;text-align:center;">
              <p style="margin:0 0 6px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:${TEXT_SECONDARY};">Your code</p>
              <p style="margin:0;font-size:26px;font-weight:800;letter-spacing:4px;color:${TEXT_PRIMARY};font-family:'Courier New',Courier,monospace;">${opts.codeBlock.code}</p>
              <p style="margin:10px 0 0;font-size:13px;line-height:1.5;color:${TEXT_SECONDARY};">${opts.codeBlock.note}</p>
            </div>
          </td></tr></table>` : '';
  const footnoteHtml = opts.footnote
    ? `<p style="margin:0;font-size:12px;line-height:1.5;color:${TEXT_SECONDARY};text-align:center;">${opts.footnote}</p>`
    : '';
  const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${opts.heading}</title></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;background-color:${DARK_BG};color:${TEXT_PRIMARY};">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${opts.preheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background-color:${DARK_BG};">
    <tr><td style="padding:40px 20px;">
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="max-width:600px;margin:0 auto;background-color:${CARD_BG};border-radius:12px;overflow:hidden;">
        ${current ? `<tr><td style="padding:16px 24px;background-color:#0B1120;border-bottom:2px solid ${BRAND_RED};">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center"><tr>
            <td style="vertical-align:middle;padding-right:10px;"><img src="${BRAND_MARK_URL}" alt="" width="32" height="32" style="width:32px;height:32px;display:block;border:0;"></td>
            <td style="vertical-align:middle;font-family:Impact,'Arial Narrow Bold','Arial Narrow',Arial,sans-serif;font-size:22px;line-height:1;letter-spacing:1.5px;color:#ffffff;white-space:nowrap;">MARVELOUS CARD VAULT</td>
          </tr></table>
        </td></tr>` : `<tr><td style="padding:14px 24px;text-align:center;background-color:#0B1120;border-bottom:2px solid ${BRAND_RED};">
          <img src="${LOGO_URL}" alt="Marvel Card Vault" width="96" style="width:96px;height:auto;display:inline-block;vertical-align:middle;">
        </td></tr>`}
        ${heroHtml}
        <tr><td style="padding:28px 40px 40px;">
          ${eyebrowHtml}<h1 style="margin:0 0 20px;font-size:28px;font-weight:700;color:${TEXT_PRIMARY};line-height:1.2;">${opts.heading}</h1>
          ${paragraphsHtml}${statsHtml}${codeBlockHtml}
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%"><tr><td style="text-align:center;padding:20px 0 10px;">
            <a href="${opts.ctaUrl}" style="display:inline-block;padding:16px 32px;background-color:${BRAND_RED};color:white;text-decoration:none;border-radius:8px;font-weight:600;font-size:16px;">${opts.ctaLabel}</a>
          </td></tr></table>
          ${footnoteHtml}
        </td></tr>
        <tr><td style="padding:30px 40px;background-color:${DARK_BG};border-top:1px solid #334155;text-align:center;">
          <p style="margin:0 0 10px;font-size:14px;color:${TEXT_SECONDARY};"><strong style="color:${BRAND_RED};">${brandName}</strong></p>
          <p style="margin:0 0 10px;font-size:12px;color:${TEXT_SECONDARY};">${brandName} is not affiliated with Marvel, Disney, Upper Deck, Topps, or any card manufacturer.</p>
          <p style="margin:0;font-size:12px;color:${TEXT_SECONDARY};">
            <a href="${APP_URL}" style="color:${BRAND_RED};text-decoration:none;">${current ? 'Open the App' : 'Visit Website'}</a> |
            <a href="${APP_URL}/profile" style="color:${BRAND_RED};text-decoration:none;">Email Preferences</a> |
            <a href="{{UNSUBSCRIBE_URL}}" style="color:${BRAND_RED};text-decoration:underline;">Unsubscribe</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

  const text = [
    ...(opts.eyebrow ? [opts.eyebrow, ''] : []),
    opts.heading,
    '',
    ...opts.paragraphs.map(p => p.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")).flatMap(p => [p, '']),
    ...(opts.stats?.length ? [...opts.stats.map(s2 => `${s2.label}: ${s2.value}`), ''] : []),
    ...(opts.codeBlock ? ['', `Your code: ${opts.codeBlock.code}`, opts.codeBlock.note] : []),
    '',
    `${opts.ctaLabel}: ${opts.ctaUrl}`,
    ...(opts.footnote ? [opts.footnote] : []),
    '',
    `${brandName} is not affiliated with Marvel, Disney, Upper Deck, Topps, or any card manufacturer.`,
    'Unsubscribe: {{UNSUBSCRIBE_URL}}',
  ].join('\n');

  return { html, text };
}

// ---------------------------------------------------------------------------
// Registry — every lifecycle email, active or draft
// ---------------------------------------------------------------------------

export interface LifecycleEmailDef {
  key: string;
  jobName: string;            // email_logs.job_name — dedupe + cap key. MUST start with 'lifecycle-'
  stage: string;              // lifecycle stage from the skill
  active: boolean;            // false = draft: previewable + countable, never auto-sent
  exemptFromCap?: boolean;    // welcome + transactional/account-status emails
  /** Transactional/billing-critical: exempt from the 14-day marketing cap,
   *  event-triggered only, never batch-run. */
  transactional?: boolean;
  /** Reusable hero image category this email renders (if asset uploaded). */
  heroKey?: HeroImageKey;
  subject: string;
  preheader: string;
  ctaLabel: string;
  ctaUrl: string;
  /** ctx carries per-recipient values (e.g. a signed feedback link). Preview
   *  and test sends call render without ctx, so templates must fall back. */
  render: (u: { displayName?: string | null; ctx?: Record<string, string> }) => { html: string; text: string };
  /** Per-recipient personalization for batch journeys. Returning null skips
   *  the recipient (nothing truthful to say). ctx.subject overrides subject. */
  buildContext?: (user: { id: number }) => Promise<Record<string, string> | null>;
  /** Optional sender display name (address stays the verified default). */
  fromName?: string;
  /** Optional Reply-To address, e.g. the founder's inbox. */
  replyTo?: string;
  /** Optional per-journey throttle: max sends per rolling 24h. */
  dailyLimit?: number;
  /** Estimated currently-eligible users (opted-in, before the 14-day cap). */
  eligibleCount: () => Promise<number>;
  eligibilityNote: string;
}

const optedIn = () => and(eq(users.marketingOptIn, true), ne(users.email, ''));

async function countUsers(where: ReturnType<typeof sql> | any): Promise<number> {
  const row = await db.select({ count: sql<number>`count(*)` }).from(users).where(where);
  return Number(row[0]?.count || 0);
}

const ZERO_CARDS = sql`NOT EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = ${users.id})`;
const HAS_CARDS = sql`EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = ${users.id})`;

export const LIFECYCLE_EMAILS: LifecycleEmailDef[] = [
  {
    key: 'welcome',
    heroKey: 'email-hero-welcome',
    jobName: 'lifecycle-welcome',
    stage: 'Activation',
    active: true,
    exemptFromCap: true,
    subject: 'Welcome to Marvel Card Vault',
    preheader: 'Your vault is ready. Start building your collection and earning XP.',
    ctaLabel: 'Add Your First Card',
    ctaUrl: `${APP_URL}/browse`,
    render: () => lifecycleTemplate({
      eyebrow: 'WELCOME TO THE VAULT',
      // No card-count stat here: welcome fires on onboarding completion and
      // eligibility does not guarantee zero cards at send time.
      stats: [{ label: 'Next step', value: 'Add your first card' }, { label: 'Earn XP', value: 'Every card you add builds Collector Power' }],
      heroKey: 'email-hero-welcome',
      preheader: 'Your vault is ready. Start building your collection and earning XP.',
      heading: 'Welcome to Marvel Card Vault',
      paragraphs: [
        'Hey collector,',
        'Welcome to Marvel Card Vault. Your vault is ready, and the best place to start is simple: add your first card.',
        'Once your collection starts taking shape, you can track your cards, build custom PC Binders, earn Collector XP, and share your favorite binders with other collectors.',
        'Start with one card today and build from there.',
      ],
      ctaLabel: 'Add Your First Card',
      ctaUrl: `${APP_URL}/browse`,
    }),
    eligibleCount: async () => 0, // event-triggered at signup, never batch-sent
    eligibilityNote: 'Event-triggered at onboarding completion for users created after launch date. Never batch-sent.',
  },
  {
    key: 'first-card-nudge',
    heroKey: 'email-hero-first-card-nudge',
    jobName: 'lifecycle-first-card-nudge',
    stage: 'Activation',
    active: true,
    subject: 'Your vault is waiting',
    preheader: 'Add your first card and start earning Collector XP.',
    ctaLabel: 'Add Your First Card',
    ctaUrl: `${APP_URL}/browse`,
    render: () => lifecycleTemplate({
      eyebrow: 'START YOUR VAULT',
      stats: [{ label: 'Cards in your vault', value: '0' }, { label: 'Next step', value: 'Add your first card' }],
      heroKey: 'email-hero-first-card-nudge',
      preheader: 'Add your first card and start earning Collector XP.',
      heading: 'Your vault is waiting',
      paragraphs: [
        'Hey collector,',
        'Your Marvel Card Vault is set up, but it looks like your collection is still empty.',
        'Add your first card to start building your vault, unlock progress, and begin earning Collector XP.',
        'It only takes a minute to get started.',
      ],
      ctaLabel: 'Add Your First Card',
      ctaUrl: `${APP_URL}/browse`,
    }),
    eligibleCount: async () => countUsers(and(
      optedIn(),
      sql`${users.createdAt} >= ${LIFECYCLE_LAUNCH_DATE}`,
      sql`${users.createdAt} <= now() - interval '24 hours'`,
      ZERO_CARDS,
      notAlreadySent('lifecycle-first-card-nudge'),
    )),
    eligibilityNote: 'Signed up 24h+ ago (after launch date only), zero cards, opted in, not already nudged.',
  },

  // ---------------------- v2 ACTIVE journeys -------------------------------
  {
    key: 'empty-vault',
    heroKey: 'email-hero-empty-vault',
    jobName: 'lifecycle-empty-vault',
    stage: 'Activation',
    active: true,
    subject: "Still empty? Let's fix that",
    preheader: 'Add one card and bring your vault to life.',
    ctaLabel: 'Add Your First Card',
    ctaUrl: `${APP_URL}/browse`,
    render: () => lifecycleTemplate({
      eyebrow: 'YOUR VAULT IS WAITING',
      stats: [{ label: 'Cards in your vault', value: '0' }, { label: 'Next step', value: 'Add your first card' }],
      heroKey: 'email-hero-empty-vault',
      preheader: 'Add one card and bring your vault to life.',
      heading: "Still empty? Let's fix that",
      paragraphs: [
        'Hey collector,',
        'Your vault is still waiting on its first card. One card is all it takes to bring it to life.',
        'Add the card closest to you right now and your collection is officially started.',
      ],
      ctaLabel: 'Add Your First Card',
      ctaUrl: `${APP_URL}/browse`,
    }),
    eligibleCount: async () => countUsers(EMPTY_VAULT_WHERE()),
    eligibilityNote: 'Onboarded, zero cards, account 7+ days old, created after v1 launch (received welcome/nudge era — never retroactive), opted in, not already sent, under 14-day cap.',
  },
  {
    key: 'collection-momentum',
    heroKey: 'email-hero-collection-momentum',
    jobName: 'lifecycle-collection-momentum',
    stage: 'Engagement',
    active: true,
    subject: 'Your collection is off to a good start',
    preheader: 'Add a few more cards and keep your vault moving.',
    ctaLabel: 'Add More Cards',
    ctaUrl: `${APP_URL}/browse`,
    render: () => lifecycleTemplate({
      eyebrow: 'KEEP BUILDING',
      heroKey: 'email-hero-collection-momentum',
      preheader: 'Add a few more cards and keep your vault moving.',
      heading: 'Your collection is off to a good start',
      paragraphs: [
        'Hey collector,',
        'Your vault has its first cards in it, and that is the hardest part done.',
        'Keep the momentum going: add a few more cards and watch your collection value, XP, and progress grow.',
      ],
      ctaLabel: 'Add More Cards',
      ctaUrl: `${APP_URL}/browse`,
    }),
    eligibleCount: async () => countUsers(COLLECTION_MOMENTUM_WHERE()),
    eligibilityNote: '1-9 cards, no card added in 7+ days, most recent add AFTER v2 launch (stall began post-launch — never retroactive), opted in, not already sent, under 14-day cap.',
  },

  // ---------------------- v3 REVENUE / UPGRADE (all DRAFT) -----------------
  {
    key: 'payment-failed',
    jobName: 'lifecycle-payment-failed', // registry/preview identity; real sends log under billing-payment-failed (per-invoice dedupe)
    stage: 'Upgrade',
    active: false,
    exemptFromCap: true,
    transactional: true,
    subject: 'Action needed: keep your Super Hero access',
    preheader: 'There was an issue with your payment. Update billing to keep your vault upgraded.',
    ctaLabel: 'Update Billing',
    ctaUrl: `${APP_URL}/profile`,
    render: () => lifecycleTemplate({
      eyebrow: 'ACCOUNT NOTICE',
      preheader: 'There was an issue with your payment. Update billing to keep your vault upgraded.',
      heading: 'Action needed: keep your Super Hero access',
      paragraphs: [
        'Hey collector,',
        'There was an issue processing your latest Super Hero payment.',
        'No stress: updating your billing info takes about a minute and keeps your unlimited cards, PC Binders, Market Trends, and Scan to Add active without interruption.',
      ],
      ctaLabel: 'Update Billing',
      ctaUrl: `${APP_URL}/profile`,
      footnote: 'Manage billing any time from your account settings.',
    }),
    eligibleCount: async () => 0, // event-triggered by Stripe invoice.payment_failed — never batch-sent
    eligibilityNote: 'TRANSACTIONAL, event-triggered by Stripe invoice.payment_failed (subscription invoices only). Deduped per invoice, exempt from the 14-day cap, ignores marketing opt-out (billing critical). Sends only when active flag is on AND in production.',
  },
  {
    key: 'subscription-cancelled',
    jobName: 'lifecycle-subscription-cancelled',
    stage: 'Upgrade',
    active: false,
    exemptFromCap: true, // account-status email tied to a billing event
    heroKey: 'email-hero-subscription-cancelled',
    subject: 'Your Super Hero access has ended',
    preheader: 'You can come back anytime and keep building without limits.',
    ctaLabel: 'Restart Super Hero',
    ctaUrl: `${APP_URL}/subscribe`,
    render: () => lifecycleTemplate({
      eyebrow: 'ACCOUNT UPDATE',
      preheader: 'You can come back anytime and keep building without limits.',
      heading: 'Your Super Hero access has ended',
      paragraphs: [
        'Hey collector,',
        'Your Super Hero subscription has ended. Your vault and every card in it are safe and exactly where you left them.',
        'When you are ready to keep building without limits, Super Hero is one tap away: unlimited cards, PC Binders, Market Trends, Scan to Add, and the full collector toolkit.',
      ],
      heroKey: 'email-hero-subscription-cancelled',
      ctaLabel: 'Restart Super Hero',
      ctaUrl: `${APP_URL}/subscribe`,
    }),
    eligibleCount: async () => countUsers(and(
      optedIn(),
      NOT_SUPER_HERO,
      eq(users.subscriptionStatus, 'cancelled'),
      notAlreadySent('lifecycle-subscription-cancelled'),
    )),
    eligibilityNote: 'Event-triggered by Stripe customer.subscription.deleted (cancellations AFTER activation only — never retroactive to the existing cancelled backlog). Respects marketing opt-in, once per user. Count shown = historical cancelled users for reference; they are NOT auto-emailed.',
  },
  {
    key: 'cancellation-feedback',
    jobName: 'lifecycle-cancellation-feedback',
    stage: 'Retention',
    active: false,
    // Sent once, right after a cancellation, so it should not wait behind (or
    // block) other lifecycle emails. Still respects marketing opt-in.
    exemptFromCap: true,
    subject: 'Can we ask why you canceled?',
    preheader: 'One optional question. Your cancellation is already done.',
    ctaLabel: 'Share Feedback',
    ctaUrl: `${APP_URL}/api/cancellation-feedback`,
    render: ({ ctx }) => lifecycleTemplate({
      brand: 'current',
      eyebrow: 'ONE QUICK QUESTION',
      preheader: 'One optional question. Your cancellation is already done.',
      heading: 'Can we ask why you canceled?',
      paragraphs: [
        'Hey collector,',
        'Your Super Hero cancellation is all set. There is nothing else you need to do, and your vault and every card in it stay right where they are.',
        'We would really like to know what led to your decision. It is one quick question, with room for a note if you want to say more.',
        'Answering is completely optional.',
      ],
      ctaLabel: 'Share Feedback',
      ctaUrl: ctx?.feedbackUrl || `${APP_URL}/api/cancellation-feedback`,
      footnote: 'Your answer goes only to the Marvelous Card Vault team. It does not change your account.',
    }),
    eligibleCount: async () => 0, // event-triggered by cancellations, never batch-sent
    eligibilityNote: 'Event-triggered when a Stripe or Apple subscription is canceled (renewal turned off or subscription ended by cancellation; NOT payment failures). Only cancellations within 7 days that happen AFTER this email is switched on. Once per collector ever across all providers. Respects marketing opt-in and unsubscribe. Exempt from the 14-day cap. Production only.',
  },
  {
    key: 'near-limit-500',
    jobName: 'lifecycle-near-limit-500',
    stage: 'Upgrade',
    active: false,
    heroKey: 'email-hero-near-limit-500',
    subject: "You're building fast",
    preheader: "You're getting close to the Side Kick card limit. Super Hero gives you unlimited space.",
    ctaLabel: 'Upgrade to Super Hero',
    ctaUrl: `${APP_URL}/subscribe`,
    render: () => lifecycleTemplate({
      eyebrow: "YOU'RE BUILDING FAST",
      stats: [{ label: 'Your vault', value: '400+ of 500 card limit' }, { label: 'Super Hero', value: 'Unlimited cards' }],
      preheader: "You're getting close to the Side Kick card limit. Super Hero gives you unlimited space.",
      heading: "You're building fast",
      paragraphs: [
        'Hey collector,',
        'Your vault is growing fast: you are closing in on the Side Kick 500-card limit.',
        'Super Hero removes the ceiling entirely: unlimited cards, plus PC Binders, Market Trends, Scan to Add, and more room to keep building the collection your way.',
      ],
      heroKey: 'email-hero-near-limit-500',
      ctaLabel: 'Upgrade to Super Hero',
      ctaUrl: `${APP_URL}/subscribe`,
    }),
    eligibleCount: async () => countUsers(NEAR_LIMIT_500_WHERE()),
    eligibilityNote: 'Side Kick (not Super Hero), 400+ cards (80% of the 500 limit), opted in, not already sent, under 14-day cap. High-intent upgrade audience — the existing 400+ backlog IS the target once activated (once per user, 50/batch).',
  },

  // ------------------------- DRAFTS (disabled) -----------------------------
  {
    key: 'pc-binder-prompt',
    heroKey: 'email-hero-pc-binder-prompt',
    jobName: 'lifecycle-pc-binder-prompt',
    stage: 'Engagement',
    active: false,
    subject: 'Build a binder around your favorites',
    preheader: 'Create a custom PC Binder for a character, artist, set, or chase list.',
    ctaLabel: 'Create a PC Binder',
    ctaUrl: `${APP_URL}/pc-binders`,
    render: () => lifecycleTemplate({
      eyebrow: 'PERSONAL COLLECTION',
      stats: [{ label: 'PC Binders created', value: '0' }, { label: 'Next step', value: 'Build your first binder' }],
      heroKey: 'email-hero-pc-binder-prompt',
      preheader: 'Create a custom PC Binder for a character, artist, set, or chase list.',
      heading: 'Build a binder around your favorites',
      paragraphs: [
        'Hey collector,',
        'You have cards in your vault, which means you have favorites. PC Binders let you build custom binders around a character, an artist, a set, or a chase list.',
        'Your Super Hero plan includes them. Create your first one today.',
      ],
      ctaLabel: 'Create a PC Binder',
      ctaUrl: `${APP_URL}/pc-binders`,
    }),
    eligibleCount: async () => countUsers(PC_BINDER_PROMPT_WHERE()),
    eligibilityNote: 'Super Hero plan, 10+ cards, has never created a PC Binder, opted in, not already sent, under 14-day cap.',
  },
  {
    key: 'pc-binder-upgrade',
    heroKey: 'email-hero-pc-binder-upgrade',
    jobName: 'lifecycle-pc-binder-upgrade',
    stage: 'Upgrade',
    active: false,
    subject: 'PC Binders are waiting',
    preheader: 'Upgrade to Super Hero to build custom binders around the cards you care about most.',
    ctaLabel: 'Unlock PC Binders',
    ctaUrl: `${APP_URL}/subscribe`,
    render: () => lifecycleTemplate({
      eyebrow: 'UNLOCK PC BINDERS',
      heroKey: 'email-hero-pc-binder-upgrade',
      preheader: 'Upgrade to Super Hero to build custom binders around the cards you care about most.',
      heading: 'PC Binders are waiting',
      paragraphs: [
        'Hey collector,',
        'PC Binders let you build custom binders around the cards you care about most: a character, an artist, a chase list.',
        'They are a Super Hero feature. Upgrade and start building yours today.',
      ],
      ctaLabel: 'Unlock PC Binders',
      ctaUrl: `${APP_URL}/subscribe`,
    }),
    // v3: real intent signal — the PC Binders page fires an
    // upgrade_modal_shown analytics event with trigger='pc_binders' when a
    // free/Side Kick user hits the gate.
    eligibleCount: async () => countUsers(PC_BINDER_UPGRADE_WHERE()),
    eligibilityNote: 'Free/Side Kick who HIT THE PC BINDER GATE (upgrade_modal_shown with trigger=pc_binders), opted in, not already sent, under 14-day cap.',
  },
  {
    key: 'missing-image',
    heroKey: 'email-hero-dormant-missing-image',
    jobName: 'lifecycle-missing-image',
    stage: 'Contribution',
    active: false,
    subject: 'Help complete the vault',
    preheader: 'Some of your cards are missing images. Upload one and earn XP after approval.',
    ctaLabel: 'Upload an Image',
    ctaUrl: `${APP_URL}/my-collection`,
    render: () => lifecycleTemplate({
      eyebrow: 'HELP COMPLETE THE VAULT',
      stats: [{ label: 'Reward', value: 'XP after your image is approved' }],
      heroKey: 'email-hero-dormant-missing-image',
      preheader: 'Some of your cards are missing images. Upload one and earn XP after approval.',
      heading: 'Help complete the vault',
      paragraphs: [
        'Hey collector,',
        'Some of the cards in your collection are missing images in the vault.',
        'If you have the card in hand, snap a photo and upload it. Every approved image earns you Collector XP and helps every collector who owns that card.',
      ],
      ctaLabel: 'Upload an Image',
      ctaUrl: `${APP_URL}/my-collection`,
    }),
    eligibleCount: async () => countUsers(MISSING_IMAGE_WHERE()),
    eligibilityNote: 'Owns a card missing its vault image, no image submitted in the last 30 days, opted in, not already sent, under 14-day cap.',
  },
  {
    key: 'share-binder',
    heroKey: 'email-hero-share-binder',
    jobName: 'lifecycle-share-binder',
    stage: 'Referral/sharing',
    active: false,
    subject: 'Show off your vault',
    preheader: 'Share a binder with other collectors and earn XP.',
    ctaLabel: 'Share Your Binder',
    ctaUrl: `${APP_URL}/pc-binders`,
    render: () => lifecycleTemplate({
      eyebrow: 'SHOW OFF YOUR VAULT',
      stats: [{ label: 'Binder ready to share', value: 'Yes' }, { label: 'Next step', value: 'Create a share link' }],
      heroKey: 'email-hero-share-binder',
      preheader: 'Share a binder with other collectors and earn XP.',
      heading: 'Show off your vault',
      paragraphs: [
        'Hey collector,',
        'You have put real work into your binders. Other collectors would love to see them.',
        'Share a binder link and earn XP when you do.',
      ],
      ctaLabel: 'Share Your Binder',
      ctaUrl: `${APP_URL}/pc-binders`,
    }),
    eligibleCount: async () => countUsers(SHARE_BINDER_WHERE()),
    eligibilityNote: 'Has a PC Binder, has never shared one, opted in, not already sent, under 14-day cap.',
  },
  {
    key: 'wishlist-nudge',
    heroKey: 'email-hero-wishlist-nudge',
    jobName: 'lifecycle-wishlist-nudge',
    stage: 'Engagement',
    active: false,
    subject: 'What are you chasing next?',
    preheader: 'Add cards to your wishlist so your next target is easy to track.',
    ctaLabel: 'Build Your Chase List',
    ctaUrl: `${APP_URL}/wishlist`,
    render: () => lifecycleTemplate({
      eyebrow: 'KEEP BUILDING',
      heroKey: 'email-hero-wishlist-nudge',
      preheader: 'Add cards to your wishlist so your next target is easy to track.',
      heading: 'What are you chasing next?',
      paragraphs: [
        'Hey collector,',
        'Every collector has a chase. Add the cards you are hunting to your wishlist so your next target is always one tap away.',
      ],
      ctaLabel: 'Build Your Chase List',
      ctaUrl: `${APP_URL}/wishlist`,
    }),
    eligibleCount: async () => countUsers(and(
      optedIn(),
      HAS_CARDS,
      sql`NOT EXISTS (SELECT 1 FROM user_wishlists uw WHERE uw.user_id = ${users.id})`,
      notAlreadySent('lifecycle-wishlist-nudge'),
    )),
    eligibilityNote: 'Has cards, empty wishlist.',
  },
  {
    key: 'reactivation',
    heroKey: 'email-hero-reactivation',
    jobName: 'lifecycle-reactivation',
    stage: 'Retention',
    active: false,
    subject: 'Your vault has been waiting',
    preheader: 'New cards, images, and progress are ready when you are.',
    ctaLabel: 'Return to Your Vault',
    ctaUrl: APP_URL,
    render: () => lifecycleTemplate({
      eyebrow: 'COME BACK TO THE VAULT',
      heroKey: 'email-hero-reactivation',
      preheader: 'New cards, images, and progress are ready when you are.',
      heading: 'Your vault has been waiting',
      paragraphs: [
        'Hey collector,',
        'It has been a while since your last visit, and the vault has kept growing: new sets, new images, and new collectors.',
        'Your collection is right where you left it. Come see what is new.',
      ],
      ctaLabel: 'Return to Your Vault',
      ctaUrl: APP_URL,
    }),
    eligibleCount: async () => countUsers(and(
      optedIn(),
      HAS_CARDS,
      sql`${users.lastLogin} IS NOT NULL AND ${users.lastLogin} <= now() - interval '30 days'`,
      notAlreadySent('lifecycle-reactivation'),
    )),
    eligibilityNote: 'Inactive 30+ days with prior collection activity.',
  },
  {
    key: 'new-set-announcement',
    heroKey: 'email-hero-new-set-announcement',
    jobName: 'lifecycle-new-set-announcement',
    stage: 'Retention',
    active: false,
    subject: 'New cards added: [Set Name]',
    preheader: 'Browse the newest cards added to Marvel Card Vault.',
    ctaLabel: 'View New Set',
    ctaUrl: `${APP_URL}/browse`,
    render: () => lifecycleTemplate({
      eyebrow: 'NEW IN THE VAULT',
      heroKey: 'email-hero-new-set-announcement',
      preheader: 'Browse the newest cards added to Marvel Card Vault.',
      heading: 'New cards added: [Set Name]',
      paragraphs: [
        'Hey collector,',
        '[Set Name] just landed in the vault: [card count] cards ready to browse, track, and chase.',
        'This goes to collectors of related sets and brands, not the whole user base.',
      ],
      ctaLabel: 'View New Set',
      ctaUrl: `${APP_URL}/browse`,
    }),
    eligibleCount: async () => 0, // requires a specific set to target — computed per-campaign
    eligibilityNote: 'Per-set campaign: users who collect/viewed the related set/year/brand. Audience computed when a real set is chosen.',
  },
  {
    key: 'image-approved-xp',
    heroKey: 'email-hero-complete-the-vault',
    jobName: 'lifecycle-image-approved-xp',
    stage: 'Contribution',
    active: false,
    subject: 'Your image was approved',
    preheader: 'Thanks for helping complete the vault. XP has been added to your account.',
    ctaLabel: 'View Your Contribution',
    ctaUrl: `${APP_URL}/my-collection`,
    render: () => lifecycleTemplate({
      heroKey: 'email-hero-complete-the-vault',
      preheader: 'Thanks for helping complete the vault. XP has been added to your account.',
      heading: 'Your image was approved',
      paragraphs: [
        'Hey collector,',
        'Your card image was approved and is now live in the vault. Collector XP has been added to your account.',
        'Thanks for helping complete the vault for every collector who owns that card.',
      ],
      ctaLabel: 'View Your Contribution',
      ctaUrl: `${APP_URL}/my-collection`,
    }),
    // NOTE: PERMANENTLY INACTIVE per Joshua (Aug 2026): image approvals are
    // notified IN-APP only (see /api/admin/pending-images approve routes).
    // Do NOT flip this active and do not wire cardImageApprovedTemplate either.
    eligibleCount: async () => 0, // event-triggered on approval
    eligibilityNote: 'Event-triggered on image approval. A transactional approval email already exists — replace it, do not double-send.',
  },

  // ------------- LONG-TAIL DORMANT / WIN-BACK (all DRAFT, admin-run only) ---
  // These target the EXISTING dormant backlog by design, so they are never
  // cron-run. Sending requires: def flipped active + admin endpoint with typed
  // confirmation + 150/day dormant cap + 50/batch + 14-day cap + once-per-user.
  {
    key: 'dormant-empty-vault',
    heroKey: 'email-hero-dormant-empty-vault',
    jobName: 'lifecycle-dormant-empty-vault',
    stage: 'Retention',
    active: false,
    subject: 'Still collecting? Your vault is ready',
    preheader: 'Add one card and bring your Marvel Card Vault to life.',
    ctaLabel: 'Add Your First Card',
    ctaUrl: `${APP_URL}/browse`,
    render: () => lifecycleTemplate({
      eyebrow: 'COME BACK TO THE VAULT',
      stats: [{ label: 'Cards in your vault', value: '0' }, { label: 'Next step', value: 'Add your first card' }],
      heroKey: 'email-hero-dormant-empty-vault',
      preheader: 'Add one card and bring your Marvel Card Vault to life.',
      heading: 'Still collecting? Your vault is ready',
      paragraphs: [
        'Hey collector,',
        'Your vault is still here, but it looks like it never got its first card.',
        'Start small. Add one card, begin tracking your collection, and start earning Collector XP as you build.',
        'No need to organize everything today. Just add one card and get moving.',
      ],
      ctaLabel: 'Add Your First Card',
      ctaUrl: `${APP_URL}/browse`,
    }),
    eligibleCount: async () => countUsers(DORMANT_EMPTY_VAULT_WHERE()),
    eligibilityNote: 'Onboarded, zero cards, inactive 30+ days, opted in, not already sent, under 14-day cap. Targets existing backlog — admin-run only, typed confirmation required.',
  },
  {
    key: 'dormant-started',
    heroKey: 'email-hero-dormant-started',
    jobName: 'lifecycle-dormant-started',
    stage: 'Retention',
    active: false,
    subject: 'Pick up where you left off',
    preheader: 'Your vault is started. Keep building from there.',
    ctaLabel: 'Add More Cards',
    ctaUrl: `${APP_URL}/browse`,
    render: () => lifecycleTemplate({
      eyebrow: 'COME BACK TO THE VAULT',
      heroKey: 'email-hero-dormant-started',
      preheader: 'Your vault is started. Keep building from there.',
      heading: 'Pick up where you left off',
      paragraphs: [
        'Hey collector,',
        'You already started your vault. Now it is time to keep it moving.',
        'Add a few more cards, build your progress, and make your collection easier to track every time you come back.',
        'Your next card is a good place to restart.',
      ],
      ctaLabel: 'Add More Cards',
      ctaUrl: `${APP_URL}/browse`,
    }),
    eligibleCount: async () => countUsers(DORMANT_STARTED_WHERE()),
    eligibilityNote: '1-9 cards, inactive 30+ days, opted in, not already sent, under 14-day cap. Admin-run only, typed confirmation required.',
  },
  {
    key: 'dormant-engaged',
    heroKey: 'email-hero-dormant-engaged',
    jobName: 'lifecycle-dormant-engaged',
    stage: 'Retention',
    active: false,
    subject: 'Your vault has been waiting',
    preheader: 'New progress, images, and collector tools are ready when you are.',
    ctaLabel: 'Return to Your Vault',
    ctaUrl: APP_URL,
    render: () => lifecycleTemplate({
      eyebrow: 'COME BACK TO THE VAULT',
      heroKey: 'email-hero-dormant-engaged',
      preheader: 'New progress, images, and collector tools are ready when you are.',
      heading: 'Your vault has been waiting',
      paragraphs: [
        'Hey collector,',
        'Your Marvel Card Vault has been quiet for a bit.',
        'Come back in and keep building your collection. You can add cards, organize favorites, build PC Binders, check your progress, and keep leveling up with Collector XP.',
        'Your vault is ready when you are.',
      ],
      ctaLabel: 'Return to Your Vault',
      ctaUrl: APP_URL,
    }),
    eligibleCount: async () => countUsers(DORMANT_ENGAGED_WHERE()),
    eligibilityNote: '10+ cards, inactive 30+ days, opted in, not already sent, under 14-day cap. Admin-run only, typed confirmation required.',
  },
  {
    // Personalized successor to 'dormant-engaged'. Draft until the owner
    // approves content + audience; the generic version stays unchanged.
    // Personalized successor to 'dormant-engaged': a personal note from Josh.
    // Draft until the owner approves content + audience. Rollout is phased
    // (REACTIVATION_INCLUDE_PRIOR_GENERIC) and throttled (dailyLimit).
    key: 'dormant-engaged-personal',
    jobName: 'lifecycle-dormant-engaged-personal',
    stage: 'Retention',
    active: false,
    subject: 'Your vault has been waiting',
    preheader: 'A quick note from Josh about your vault.',
    ctaLabel: 'Open My Vault',
    ctaUrl: APP_URL,
    fromName: 'Josh at Marvelous Card Vault',
    replyTo: FOUNDER_REPLY_TO,
    dailyLimit: REACTIVATION_DAILY_LIMIT,
    buildContext: async (u) => {
      // Re-check right before sending: still inactive 30+ days, still has
      // more than 100 cards, and no bounce or spam complaint on record.
      // (Opt-in and the 14-day cap are re-checked again inside claimAndSend.)
      const fresh: any = await db.execute(sql`
        SELECT u.display_name,
               (u.last_login IS NOT NULL AND u.last_login <= now() - interval '30 days') AS inactive,
               (SELECT count(*) FROM user_collections uc WHERE uc.user_id = u.id) > 100 AS big,
               EXISTS (SELECT 1 FROM email_events ev WHERE lower(trim(ev.email)) = lower(trim(u.email))
                       AND ev.event_type IN ('email.bounced','email.complained','bounced','complained')) AS suppressed
        FROM users u WHERE u.id = ${u.id} LIMIT 1`);
      const row = (fresh.rows ?? fresh)[0];
      if (!row || !row.inactive || !row.big || row.suppressed) return null;
      const facts = await buildReactivationFacts(u.id);
      if (!facts) return null;
      const content = composeReactivationContent(facts, { displayName: row.display_name });
      return { subject: content.subject, personal: JSON.stringify(facts) };
    },
    render: ({ ctx, displayName }) => {
      const facts: ReactivationFacts = ctx?.personal ? JSON.parse(ctx.personal) : SAMPLE_REACTIVATION_FACTS;
      const c = composeReactivationContent(facts, { displayName });
      return lifecycleTemplate({
        brand: 'current',
        preheader: c.preheader,
        heading: c.heading,
        paragraphs: c.paragraphs,
        ctaLabel: c.ctaLabel,
        ctaUrl: c.ctaUrl,
        footnote: c.footnote,
      });
    },
    eligibleCount: async () => countUsers(DORMANT_ENGAGED_PERSONAL_WHERE()),
    eligibilityNote: 'Opted in, more than 100 cards, 30+ days since last sign-in, no bounce/complaint, not already sent this version, under 14-day cap. Phase 1: only collectors who never got the generic win-back. Phase 2 (after approval): also earlier generic recipients who stayed inactive since, 30+ days after that email. Max ' + REACTIVATION_DAILY_LIMIT + ' per day. Reply-to goes to Josh.',
  },
  {
    key: 'dormant-upgrade',
    heroKey: 'email-hero-dormant-upgrade',
    jobName: 'lifecycle-dormant-upgrade',
    stage: 'Upgrade',
    active: false,
    subject: 'Build more than a checklist',
    preheader: 'PC Binders, unlimited cards, Market Trends, and more are waiting in Super Hero.',
    ctaLabel: 'Explore Super Hero',
    ctaUrl: `${APP_URL}/subscribe`,
    render: () => lifecycleTemplate({
      eyebrow: 'COME BACK TO THE VAULT',
      heroKey: 'email-hero-dormant-upgrade',
      preheader: 'PC Binders, unlimited cards, Market Trends, and more are waiting in Super Hero.',
      heading: 'Build more than a checklist',
      paragraphs: [
        'Hey collector,',
        'You have already started building your vault. Super Hero gives you more room and more ways to organize the cards that matter most.',
        'Unlock unlimited cards, custom PC Binders, Market Trends, Scan to Add, and more tools built for serious collectors.',
      ],
      ctaLabel: 'Explore Super Hero',
      ctaUrl: `${APP_URL}/subscribe`,
    }),
    eligibleCount: async () => countUsers(DORMANT_UPGRADE_WHERE()),
    eligibilityNote: 'Free/Side Kick, 10+ cards (high intent), inactive 30+ days, opted in, not already sent, under 14-day cap. Admin-run only, typed confirmation required. Overlaps dormant-engaged: the 14-day cap + once-per-user rule sequence them; activate one at a time.',
  },
  {
    key: 'dormant-missing-image',
    heroKey: 'email-hero-dormant-missing-image',
    jobName: 'lifecycle-dormant-missing-image',
    stage: 'Contribution',
    active: false,
    subject: 'Help complete the vault',
    preheader: 'Some cards still need images. Upload one and earn XP after approval.',
    ctaLabel: 'Upload an Image',
    ctaUrl: `${APP_URL}/my-collection`,
    render: () => lifecycleTemplate({
      eyebrow: 'HELP COMPLETE THE VAULT',
      stats: [{ label: 'Reward', value: 'XP after your image is approved' }],
      heroKey: 'email-hero-dormant-missing-image',
      preheader: 'Some cards still need images. Upload one and earn XP after approval.',
      heading: 'Help complete the vault',
      paragraphs: [
        'Hey collector,',
        'Some cards in the vault still need images, and collectors like you can help complete them.',
        'Upload a missing card image, help improve the vault for everyone, and earn Collector XP once it is approved.',
      ],
      ctaLabel: 'Upload an Image',
      ctaUrl: `${APP_URL}/my-collection`,
    }),
    eligibleCount: async () => countUsers(DORMANT_MISSING_IMAGE_WHERE()),
    eligibilityNote: 'Owns cards missing a front image, inactive 30+ days, opted in, not already sent, under 14-day cap. Admin-run only, typed confirmation required.',
  },
  {
    key: 'winback-90',
    heroKey: 'email-hero-winback-90',
    jobName: 'lifecycle-winback-90',
    stage: 'Retention',
    active: false,
    subject: 'A lot has changed in the vault',
    preheader: 'New cards, images, and collector tools have been added since you last visited.',
    ctaLabel: 'See What Is New',
    ctaUrl: APP_URL,
    render: () => lifecycleTemplate({
      eyebrow: 'COME BACK TO THE VAULT',
      heroKey: 'email-hero-winback-90',
      preheader: 'New cards, images, and collector tools have been added since you last visited.',
      heading: 'A lot has changed in the vault',
      paragraphs: [
        'Hey collector,',
        'A lot has changed since your last visit.',
        'Marvel Card Vault has added more ways to build, organize, and complete your collection, including better card images, custom PC Binders, Collector XP, and more tools to help your vault feel like yours.',
        'Come back and see what is new.',
      ],
      ctaLabel: 'See What Is New',
      ctaUrl: APP_URL,
    }),
    eligibleCount: async () => countUsers(WINBACK_90_WHERE()),
    eligibilityNote: 'Inactive 90+ days, opted in, not already sent, under 14-day cap. Only activate when there is REAL new product progress to show (new sets/images/features) — update copy per activation. Admin-run only, typed confirmation required.',
  },
  {
    key: 'babycomeback',
    heroKey: 'email-hero-babycomeback',
    jobName: 'lifecycle-babycomeback',
    stage: 'Upgrade',
    active: false,
    subject: 'A little something to welcome you back',
    preheader: 'Use code BABYCOMEBACK for $5 off your first 2 months through web checkout.',
    ctaLabel: 'Redeem on Web',
    ctaUrl: `${APP_URL}/subscribe`,
    render: () => lifecycleTemplate({
      eyebrow: 'LIMITED COMEBACK OFFER',
      stats: [{ label: 'Offer', value: '$5 off your first 2 months (web checkout)' }, { label: 'Code', value: 'BABYCOMEBACK' }],
      heroKey: 'email-hero-babycomeback',
      preheader: 'Use code BABYCOMEBACK for $5 off your first 2 months through web checkout.',
      heading: 'A little something to welcome you back',
      paragraphs: [
        'Hey collector,',
        'Still building your Marvel card collection?',
        'Your vault is still here, and we would love to have you back.',
        'Use code BABYCOMEBACK for $5 off each of your first 2 months of the Super Hero monthly plan through web checkout:',
      ],
      codeBlock: {
        code: 'BABYCOMEBACK',
        note: 'Enter this code in the promo code field on the web checkout page for $5 off each of your first 2 months of Super Hero monthly.',
      },
      footnote: 'Promo code is ONLY redeemable through web checkout at app.marvelcardvault.com. It cannot be redeemed in the iOS or Android mobile apps.',
      ctaLabel: 'Redeem on Web',
      ctaUrl: `${APP_URL}/subscribe`,
    }),
    eligibleCount: async () => countUsers(BABYCOMEBACK_WHERE()),
    eligibilityNote: 'LAST-DITCH: Free/Side Kick, inactive 180+ days (or 120+ days AND already got a prior dormant/win-back email), opted in, never sent, under 14-day cap. Web/Stripe checkout only — promo code BABYCOMEBACK confirmed active in Stripe ($5 off each of the first 2 months of Super Hero monthly) with allow_promotion_codes enabled. Admin-run only, typed confirmation required.',
  },
];

function notAlreadySent(jobName: string) {
  return sql`NOT EXISTS (SELECT 1 FROM email_logs el WHERE el.job_name = ${jobName} AND lower(trim(el.email)) = lower(trim(${users.email})))`;
}

// ---------------------------------------------------------------------------
// v2 journey eligibility (shared by eligibleCount, batch runner, admin counts)
// ---------------------------------------------------------------------------

/**
 * Empty Vault Follow-Up: onboarded, zero cards, account 7+ days old.
 * LAUNCH GATE: created after v1 launch (2026-08-08) — these users went through
 * the welcome/first-card-nudge sequence; the pre-launch empty-vault backlog
 * (hundreds of users) is never targeted.
 */
function EMPTY_VAULT_WHERE() {
  return and(
    optedIn(),
    eq(users.onboardingComplete, true),
    ZERO_CARDS,
    sql`${users.createdAt} >= ${LIFECYCLE_LAUNCH_DATE}`,
    sql`${users.createdAt} <= now() - interval '7 days'`,
    notAlreadySent('lifecycle-empty-vault'),
    UNDER_CAP,
  );
}

/**
 * Collection Momentum Nudge: 1-9 cards, stalled 7+ days.
 * LAUNCH GATE: the user's MOST RECENT card add must be on/after the v2 launch
 * date — the stall must begin after launch. Users who stalled months ago are
 * never targeted; first possible send is launch + 7 days.
 */
function COLLECTION_MOMENTUM_WHERE() {
  return and(
    optedIn(),
    sql`(SELECT count(*) FROM user_collections uc WHERE uc.user_id = ${users.id}) BETWEEN 1 AND 9`,
    sql`NOT EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = ${users.id} AND uc.acquired_date > now() - interval '7 days')`,
    sql`EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = ${users.id} AND uc.acquired_date >= ${LIFECYCLE_V2_LAUNCH_DATE})`,
    notAlreadySent('lifecycle-collection-momentum'),
    UNDER_CAP,
  );
}

// ---------------------------------------------------------------------------
// Long-tail dormant / win-back eligibility (all DRAFT — admin-run only)
// ---------------------------------------------------------------------------

// Inactivity = login inactivity (users.last_login), same measure as the
// original reactivation draft. Users with no last_login recorded are excluded.
const INACTIVE_30 = sql`${users.lastLogin} IS NOT NULL AND ${users.lastLogin} <= now() - interval '30 days'`;
const INACTIVE_45 = sql`${users.lastLogin} IS NOT NULL AND ${users.lastLogin} <= now() - interval '45 days'`;
const INACTIVE_90 = sql`${users.lastLogin} IS NOT NULL AND ${users.lastLogin} <= now() - interval '90 days'`;
const INACTIVE_120 = sql`${users.lastLogin} IS NOT NULL AND ${users.lastLogin} <= now() - interval '120 days'`;
const INACTIVE_180 = sql`${users.lastLogin} IS NOT NULL AND ${users.lastLogin} <= now() - interval '180 days'`;
const ONE_TO_NINE_CARDS = sql`(SELECT count(*) FROM user_collections uc WHERE uc.user_id = ${users.id}) BETWEEN 1 AND 9`;
const TEN_PLUS_CARDS = sql`(SELECT count(*) FROM user_collections uc WHERE uc.user_id = ${users.id}) >= 10`;
const NOT_SUPER_HERO = sql`${users.plan} <> 'SUPER_HERO'`;
const OWNS_CARD_MISSING_IMAGE = sql`EXISTS (
  SELECT 1 FROM user_collections uc
  JOIN cards c ON c.id = uc.card_id
  WHERE uc.user_id = ${users.id} AND (c.front_image_url IS NULL OR c.front_image_url = '')
)`;

function DORMANT_EMPTY_VAULT_WHERE() {
  return and(optedIn(), eq(users.onboardingComplete, true), ZERO_CARDS, INACTIVE_30,
    notAlreadySent('lifecycle-dormant-empty-vault'), UNDER_CAP);
}
function DORMANT_STARTED_WHERE() {
  return and(optedIn(), ONE_TO_NINE_CARDS, INACTIVE_30,
    notAlreadySent('lifecycle-dormant-started'), UNDER_CAP);
}
function DORMANT_ENGAGED_WHERE() {
  // Joshua's timing: 45-60 days for engaged (10+ card) collectors
  return and(optedIn(), TEN_PLUS_CARDS, INACTIVE_45,
    notAlreadySent('lifecycle-dormant-engaged'),
    // Never follow the personal note with the generic version.
    notAlreadySent('lifecycle-dormant-engaged-personal'), UNDER_CAP);
}
/** Owner-approved audience (Dec 2026): more than 100 cards, 30+ days since
 *  last sign-in, opted in. Personalized from Vault Intel. */
const OVER_100_CARDS = sql`(SELECT count(*) FROM user_collections uc WHERE uc.user_id = ${users.id}) > 100`;
const NOT_SUPPRESSED = sql`NOT EXISTS (
  SELECT 1 FROM email_events ev WHERE lower(trim(ev.email)) = lower(trim(${users.email}))
    AND ev.event_type IN ('email.bounced','email.complained','bounced','complained'))`;
const NEVER_GOT_GENERIC = notAlreadySent('lifecycle-dormant-engaged');
/** Earlier generic recipient who has not signed in since, 30+ days later. */
const PRIOR_GENERIC_STILL_INACTIVE = sql`EXISTS (
  SELECT 1 FROM email_logs el WHERE el.job_name = 'lifecycle-dormant-engaged'
    AND lower(trim(el.email)) = lower(trim(${users.email}))
    AND (el.status IS NULL OR el.status <> 'failed')
    AND el.sent_at <= now() - interval '30 days'
    AND ${users.lastLogin} < el.sent_at)`;
function DORMANT_ENGAGED_PERSONAL_WHERE() {
  const phase = REACTIVATION_INCLUDE_PRIOR_GENERIC
    ? sql`(${NEVER_GOT_GENERIC} OR ${PRIOR_GENERIC_STILL_INACTIVE})`
    : NEVER_GOT_GENERIC;
  return and(optedIn(), OVER_100_CARDS, INACTIVE_30, NOT_SUPPRESSED, phase,
    notAlreadySent('lifecycle-dormant-engaged-personal'), UNDER_CAP);
}
function DORMANT_UPGRADE_WHERE() {
  // Same audience/timing band as dormant-engaged (10+ cards, 45+ days)
  return and(optedIn(), NOT_SUPER_HERO, TEN_PLUS_CARDS, INACTIVE_45,
    notAlreadySent('lifecycle-dormant-upgrade'), UNDER_CAP);
}
function DORMANT_MISSING_IMAGE_WHERE() {
  return and(optedIn(), OWNS_CARD_MISSING_IMAGE, INACTIVE_30,
    notAlreadySent('lifecycle-dormant-missing-image'), UNDER_CAP);
}
function WINBACK_90_WHERE() {
  return and(optedIn(), INACTIVE_90,
    notAlreadySent('lifecycle-winback-90'), UNDER_CAP);
}
/** Prior dormant/win-back email received (successfully). */
const HAD_PRIOR_WINBACK = sql`EXISTS (
  SELECT 1 FROM email_logs el
  WHERE lower(trim(el.email)) = lower(trim(${users.email}))
    AND el.job_name IN ('lifecycle-dormant-empty-vault','lifecycle-dormant-started','lifecycle-dormant-engaged','lifecycle-dormant-engaged-personal','lifecycle-dormant-upgrade','lifecycle-dormant-missing-image','lifecycle-winback-90','lifecycle-reactivation')
    AND (el.status IS NULL OR el.status <> 'failed')
)`;
function BABYCOMEBACK_WHERE() {
  return and(
    optedIn(),
    NOT_SUPER_HERO,
    // Last-ditch: very dormant (180d), OR quite dormant (120d) and already
    // worked through at least one earlier win-back email.
    sql`(( ${INACTIVE_180} ) OR (( ${INACTIVE_120} ) AND ${HAD_PRIOR_WINBACK}))`,
    notAlreadySent('lifecycle-babycomeback'),
    UNDER_CAP,
  );
}

// ---------------------------------------------------------------------------
// v3 journey eligibility (product engagement + upgrade nudges — all DRAFT)
// ---------------------------------------------------------------------------

const SIDE_KICK_LIMIT = 500;
const NEAR_LIMIT_THRESHOLD = 400; // 80% of the Side Kick limit

function NEAR_LIMIT_500_WHERE() {
  return and(
    optedIn(),
    NOT_SUPER_HERO,
    sql`(SELECT count(*) FROM user_collections uc WHERE uc.user_id = ${users.id}) >= ${NEAR_LIMIT_THRESHOLD}`,
    notAlreadySent('lifecycle-near-limit-500'),
    UNDER_CAP,
  );
}
function PC_BINDER_PROMPT_WHERE() {
  return and(
    optedIn(),
    eq(users.plan, 'SUPER_HERO'),
    // Joshua's timing: 3+ days after becoming eligible (10th card added 3+ days ago)
    sql`(SELECT count(*) FROM user_collections uc WHERE uc.user_id = ${users.id} AND uc.acquired_date <= now() - interval '3 days') >= 10`,
    sql`NOT EXISTS (SELECT 1 FROM pc_binders pb WHERE pb.user_id = ${users.id})`,
    notAlreadySent('lifecycle-pc-binder-prompt'),
    UNDER_CAP,
  );
}
function PC_BINDER_UPGRADE_WHERE() {
  return and(
    optedIn(),
    NOT_SUPER_HERO,
    // Real intent: hit the PC Binder gate (UpgradeModal shown on /pc-binders).
    // Joshua's timing: send 1h+ after the gate hit (the hourly cron means it
    // usually lands within a few hours; no upper bound — intent doesn't expire).
    sql`EXISTS (SELECT 1 FROM analytics_events ae WHERE ae.user_id = ${users.id} AND ae.event_type = 'upgrade_modal_shown' AND ae.trigger = 'pc_binders' AND ae.created_at <= now() - interval '1 hour')`,
    notAlreadySent('lifecycle-pc-binder-upgrade'),
    UNDER_CAP,
  );
}
function MISSING_IMAGE_WHERE() {
  return and(
    optedIn(),
    OWNS_CARD_MISSING_IMAGE,
    // Joshua's timing: 7-14 days after eligible — account at least 7 days old
    sql`${users.createdAt} <= now() - interval '7 days'`,
    // "Has not submitted an image recently" — no pending/approved submission in 30 days
    sql`NOT EXISTS (SELECT 1 FROM pending_card_images pci WHERE pci.user_id = ${users.id} AND pci.created_at > now() - interval '30 days')`,
    notAlreadySent('lifecycle-missing-image'),
    UNDER_CAP,
  );
}
function SHARE_BINDER_WHERE() {
  return and(
    optedIn(),
    // Joshua's timing: 3-7 days after creating a binder they never shared
    sql`EXISTS (SELECT 1 FROM pc_binders pb WHERE pb.user_id = ${users.id} AND pb.created_at <= now() - interval '3 days')`,
    sql`NOT EXISTS (SELECT 1 FROM pc_binder_share_links psl JOIN pc_binders pb2 ON pb2.id = psl.binder_id WHERE pb2.user_id = ${users.id})`,
    notAlreadySent('lifecycle-share-binder'),
    UNDER_CAP,
  );
}

/**
 * CRON-runnable journeys (key -> eligibility WHERE). Welcome is event-only.
 * Long-tail dormant journeys are deliberately NOT here — they target the
 * existing backlog and may only run via the admin endpoint.
 * v3 journeys below the v2 pair are DRAFT (active:false): the runner refuses
 * inactive defs, so listing them here only makes them runnable AFTER Joshua
 * flips one active post-preview/test.
 */
const BATCH_JOURNEYS: Record<string, () => ReturnType<typeof and>> = {
  'empty-vault': EMPTY_VAULT_WHERE,
  'collection-momentum': COLLECTION_MOMENTUM_WHERE,
  // v3 (draft until individually activated)
  'near-limit-500': NEAR_LIMIT_500_WHERE,
  'pc-binder-prompt': PC_BINDER_PROMPT_WHERE,
  'pc-binder-upgrade': PC_BINDER_UPGRADE_WHERE,
  'missing-image': MISSING_IMAGE_WHERE,
  'share-binder': SHARE_BINDER_WHERE,
};

/** Admin-run-only long-tail journeys. Typed confirmation + 150/day cap. */
const LONGTAIL_JOURNEYS: Record<string, () => ReturnType<typeof and>> = {
  'dormant-empty-vault': DORMANT_EMPTY_VAULT_WHERE,
  'dormant-started': DORMANT_STARTED_WHERE,
  'dormant-engaged': DORMANT_ENGAGED_WHERE,
  'dormant-engaged-personal': DORMANT_ENGAGED_PERSONAL_WHERE,
  'dormant-upgrade': DORMANT_UPGRADE_WHERE,
  'dormant-missing-image': DORMANT_MISSING_IMAGE_WHERE,
  'winback-90': WINBACK_90_WHERE,
  'babycomeback': BABYCOMEBACK_WHERE,
};
export const LONGTAIL_JOURNEY_KEYS = Object.keys(LONGTAIL_JOURNEYS);

/**
 * Joshua's send-priority order (2026-08-13). When a user is eligible for
 * multiple journeys, the earliest one here wins and the 14-day cap suppresses
 * the rest. Tiers: upgrade-intent > product adoption > community/share >
 * dormant win-back > coupon win-back. (Billing = event-triggered, cap-exempt;
 * welcome + first-card nudge run before this list in the cron.)
 */
export const JOURNEY_PRIORITY_ORDER: string[] = [
  // 3. Upgrade intent
  'near-limit-500',
  'pc-binder-upgrade',
  // 4. Product adoption
  'empty-vault',
  'collection-momentum',
  'pc-binder-prompt',
  'missing-image',
  // 5. Community / share
  'share-binder',
  // 6. Dormant win-back
  'dormant-empty-vault',
  'dormant-started',
  'dormant-engaged-personal',
  'dormant-engaged',
  'dormant-upgrade',
  'dormant-missing-image',
  'winback-90',
  // 7. Coupon win-back (last resort)
  'babycomeback',
];
const LONGTAIL_JOB_NAMES = LONGTAIL_JOURNEY_KEYS.map(k => `lifecycle-${k}`);
export const DORMANT_DAILY_CAP = 150;
/** Advisory lock key serializing all long-tail win-back runs globally. */
const LONGTAIL_ADVISORY_LOCK_KEY = 913151;
/**
 * Cross-instance lock serializing the ENTIRE priority pass (and any manual
 * run). Without it, two server instances at different positions in
 * JOURNEY_PRIORITY_ORDER could let a lower-priority journey claim a user
 * first, and the 14-day cap would then suppress the higher-priority email.
 */
const PRIORITY_PASS_LOCK_KEY = 913152;

/** Run fn while holding the global priority-pass advisory lock (try-lock: returns null if another run holds it). */
async function withPriorityPassLock<T>(fn: () => Promise<T>): Promise<T | null> {
  const client = await pool.connect();
  try {
    const res = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [PRIORITY_PASS_LOCK_KEY]);
    if (!res.rows[0]?.ok) return null;
    try {
      return await fn();
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [PRIORITY_PASS_LOCK_KEY]).catch(() => {});
    }
  } finally {
    client.release();
  }
}

const journeyRunning: Record<string, boolean> = {};
const journeyLastRun: Record<string, { at: Date; sent: number; failed: number; eligible: number }> = {};

/**
 * Run one v2 batch journey now (admin endpoint + hourly cron). Same
 * guarantees as the first-card nudge: claim-then-send dedupe, 14-day cap,
 * launch gates, opt-in recheck at send time, batch limit, single-flight.
 */
export async function runLifecycleJourneyNow(
  key: string,
  limit: number = NUDGE_BATCH_LIMIT,
  opts?: { confirmedByAdmin?: boolean; cronRun?: boolean; priorityLockHeld?: boolean }
): Promise<{ sent: number; failed: number; eligible: number; skipped?: boolean; error?: string }> {
  // HARD GUARD: batch sends only ever run in the production deployment.
  // Dev/workspace can preview, test (admin-only), and see eligible counts,
  // but can never trigger real recipient sends — not even via the admin API.
  if (!process.env.REPLIT_DEPLOYMENT) {
    return { sent: 0, failed: 0, eligible: 0, skipped: true, error: 'Batch lifecycle sends only run in the production deployment' };
  }
  const def = getLifecycleEmail(key);
  const isLongTail = key in LONGTAIL_JOURNEYS;
  const whereFn = BATCH_JOURNEYS[key] || LONGTAIL_JOURNEYS[key];
  if (!def || !whereFn) return { sent: 0, failed: 0, eligible: 0, skipped: true, error: `Not a batch journey: ${key}` };
  if (!(await isLifecycleActive(def))) return { sent: 0, failed: 0, eligible: 0, skipped: true, error: `${key} is not active` };
  // Long-tail dormant/win-back journeys run automatically ONLY once Joshua
  // activates them (typed ACTIVATE confirmation in the panel). The hourly cron
  // passes cronRun; the admin endpoint passes confirmedByAdmin. Both paths keep
  // the global 150/24h dormant cap and the batch/advisory-lock safeguards.
  if (isLongTail && !opts?.confirmedByAdmin && !opts?.cronRun) {
    return { sent: 0, failed: 0, eligible: 0, skipped: true, error: `${key} is a dormant win-back journey — it runs via the hourly automation when active, or the admin endpoint with typed confirmation` };
  }
  // Manual (non-cron) runs must also hold the priority-pass lock so they can't
  // interleave with a cron pass and claim users out of priority order.
  if (!opts?.priorityLockHeld) {
    const r = await withPriorityPassLock(() => runLifecycleJourneyNow(key, limit, { ...opts, priorityLockHeld: true }));
    return r ?? { sent: 0, failed: 0, eligible: 0, skipped: true, error: 'An hourly automation pass is currently running — try again in a few minutes.' };
  }
  if (journeyRunning[key]) return { sent: 0, failed: 0, eligible: 0, skipped: true };
  journeyRunning[key] = true;
  // Long-tail runs are serialized GLOBALLY (across all keys AND all server
  // instances) via a session-level Postgres advisory lock held for the whole
  // run. This makes the 150/24h dormant cap concurrency-safe: the cap count
  // happens inside the lock, and claim rows get sent_at=now() immediately, so
  // no two overlapping runs can both see remaining capacity.
  let lockClient: import('pg').PoolClient | null = null;
  try {
    if (isLongTail) {
      lockClient = await pool.connect();
      const lockRes = await lockClient.query('SELECT pg_try_advisory_lock($1) AS ok', [LONGTAIL_ADVISORY_LOCK_KEY]);
      if (!lockRes.rows[0]?.ok) {
        return { sent: 0, failed: 0, eligible: 0, skipped: true, error: 'Another dormant win-back run is already in progress — try again shortly.' };
      }
      // Daily dormant cap: max DORMANT_DAILY_CAP win-back emails per rolling
      // 24h across ALL long-tail journeys combined (in addition to 50/batch
      // and the per-user 14-day cap). Counted while holding the global lock.
      const capRes: any = await db.execute(sql`
        SELECT count(*)::int AS c FROM email_logs
        WHERE job_name IN (${sql.join(LONGTAIL_JOB_NAMES.map(n => sql`${n}`), sql`, `)})
          AND sent_at > now() - interval '24 hours'
          AND (status IS NULL OR status <> 'failed')
      `);
      const used = Number((capRes.rows ?? capRes)[0]?.c || 0);
      const remaining = DORMANT_DAILY_CAP - used;
      if (remaining <= 0) {
        return { sent: 0, failed: 0, eligible: 0, skipped: true, error: `Daily dormant win-back cap reached (${DORMANT_DAILY_CAP}/24h). Try again tomorrow.` };
      }
      limit = Math.min(limit, remaining);
    }
    if (def.dailyLimit) {
      const own: any = await db.execute(sql`
        SELECT count(*)::int AS c FROM email_logs
        WHERE job_name = ${def.jobName} AND sent_at > now() - interval '24 hours'
          AND (status IS NULL OR status <> 'failed')`);
      const left = def.dailyLimit - Number((own.rows ?? own)[0]?.c || 0);
      if (left <= 0) return { sent: 0, failed: 0, eligible: 0, skipped: true, error: `${key} daily limit reached (${def.dailyLimit}/24h)` };
      limit = Math.min(limit, left);
    }
    // While the personal note is active, the generic version leaves its
    // audience (100+ cards) alone so the two campaigns never overlap.
    const personalDef = getLifecycleEmail('dormant-engaged-personal');
    const where = key === 'dormant-engaged' && personalDef && (await isLifecycleActive(personalDef))
      ? and(whereFn(), sql`NOT (${OVER_100_CARDS})`)
      : whereFn();
    const batch = await db
      .select({ id: users.id, email: users.email, displayName: users.displayName })
      .from(users)
      .where(where)
      .orderBy(users.createdAt)
      .limit(limit);
    let sent = 0, failed = 0;
    if (batch.length > 0) console.log(`[Lifecycle] ${key}: ${batch.length} eligible this run`);
    for (const u of batch) {
      let ctx: Record<string, string> | undefined;
      if (def.buildContext) {
        try {
          ctx = (await def.buildContext(u)) ?? undefined;
        } catch (err) {
          console.error(`[Lifecycle] ${key} personalization failed for user ${u.id}:`, err);
        }
        if (!ctx) continue; // never send a personalized email without its facts
      }
      const result = await claimAndSend(def, u, ctx);
      if (result === 'sent') {
        sent++;
        await new Promise(r => setTimeout(r, 500)); // respect Resend rate limit
      } else if (result === 'failed') {
        failed++;
        console.error(`[Lifecycle] ${key} failed for user ${u.id} (see email_logs)`);
      }
    }
    journeyLastRun[key] = { at: new Date(), sent, failed, eligible: batch.length };
    return { sent, failed, eligible: batch.length };
  } finally {
    if (lockClient) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [LONGTAIL_ADVISORY_LOCK_KEY]).catch(() => {});
      lockClient.release();
    }
    journeyRunning[key] = false;
  }
}

/**
 * Win-back results for the generic and personal reactivation emails, per
 * recipient measured from their own send time: clicked (Resend webhook),
 * came back (signed in after the send), and added cards after the send.
 * Replies go to the founder's inbox and are counted there, not here.
 */
export async function getReactivationResults(): Promise<Array<{
  jobName: string; sent: number; clicked: number; returned: number; addedCards: number; cardsAdded: number;
}>> {
  const res: any = await db.execute(sql`
    SELECT el.job_name,
      count(*)::int AS sent,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_events ev WHERE ev.provider_message_id = el.provider_message_id AND ev.event_type IN ('clicked','email.clicked')))::int AS clicked,
      count(*) FILTER (WHERE u.last_login > el.sent_at)::int AS returned,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM user_collections uc WHERE uc.user_id = u.id AND uc.acquired_date > el.sent_at))::int AS added_cards,
      coalesce(sum((SELECT count(*) FROM user_collections uc WHERE uc.user_id = u.id AND uc.acquired_date > el.sent_at)), 0)::int AS cards_added
    FROM email_logs el JOIN users u ON u.id = el.user_id
    WHERE el.job_name IN ('lifecycle-dormant-engaged', 'lifecycle-dormant-engaged-personal')
      AND (el.status IS NULL OR el.status <> 'failed')
    GROUP BY el.job_name ORDER BY el.job_name`);
  return ((res.rows ?? res) as any[]).map((r) => ({
    jobName: r.job_name, sent: Number(r.sent), clicked: Number(r.clicked), returned: Number(r.returned),
    addedCards: Number(r.added_cards), cardsAdded: Number(r.cards_added),
  }));
}

export function getLifecycleEmail(key: string): LifecycleEmailDef | undefined {
  return LIFECYCLE_EMAILS.find(e => e.key === key);
}

// ---------------------------------------------------------------------------
// Activation overrides — DB-backed so Joshua can activate/deactivate templates
// from the admin panel without a code deploy. def.active is the code DEFAULT;
// a row in lifecycle_email_settings overrides it. Overrides refresh every 60s
// (and immediately on change in the process that changed them), so a toggle
// takes effect no later than the next hourly cron tick.
// ---------------------------------------------------------------------------
let activationOverrides = new Map<string, boolean>();
let overridesLoadedAt = 0;

async function ensureLifecycleSettingsTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS lifecycle_email_settings (
      key text PRIMARY KEY,
      active boolean NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  // Resend engagement events (opens/clicks) captured via /api/resend-webhook.
  // Unique per (message, event type) so repeat opens don't inflate counts.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS email_events (
      id serial PRIMARY KEY,
      provider_message_id text NOT NULL,
      event_type text NOT NULL,
      email text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS email_events_msg_type_uniq
      ON email_events (provider_message_id, event_type)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS email_logs_provider_msg_idx
      ON email_logs (provider_message_id) WHERE provider_message_id IS NOT NULL
  `);
}

/**
 * Record a Resend engagement event (opened/clicked/bounced/complained).
 * Idempotent: repeat events for the same message+type are ignored.
 */
export async function recordEmailEvent(providerMessageId: string, eventType: string, email?: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO email_events (provider_message_id, event_type, email)
    VALUES (${providerMessageId}, ${eventType}, ${email ?? null})
    ON CONFLICT (provider_message_id, event_type) DO NOTHING
  `);
}

/**
 * Per-template engagement stats: total sends + unique opens/clicks, joined
 * via email_logs.provider_message_id. Test sends (-test job names) excluded.
 */
/**
 * All email activity: every job_name in email_logs (lifecycle, campaigns, transactional),
 * with sent/opened/clicked totals, last-send time, and 30-day send count.
 * Test jobs (%-test) are excluded.
 */
export async function getAllEmailActivity(): Promise<Array<{
  jobName: string; sent: number; sent30d: number; opened: number; clicked: number; failed: number; lastSentAt: string | null;
}>> {
  const res: any = await db.execute(sql`
    SELECT el.job_name,
           count(DISTINCT el.id) FILTER (WHERE el.status <> 'failed')::int AS sent,
           count(DISTINCT el.id) FILTER (WHERE el.status <> 'failed' AND el.sent_at > now() - interval '30 days')::int AS sent_30d,
           count(DISTINCT el.id) FILTER (WHERE el.status = 'failed')::int AS failed,
           count(DISTINCT ev.provider_message_id) FILTER (WHERE ev.event_type = 'opened')::int AS opened,
           count(DISTINCT ev.provider_message_id) FILTER (WHERE ev.event_type = 'clicked')::int AS clicked,
           max(el.sent_at) AS last_sent_at
    FROM email_logs el
    LEFT JOIN email_events ev ON ev.provider_message_id = el.provider_message_id
    WHERE el.job_name IS NOT NULL AND el.job_name NOT LIKE '%-test'
    GROUP BY el.job_name
    ORDER BY max(el.sent_at) DESC
  `);
  const rows = res.rows ?? res;
  return rows.map((r: any) => ({
    jobName: r.job_name,
    sent: Number(r.sent),
    sent30d: Number(r.sent_30d),
    opened: Number(r.opened),
    clicked: Number(r.clicked),
    failed: Number(r.failed),
    lastSentAt: r.last_sent_at ? new Date(r.last_sent_at).toISOString() : null,
  }));
}

export async function getEmailEngagementStats(): Promise<Record<string, { sent: number; opened: number; clicked: number }>> {
  const res: any = await db.execute(sql`
    SELECT el.job_name,
           count(DISTINCT el.id) FILTER (WHERE el.status <> 'failed')::int AS sent,
           count(DISTINCT ev.provider_message_id) FILTER (WHERE ev.event_type = 'opened')::int AS opened,
           count(DISTINCT ev.provider_message_id) FILTER (WHERE ev.event_type = 'clicked')::int AS clicked
    FROM email_logs el
    LEFT JOIN email_events ev ON ev.provider_message_id = el.provider_message_id
    WHERE el.job_name IS NOT NULL AND el.job_name NOT LIKE '%-test'
    GROUP BY el.job_name
  `);
  const rows = res.rows ?? res;
  const out: Record<string, { sent: number; opened: number; clicked: number }> = {};
  for (const r of rows) out[r.job_name] = { sent: Number(r.sent), opened: Number(r.opened), clicked: Number(r.clicked) };
  return out;
}

async function loadActivationOverrides(force = false): Promise<void> {
  if (!force && Date.now() - overridesLoadedAt < 60_000) return;
  try {
    const res: any = await db.execute(sql`SELECT key, active FROM lifecycle_email_settings`);
    activationOverrides = new Map((res.rows ?? res).map((r: any) => [String(r.key), !!r.active]));
    overridesLoadedAt = Date.now();
  } catch (err) {
    // Table may not exist yet on first boot — fall back to code defaults.
    console.error('[Lifecycle] Failed to load activation overrides (using code defaults):', err);
    overridesLoadedAt = Date.now();
  }
}

/** Effective active state: admin override if present, else the code default. */
export async function isLifecycleActive(def: LifecycleEmailDef): Promise<boolean> {
  await loadActivationOverrides();
  const o = activationOverrides.get(def.key);
  return o !== undefined ? o : def.active;
}

/** Admin toggle. Returns the new effective state. */
export async function setLifecycleActive(key: string, active: boolean): Promise<{ key: string; active: boolean }> {
  const def = getLifecycleEmail(key);
  if (!def) throw new Error(`Unknown lifecycle email: ${key}`);
  await ensureLifecycleSettingsTable();
  await db.execute(sql`
    INSERT INTO lifecycle_email_settings (key, active, updated_at)
    VALUES (${key}, ${active}, now())
    ON CONFLICT (key) DO UPDATE SET active = EXCLUDED.active, updated_at = now()
  `);
  await loadActivationOverrides(true);
  console.log(`[Lifecycle] Admin ${active ? 'ACTIVATED' : 'deactivated'} template '${key}'`);
  return { key, active };
}

// ---------------------------------------------------------------------------
// 14-day global frequency cap
// ---------------------------------------------------------------------------

/**
 * SQL fragment (against the users table) that is TRUE when the user has NOT
 * received any lifecycle/marketing email in the last LIFECYCLE_CAP_DAYS days.
 * Counts every 'lifecycle-%' and 'campaign-%' job EXCEPT the cap-exempt
 * welcome email and admin '-test' sends. Transactional emails have no
 * job_name in these namespaces, so they never count against the cap.
 */
const UNDER_CAP = sql`NOT EXISTS (
  SELECT 1 FROM email_logs el
  WHERE lower(trim(el.email)) = lower(trim(${users.email}))
    AND el.sent_at > now() - make_interval(days => ${LIFECYCLE_CAP_DAYS})
    AND (el.job_name LIKE 'lifecycle-%' OR el.job_name LIKE 'campaign-%')
    AND el.job_name <> 'lifecycle-welcome'
    AND el.job_name NOT LIKE '%-test'
    AND (el.status IS NULL OR el.status <> 'failed')
)`;

/** Standalone cap check for a single email address (same rules as UNDER_CAP). */
export async function isUnderLifecycleCap(email: string): Promise<boolean> {
  const row = await db.execute(sql`
    SELECT 1 FROM email_logs el
    WHERE lower(trim(el.email)) = lower(trim(${email}))
      AND el.sent_at > now() - make_interval(days => ${LIFECYCLE_CAP_DAYS})
      AND (el.job_name LIKE 'lifecycle-%' OR el.job_name LIKE 'campaign-%')
      AND el.job_name <> 'lifecycle-welcome'
      AND el.job_name NOT LIKE '%-test'
    LIMIT 1
  `);
  return (row as any).rows ? (row as any).rows.length === 0 : (row as any).length === 0;
}

// ---------------------------------------------------------------------------
// Claim-then-send: duplicate-proof at the database level.
// A partial unique index on email_logs (job_name, lower(trim(email)))
// WHERE job_name LIKE 'lifecycle-%' backs this: we INSERT a 'sending' claim
// row FIRST (ON CONFLICT DO NOTHING — a concurrent/repeat attempt gets zero
// rows and skips), then send, then update the claim to 'sent' or 'failed'.
// A failed send is fail-closed: the claim row stays, so the user is never
// auto-retried into a possible double-send. Admin sees failures in status.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Monthly send budget — tracks ALL emails logged in email_logs this calendar
// month (lifecycle + campaigns + transactional, everything that goes through
// sendResendEmail's logging or claim rows) against the Resend plan limit.
// Marketing lifecycle sends STOP at the limit; transactional emails (welcome,
// payment-failed, password reset) are never blocked — going slightly over on
// billing-critical email beats silently dropping it.
// Limit is configurable via EMAIL_MONTHLY_SEND_LIMIT (default 3000 = Resend
// free tier). NOTE: counts by CALENDAR month; if the Resend billing anchor is
// mid-month this is an approximation, but a consistently safe one as long as
// the limit matches the plan.
// ---------------------------------------------------------------------------
export const EMAIL_MONTHLY_SEND_LIMIT = Math.max(1, parseInt(process.env.EMAIL_MONTHLY_SEND_LIMIT || '50000', 10) || 50000);
let monthlyUsageCache: { at: number; sent: number } | null = null;

export async function getMonthlyEmailUsage(): Promise<{ sent: number; limit: number; remaining: number; monthStart: string }> {
  if (!monthlyUsageCache || Date.now() - monthlyUsageCache.at > 60_000) {
    const res: any = await db.execute(sql`
      SELECT count(*)::int AS sent,
             date_trunc('month', now())::date::text AS month_start
      FROM email_logs
      WHERE sent_at >= date_trunc('month', now())
        AND (status IS NULL OR status <> 'failed')
    `);
    const row = (res.rows ?? res)[0];
    monthlyUsageCache = { at: Date.now(), sent: Number(row?.sent ?? 0) };
  }
  const sent = monthlyUsageCache.sent;
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  return { sent, limit: EMAIL_MONTHLY_SEND_LIMIT, remaining: Math.max(0, EMAIL_MONTHLY_SEND_LIMIT - sent), monthStart };
}

/** Bump the cached counter after a send so back-to-back batch sends don't
 *  ride a stale 60s cache past the limit. */
function noteMonthlySend(): void {
  if (monthlyUsageCache) monthlyUsageCache.sent += 1;
}

async function claimAndSend(
  def: LifecycleEmailDef,
  user: { id: number; email: string; displayName?: string | null },
  ctx?: Record<string, string>,
): Promise<'sent' | 'failed' | 'skipped'> {
  // Re-check effective activation at claim time (covers deactivation landing
  // mid-batch and the first-card-nudge runner, which doesn't gate upstream).
  if (def.key !== 'welcome' && !(await isLifecycleActive(def))) return 'skipped';

  // Re-check opt-in at send time (welcome is the account-creation exception).
  if (def.key !== 'welcome') {
    const u = await db.select({ optIn: users.marketingOptIn }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!u[0]?.optIn) return 'skipped';
  }

  // Monthly budget guard applies to marketing journeys only; transactional
  // emails and welcome are never blocked. Enforced ATOMICALLY inside the
  // claim transaction below (checkBudget) — this flag just selects it.
  const checkBudget = !def.transactional && def.key !== 'welcome';

  // Atomic claim. Two guarantees inside ONE transaction under a per-email
  // advisory lock (serializes concurrent lifecycle jobs for the same user):
  //   1. per-journey dedupe — the partial unique index on (job_name, email)
  //   2. GLOBAL 14-day cap — rechecked at claim time, so two DIFFERENT
  //      journeys (e.g. nudge cron + admin empty-vault run) can never both
  //      claim the same user inside the cap window.
  // The claim row gets sent_at=now() immediately so it counts against the cap
  // for any concurrent claim the moment it exists; failed sends are excluded
  // from the cap (status='failed') but still block their own journey forever.
  const rows: any[] = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(lower(trim(${user.email}))))`);
    if (checkBudget) {
      // Global monthly budget, enforced atomically: a month-scoped advisory
      // lock serializes ALL marketing claims (across processes) while we
      // count the authoritative email_logs total. The claim row inserted
      // below (sent_at=now()) counts against the budget for the next claim
      // the moment this transaction commits, so concurrent claims can never
      // both squeeze through the last slot.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('email-monthly-budget'))`);
      const budget: any = await tx.execute(sql`
        SELECT count(*)::int AS sent FROM email_logs
        WHERE sent_at >= date_trunc('month', now())
          AND (status IS NULL OR status <> 'failed')
      `);
      const sentThisMonth = Number(((budget.rows ?? budget)[0])?.sent ?? 0);
      if (sentThisMonth >= EMAIL_MONTHLY_SEND_LIMIT) {
        console.warn(`[Lifecycle] ${def.key} skipped for user ${user.id}: monthly send limit reached (${sentThisMonth}/${EMAIL_MONTHLY_SEND_LIMIT})`);
        return [];
      }
    }
    if (!def.exemptFromCap) {
      const cap: any = await tx.execute(sql`
        SELECT 1 FROM email_logs el
        WHERE lower(trim(el.email)) = lower(trim(${user.email}))
          AND el.sent_at > now() - make_interval(days => ${LIFECYCLE_CAP_DAYS})
          AND (el.job_name LIKE 'lifecycle-%' OR el.job_name LIKE 'campaign-%')
          AND el.job_name <> 'lifecycle-welcome'
          AND el.job_name NOT LIKE '%-test'
          AND (el.status IS NULL OR el.status <> 'failed')
        LIMIT 1
      `);
      const capRows = cap.rows ?? cap;
      if (capRows && capRows.length > 0) return [];
    }
    const claim: any = await tx.execute(sql`
      INSERT INTO email_logs (user_id, email, template, subject, job_name, status, lifecycle_stage, sent_at)
      VALUES (${user.id}, ${user.email}, ${def.jobName}, ${def.subject}, ${def.jobName}, 'sending', ${def.stage}, now())
      ON CONFLICT (job_name, lower(trim(email))) WHERE job_name LIKE 'lifecycle-%' AND job_name NOT LIKE '%-test'
      DO NOTHING
      RETURNING id
    `);
    return claim.rows ?? claim;
  });
  if (!rows || rows.length === 0) return 'skipped'; // already claimed/sent

  const claimId = rows[0].id;
  try {
    const { html, text } = def.render({ displayName: user.displayName, ctx });
    const messageId = await sendResendEmail({
      to: user.email,
      subject: ctx?.subject || def.subject,
      html,
      text,
      ...(def.fromName ? { from: `${def.fromName} <no-reply@marvelcardvault.com>` } : {}),
      ...(def.replyTo ? { replyTo: def.replyTo } : {}),
      template: def.jobName,
      jobName: def.jobName,
      skipLog: true, // we own the log row
    });
    await db.execute(sql`
      UPDATE email_logs SET status = 'sent', provider_message_id = ${messageId || null}, sent_at = now()
      WHERE id = ${claimId}
    `);
    noteMonthlySend();
    return 'sent';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db.execute(sql`
      UPDATE email_logs SET status = 'failed', error = ${msg.slice(0, 500)}
      WHERE id = ${claimId}
    `).catch(e => console.error('[Lifecycle] Failed to record send failure:', e));
    return 'failed';
  }
}

// ---------------------------------------------------------------------------
// Welcome email (event-triggered from onboarding completion)
// ---------------------------------------------------------------------------

/**
 * Send the lifecycle welcome email to a NEW signup. Called fire-and-forget
 * from the onboarding-completion route; it must NEVER throw into the signup
 * flow. Guards: launch-date (no retroactive sends) + email_logs dedupe
 * (never sends twice). Exempt from the 14-day cap by design.
 */
export async function sendLifecycleWelcome(user: {
  id: number;
  email: string;
  createdAt: Date | string;
}): Promise<void> {
  const def = getLifecycleEmail('welcome')!;
  try {
    // Production-only: dev/test workspaces must never email real users.
    // Admin-only test sends go through POST /api/admin/lifecycle/test instead.
    if (!process.env.REPLIT_DEPLOYMENT) {
      console.log(`[Lifecycle] Welcome email skipped for user ${user.id}: not production (use the admin test endpoint for previews)`);
      return;
    }
    if (!user.email) return;
    const created = new Date(user.createdAt);
    if (created < LIFECYCLE_LAUNCH_DATE) {
      console.log(`[Lifecycle] Skipping welcome for pre-launch user ${user.id} (created ${created.toISOString()})`);
      return;
    }
    const result = await claimAndSend(def, { id: user.id, email: user.email });
    console.log(`[Lifecycle] Welcome email for user ${user.id}: ${result}`);
  } catch (error) {
    // Never let email failure affect signup.
    console.error(`[Lifecycle] Failed to send welcome email to user ${user.id}:`, error);
  }
}

// ---------------------------------------------------------------------------
// 24-hour first-card nudge (hourly cron)
// ---------------------------------------------------------------------------

let nudgeRunning = false; // single-flight guard
let nudgeLastRun: { at: Date; sent: number; failed: number; eligible: number } | null = null;

async function getFirstCardNudgeRecipients(limit: number) {
  const def = getLifecycleEmail('first-card-nudge')!;
  return db
    .select({ id: users.id, email: users.email, displayName: users.displayName })
    .from(users)
    .where(and(
      optedIn(),
      sql`${users.createdAt} >= ${LIFECYCLE_LAUNCH_DATE}`,          // never retroactive
      sql`${users.createdAt} <= now() - interval '24 hours'`,       // at least 24h old
      ZERO_CARDS,                                                    // zero cards
      notAlreadySent(def.jobName),                                   // never twice
      UNDER_CAP,                                                     // 14-day global cap
    ))
    .orderBy(users.createdAt)
    .limit(limit);
}

export async function runFirstCardNudgeNow(
  limit: number = NUDGE_BATCH_LIMIT
): Promise<{ sent: number; failed: number; eligible: number; skipped?: boolean }> {
  // Same production-only hard guard as the v2 batch journeys.
  if (!process.env.REPLIT_DEPLOYMENT) {
    console.warn('[Lifecycle] First-card nudge blocked: not in production deployment');
    return { sent: 0, failed: 0, eligible: 0, skipped: true };
  }
  if (nudgeRunning) {
    console.warn('[Lifecycle] First-card nudge already running — skipping this trigger');
    return { sent: 0, failed: 0, eligible: 0, skipped: true };
  }
  nudgeRunning = true;
  try {
    const def = getLifecycleEmail('first-card-nudge')!;
    const batch = await getFirstCardNudgeRecipients(limit);
    if (batch.length === 0) {
      nudgeLastRun = { at: new Date(), sent: 0, failed: 0, eligible: 0 };
      return { sent: 0, failed: 0, eligible: 0 };
    }
    let sent = 0;
    let failed = 0;
    console.log(`[Lifecycle] First-card nudge: ${batch.length} eligible this run`);
    for (const u of batch) {
      const result = await claimAndSend(def, u);
      if (result === 'sent') {
        sent++;
        await new Promise(r => setTimeout(r, 500)); // respect Resend rate limit
      } else if (result === 'failed') {
        failed++;
        console.error(`[Lifecycle] First-card nudge failed for user ${u.id} (see email_logs)`);
      }
    }
    nudgeLastRun = { at: new Date(), sent, failed, eligible: batch.length };
    return { sent, failed, eligible: batch.length };
  } finally {
    nudgeRunning = false;
  }
}

const firstCardNudgeJob = new CronJob(
  '15 * * * *', // hourly at :15 — nudges land close to the 24h mark
  async () => {
    try {
      if (!process.env.RESEND_API_KEY) return;
      const r = await runFirstCardNudgeNow();
      if (r.eligible > 0) {
        console.log(`[Lifecycle] First-card nudge run: ${r.sent} sent, ${r.failed} failed`);
      }
      // All cron-runnable journeys in Joshua's priority order. Because a user
      // may receive at most one marketing email per 14 days, processing order
      // IS the priority: when someone is eligible for several, the earliest
      // journey in this list claims them and the 14-day cap blocks the rest.
      // (Billing emails are event-triggered + cap-exempt; welcome/first-card
      // run above this loop.)
      const passRan = await withPriorityPassLock(async () => {
        for (const key of JOURNEY_PRIORITY_ORDER) {
          const jr = await runLifecycleJourneyNow(key, undefined, { cronRun: true, priorityLockHeld: true });
          if (jr.eligible > 0) {
            console.log(`[Lifecycle] ${key} run: ${jr.sent} sent, ${jr.failed} failed`);
          }
        }
        return true;
      });
      if (passRan === null) {
        console.log('[Lifecycle] Priority pass skipped — another instance holds the pass lock');
      }
    } catch (error) {
      console.error('[Lifecycle] Error in first-card nudge cron:', error);
    }
  },
  null,
  false,
  'America/Chicago'
);

let lifecycleCronStarted = false;

/**
 * Start the lifecycle cron jobs (currently: hourly first-card nudge only).
 * Wired directly at server startup, independent of EMAIL_CRON_ENABLED —
 * this system is behavior-triggered and self-limiting, not a blast scheduler.
 * Safe to call more than once.
 */
export function startLifecycleEmailCron(): void {
  if (lifecycleCronStarted) return;
  lifecycleCronStarted = true;
  // Ensure the activation-overrides table exists and warm the cache
  // (fire-and-forget: code defaults apply until it loads).
  ensureLifecycleSettingsTable()
    .then(() => loadActivationOverrides(true))
    .catch(err => console.error('[Lifecycle] Failed to init lifecycle_email_settings:', err));
  firstCardNudgeJob.start();
  console.log('📧 Lifecycle email cron started (hourly: first-card nudge + empty-vault + collection-momentum; welcome is event-triggered; remaining journeys DRAFT/disabled)');
}

// ---------------------------------------------------------------------------
// v3 event-triggered billing emails (Stripe webhook hooks)
// ---------------------------------------------------------------------------

/**
 * Payment failed (transactional). Triggered by Stripe invoice.payment_failed
 * for SUBSCRIPTION invoices only. Deduped PER INVOICE (a retry of the same
 * invoice never re-emails; a new billing cycle's failure may). Exempt from
 * the 14-day marketing cap and from marketing opt-out — this is billing
 * critical account status. Fire-and-forget: never throws into the webhook.
 * Guards: def.active flag (draft until Joshua approves) + production-only.
 */
export async function sendPaymentFailedEmail(user: {
  id: number; email: string; displayName?: string | null;
}, invoiceId: string): Promise<'sent' | 'failed' | 'skipped'> {
  const def = getLifecycleEmail('payment-failed')!;
  try {
    if (!(await isLifecycleActive(def))) return 'skipped';
    if (!process.env.REPLIT_DEPLOYMENT) {
      console.log(`[Lifecycle] payment-failed skipped for user ${user.id}: not production`);
      return 'skipped';
    }
    if (!user.email || !invoiceId) return 'skipped';
    const jobName = 'billing-payment-failed'; // outside lifecycle-% namespace: cap-exempt, no once-per-user index
    const template = `billing-payment-failed:${invoiceId}`;
    // Per-invoice dedupe under a per-email advisory lock.
    const rows: any[] = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'billing:' + user.email.toLowerCase().trim()}))`);
      // Take the shared monthly-budget lock so this transactional claim is
      // serialized with marketing budget checks (it is NEVER rejected by the
      // budget — billing email always sends; this only keeps the count exact).
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('email-monthly-budget'))`);
      const dupe: any = await tx.execute(sql`
        SELECT 1 FROM email_logs
        WHERE job_name = ${jobName} AND template = ${template}
          AND lower(trim(email)) = lower(trim(${user.email}))
        LIMIT 1
      `);
      if ((dupe.rows ?? dupe).length > 0) return [];
      const claim: any = await tx.execute(sql`
        INSERT INTO email_logs (user_id, email, template, subject, job_name, status, lifecycle_stage, sent_at)
        VALUES (${user.id}, ${user.email}, ${template}, ${def.subject}, ${jobName}, 'sending', 'Transactional', now())
        RETURNING id
      `);
      return claim.rows ?? claim;
    });
    if (!rows || rows.length === 0) return 'skipped';
    const claimId = rows[0].id;
    try {
      const { html, text } = def.render({ displayName: user.displayName });
      const messageId = await sendResendEmail({
        to: user.email, subject: def.subject, html, text,
        template: jobName, jobName, skipLog: true,
      });
      await db.execute(sql`UPDATE email_logs SET status = 'sent', provider_message_id = ${messageId || null}, sent_at = now() WHERE id = ${claimId}`);
      return 'sent';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await db.execute(sql`UPDATE email_logs SET status = 'failed', error = ${msg.slice(0, 500)} WHERE id = ${claimId}`).catch(() => {});
      return 'failed';
    }
  } catch (error) {
    console.error(`[Lifecycle] payment-failed email error for user ${user.id}:`, error);
    return 'failed';
  }
}

/**
 * Subscription cancelled / Super Hero expired. Triggered by Stripe
 * customer.subscription.deleted AFTER the downgrade is recorded. Uses
 * claimAndSend: once per user ever, respects marketing opt-in (it carries a
 * win-back CTA), exempt from the 14-day cap (account status). NEVER
 * retroactive: only fires on live cancellation events while active.
 * Guards: def.active flag (draft) + production-only. Fire-and-forget.
 */
export async function sendSubscriptionCancelledEmail(user: {
  id: number; email: string; displayName?: string | null;
}): Promise<'sent' | 'failed' | 'skipped'> {
  const def = getLifecycleEmail('subscription-cancelled')!;
  try {
    if (!(await isLifecycleActive(def))) return 'skipped';
    if (!process.env.REPLIT_DEPLOYMENT) {
      console.log(`[Lifecycle] subscription-cancelled skipped for user ${user.id}: not production`);
      return 'skipped';
    }
    if (!user.email) return 'skipped';
    return await claimAndSend(def, user);
  } catch (error) {
    console.error(`[Lifecycle] subscription-cancelled email error for user ${user.id}:`, error);
    return 'failed';
  }
}

/**
 * Post-cancellation feedback request. Fire-and-forget from the cancellation
 * hook. claimAndSend gives once-per-collector-ever dedupe (across providers
 * and repeated events), opt-in and activation checks at claim time.
 */
export async function sendCancellationFeedbackEmail(
  user: { id: number; email: string; displayName?: string | null },
  feedbackUrl: string,
): Promise<'sent' | 'failed' | 'skipped'> {
  const def = getLifecycleEmail('cancellation-feedback')!;
  if (!user.email) return 'skipped';
  return claimAndSend(def, user, { feedbackUrl });
}

/** When the email was most recently switched on (null if it is off). Only
 *  cancellations after this moment may trigger it, so turning it on is
 *  never retroactive. */
export async function getLifecycleActivatedAt(key: string): Promise<Date | null> {
  const res: any = await db.execute(sql`
    SELECT active, updated_at FROM lifecycle_email_settings WHERE key = ${key} LIMIT 1
  `);
  const row = (res.rows ?? res)[0];
  return row?.active ? new Date(row.updated_at) : null;
}

// ---------------------------------------------------------------------------
// Admin status
// ---------------------------------------------------------------------------

/** Keys sent by an event in the app (sign-up, billing webhook, cancellation)
 *  or by their own dedicated scheduler rather than the hourly journey pass. */
const EVENT_SENT_KEYS = new Set([
  'welcome', 'first-card-nudge', 'payment-failed', 'subscription-cancelled', 'cancellation-feedback',
]);

/** How a lifecycle email actually reaches users. 'none' means no code path
 *  sends it, so its on/off switch has no effect (shown as such in admin). */
export function lifecycleSenderKind(key: string): 'hourly' | 'winback' | 'event' | 'none' {
  if (EVENT_SENT_KEYS.has(key)) return 'event';
  if (key in BATCH_JOURNEYS) return 'hourly';
  if (key in LONGTAIL_JOURNEYS) return 'winback';
  return 'none';
}

export async function getLifecycleStatus() {
  await loadActivationOverrides(true);
  const [heroChecks, monthlyUsage, engagement] = await Promise.all([
    checkHeroImages(),
    getMonthlyEmailUsage(),
    getEmailEngagementStats().catch(err => {
      console.error('[Lifecycle] engagement stats failed:', err);
      return {} as Record<string, { sent: number; opened: number; clicked: number }>;
    }),
  ]);
  const emails = await Promise.all(
    LIFECYCLE_EMAILS.map(async (e) => {
      let eligibleNow: number | null = null;
      try {
        eligibleNow = await e.eligibleCount();
      } catch (err) {
        console.error(`[Lifecycle] Failed to count eligibility for ${e.key}:`, err);
      }
      return {
        key: e.key,
        jobName: e.jobName,
        stage: e.stage,
        active: await isLifecycleActive(e),
        activeDefault: e.active,
        // payment-failed logs real sends under billing-payment-failed (per-invoice dedupe)
        stats: engagement[e.key === 'payment-failed' ? 'billing-payment-failed' : e.jobName] ?? { sent: 0, opened: 0, clicked: 0 },
        batchJourney: e.key in BATCH_JOURNEYS,
        longTail: e.key in LONGTAIL_JOURNEYS,
        sender: lifecycleSenderKind(e.key),
        exemptFromCap: !!e.exemptFromCap,
        transactional: !!e.transactional,
        heroKey: e.heroKey || null,
        heroUploaded: e.heroKey ? !!HERO_IMAGES[e.heroKey].url : false,
        heroUrl: e.heroKey ? HERO_IMAGES[e.heroKey].url : null,
        heroStatus: e.heroKey ? heroChecks[e.heroKey]?.status ?? 'not_configured' : null,
        subject: e.subject,
        ctaLabel: e.ctaLabel,
        eligibleNow,
        eligibilityNote: e.eligibilityNote,
      };
    })
  );
  const sentRows = await db
    .select({ jobName: emailLogs.jobName, count: sql<number>`count(*)` })
    .from(emailLogs)
    .where(sql`${emailLogs.jobName} LIKE 'lifecycle-%'`)
    .groupBy(emailLogs.jobName);
  return {
    capDays: LIFECYCLE_CAP_DAYS,
    launchDate: LIFECYCLE_LAUNCH_DATE.toISOString(),
    nudgeCronRunning: firstCardNudgeJob.running || false,
    nudgeLastRun,
    v2LaunchDate: LIFECYCLE_V2_LAUNCH_DATE.toISOString(),
    journeyLastRun,
    totalsSent: Object.fromEntries(sentRows.map(r => [r.jobName || 'unknown', Number(r.count)])),
    monthlyUsage,
    emails,
  };
}
