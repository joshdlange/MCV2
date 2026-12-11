import { sql } from 'drizzle-orm';
import { db } from '../db';
import { nearCompleteSets, valuableCards, type IntelFact } from './vaultIntel';

/**
 * Personal facts for the "dormant-engaged-personal" reactivation email.
 * Built from Vault Intel (the same checks the dashboard uses) plus a few
 * "since your last visit" facts. Read-only and bounded to one collector.
 * Every fact is optional: the email only states what is verifiably true.
 */

type Executor = Pick<typeof db, 'execute'>;
const APP_URL = 'https://app.marvelcardvault.com';

/** Collector-facing features with their production release dates. Only
 *  features released after the collector's last visit are mentioned. */
export const RELEASED_FEATURES: Array<{ name: string; releasedAt: string }> = [
  { name: 'following other collectors and seeing their adds in your feed', releasedAt: '2026-08-12' },
  { name: 'Vault Covers you earn as you level up', releasedAt: '2026-12-01' },
  { name: 'favorite sets you can pin for quick access', releasedAt: '2026-12-03' },
  { name: 'Vault Intel insights on your dashboard', releasedAt: '2026-12-09' },
  { name: 'shareable wishlists', releasedAt: '2026-12-10' },
];

export type ReactivationFacts = {
  cardCount: number;
  lastLogin: string;
  nearSet: null | {
    setName: string; mainSetName: string | null; owned: number; total: number; missingCount: number;
    missing: Array<{ number: string; name: string }>; url: string;
  };
  catalogAdds: null | { count: number; topSetName: string; topMainSetName: string | null };
  topCard: null | { name: string; setLabel: string; price: number; basis: 'sold' | 'asking' };
  newFeatures: string[];
};

const rows = (r: any) => (r?.rows ?? []) as any[];

export async function buildReactivationFacts(userId: number, ex: Executor = db, now = new Date()): Promise<ReactivationFacts | null> {
  const u = rows(await ex.execute(sql`
    SELECT u.last_login, (SELECT count(*)::int FROM user_collections uc WHERE uc.user_id = u.id) AS cards
    FROM users u WHERE u.id = ${userId} LIMIT 1`))[0];
  if (!u?.last_login) return null;
  const lastLogin = new Date(u.last_login);

  const [sets, valuable, adds] = await Promise.all([
    nearCompleteSets(userId, ex),
    valuableCards(userId, ex),
    ex.execute(sql`
      WITH mine AS (
        SELECT DISTINCT c.set_id FROM user_collections uc JOIN cards c ON c.id = uc.card_id
        WHERE uc.user_id = ${userId} AND uc.quantity > 0
      )
      SELECT n.set_id, cs.name, ms.name AS main_name, count(*)::int AS n
      FROM mine m
      JOIN cards n ON n.set_id = m.set_id
      JOIN card_sets cs ON cs.id = n.set_id
      JOIN main_sets ms ON ms.id = cs.main_set_id
      WHERE n.archived_at IS NULL AND n.created_at > ${lastLogin}
        AND cs.is_active AND cs.archived_at IS NULL AND cs.is_canonical
        AND ms.is_active AND ms.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM user_collections x WHERE x.user_id = ${userId} AND x.card_id = n.id)
      GROUP BY n.set_id, cs.name, ms.name
      ORDER BY count(*) DESC, n.set_id ASC`),
  ]);

  const s = sets[0] as Extract<IntelFact, { type: 'set_completion' }> | undefined;
  const nearSet = s ? {
    setName: s.set.name, mainSetName: s.set.mainSetName, owned: s.owned, total: s.total, missingCount: s.missingCount,
    missing: s.missing.map((c) => ({ number: c.number, name: c.name })),
    url: s.set.mainSetSlug ? `${APP_URL}/browse/${s.set.mainSetSlug}/${s.set.slug}` : `${APP_URL}/browse`,
  } : null;

  const addRows = rows(adds);
  const addTotal = addRows.reduce((a, r) => a + Number(r.n), 0);
  const catalogAdds = addTotal > 0
    ? { count: addTotal, topSetName: addRows[0].name, topMainSetName: addRows[0].main_name ?? null }
    : null;

  // Only fresh, unflagged sold or full-sample asking estimates; never limited
  // or legacy values. Basis is always shown next to the number.
  const v = valuable.find((f) => f.type === 'valuable_card' && (f.basis === 'sold' || f.basis === 'asking')) as
    Extract<IntelFact, { type: 'valuable_card' }> | undefined;
  const topCard = v ? {
    name: v.card.name, setLabel: setTitle(v.card.mainSetName ?? null, v.card.setName ?? ''),
    price: v.price, basis: v.basis as 'sold' | 'asking',
  } : null;

  const newFeatures = RELEASED_FEATURES
    .filter((f) => new Date(`${f.releasedAt}T12:00:00Z`) > lastLogin && new Date(`${f.releasedAt}T00:00:00Z`) <= now)
    .slice(-3).map((f) => f.name);

  return { cardCount: Number(u.cards), lastLogin: lastLogin.toISOString(), nearSet, catalogAdds, topCard, newFeatures };
}

const fmtNum = (n: number) => n.toLocaleString('en-US');
const fmtMoney = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "1994 Flair Marvel Annual - 1994 Flair Marvel Annual" -> "1994 Flair Marvel Annual". */
export function setTitle(main: string | null, name: string): string {
  const parts = name.split(' - ').map((p) => p.trim()).filter(Boolean);
  const deduped = parts.filter((p, i) => parts.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i).join(' - ');
  return main && !deduped.toLowerCase().startsWith(main.toLowerCase()) ? `${main} ${deduped}` : deduped;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const joinList = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')}${xs.length > 2 ? ',' : ''} and ${xs[xs.length - 1]}`;

export type ReactivationContent = {
  subject: string; preheader: string; heading: string; paragraphs: string[];
  ctaLabel: string; ctaUrl: string; footnote?: string;
  /** Which single personal insight was used (for previews and reporting). */
  insight: 'near_set' | 'catalog_adds' | 'top_card' | 'none';
};

/** First name for the greeting only when the display name looks like a real
 *  name; usernames, emails and handles fall back to "Hi there". */
export function greetingName(displayName?: string | null): string | null {
  const first = String(displayName ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^[A-Za-z][A-Za-z'-]{1,19}$/.test(first)) return null;
  if (first === first.toLowerCase() || first === first.toUpperCase()) return null; // handles like "kingtito"
  return first;
}

/** Pure: turns facts into a personal note from Josh. All dynamic text is
 *  HTML-escaped. Uses at most ONE collection insight, and mentions the card
 *  count once, so nothing is repeated. */
export function composeReactivationContent(f: ReactivationFacts, opts: { displayName?: string | null } = {}): ReactivationContent {
  const cards = fmtNum(f.cardCount);
  const name = greetingName(opts.displayName);
  const paragraphs = [
    `Hi ${name ? esc(name) : 'there'},`,
    `It's Josh, the founder of Marvelous Card Vault. It has been a little while since you stopped by, so I wanted to check in. Your ${cards} cards are right where you left them.`,
  ];
  let subject: string, preheader: string;
  let ctaLabel = 'Open My Vault', ctaUrl = APP_URL;
  let footnote: string | undefined;
  let insight: ReactivationContent['insight'] = 'none';

  if (f.nearSet) {
    insight = 'near_set';
    const plain = setTitle(f.nearSet.mainSetName, f.nearSet.setName);
    const k = f.nearSet.missingCount;
    const plural = k === 1 ? 'card' : 'cards';
    subject = `You're ${k} ${plural} from finishing ${plain}`;
    preheader = `A quick note from Josh about your ${plain} set.`;
    const shown = f.nearSet.missing.map((c) => esc(`#${c.number} ${c.name}`));
    if (k > shown.length) shown.push(`${k - shown.length} more`);
    paragraphs.push(`One thing stood out when I looked at your vault: you own ${fmtNum(f.nearSet.owned)} of the ${fmtNum(f.nearSet.total)} cards in <strong style="color:#ffffff;">${esc(plain)}</strong>. ${k === 1 ? 'The only one' : 'The ones'} still missing: ${joinList(shown)}.`);
    ctaLabel = "See What's Missing"; ctaUrl = f.nearSet.url;
  } else if (f.catalogAdds) {
    insight = 'catalog_adds';
    const top = setTitle(f.catalogAdds.topMainSetName, f.catalogAdds.topSetName);
    subject = f.catalogAdds.count === 1 ? 'A new card landed in a set you collect' : `${fmtNum(f.catalogAdds.count)} new cards landed in sets you collect`;
    preheader = 'A quick note from Josh about your vault.';
    paragraphs.push(f.catalogAdds.count === 1
      ? `Since your last visit, we added a card to a set you already collect: ${esc(top)}.`
      : `Since your last visit, we added ${fmtNum(f.catalogAdds.count)} cards to sets you already collect, including ${esc(top)}.`);
  } else if (f.topCard) {
    insight = 'top_card';
    subject = `Your ${cards}-card vault has been waiting`;
    preheader = 'A quick note from Josh about your vault.';
    const from = f.topCard.setLabel ? ` from ${esc(f.topCard.setLabel)}` : '';
    paragraphs.push(`I also noticed your most valuable card right now looks like your ${esc(f.topCard.name)}${from}, at an estimated ${fmtMoney(f.topCard.price)}.*`);
    footnote = f.topCard.basis === 'sold'
      ? '*Estimated from recent eBay sold prices. Values change often.'
      : '*Estimated from current eBay asking prices, not completed sales. Values change often.';
  } else {
    subject = `Your ${cards}-card vault has been waiting`;
    preheader = 'A quick note from Josh about your vault.';
  }

  if (f.newFeatures.length) {
    paragraphs.push(`We have also been busy. Since you were last in, we added ${joinList(f.newFeatures.map(esc))}.`);
  }
  paragraphs.push("I'd really like to hear what would make the vault more useful for you, or what pulled you away. Just hit reply. It comes straight to me, and I read every one.");
  paragraphs.push('Thanks for collecting with us,<br>Josh<br><span style="color:#8a919c;font-size:14px;">Founder, Marvelous Card Vault</span>');
  return { subject, preheader, heading: 'A quick note from Josh', paragraphs, ctaLabel, ctaUrl, footnote, insight };
}
