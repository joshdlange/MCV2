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
    name: v.card.name, setLabel: [v.card.mainSetName, v.card.setName].filter(Boolean).join(' '),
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
  stats: { label: string; value: string }[]; ctaLabel: string; ctaUrl: string; footnote?: string;
};

/** Pure: turns facts into email copy. All dynamic text is HTML-escaped. */
export function composeReactivationContent(f: ReactivationFacts): ReactivationContent {
  const cards = fmtNum(f.cardCount);
  const paragraphs = ['Hey collector,', `Your vault is still holding ${cards} cards, right where you left them.`];
  const stats: { label: string; value: string }[] = [{ label: 'Cards in your vault', value: cards }];
  let subject: string, heading: string, preheader: string;
  let ctaLabel = 'Return to Your Vault', ctaUrl = APP_URL;
  let footnote: string | undefined;

  if (f.nearSet) {
    const title = esc(setTitle(f.nearSet.mainSetName, f.nearSet.setName));
    const k = f.nearSet.missingCount;
    const plural = k === 1 ? 'card' : 'cards';
    subject = `You're ${k} ${plural} from finishing ${setTitle(f.nearSet.mainSetName, f.nearSet.setName)}`;
    heading = `You're ${k} ${plural} from finishing a set`;
    preheader = `Your ${cards}-card vault is close to a complete set.`;
    const shown = f.nearSet.missing.map((c) => esc(`#${c.number} ${c.name}`));
    if (k > shown.length) shown.push(`${k - shown.length} more`);
    paragraphs.push(`You own ${fmtNum(f.nearSet.owned)} of ${fmtNum(f.nearSet.total)} cards in <strong style="color:#ffffff;">${title}</strong>. Still missing: ${joinList(shown)}.`);
    stats.push({ label: 'Closest set to complete', value: `${k} to go` });
    ctaLabel = "See What's Missing"; ctaUrl = f.nearSet.url;
  } else if (f.catalogAdds) {
    subject = `${fmtNum(f.catalogAdds.count)} new cards landed in sets you collect`;
    heading = 'New cards landed in your sets';
    preheader = `Your ${cards}-card vault has new checklist cards waiting.`;
  } else {
    subject = `Your ${cards}-card vault has been waiting`;
    heading = 'Your vault has been waiting';
    preheader = `${cards} cards, right where you left them.`;
  }

  if (f.catalogAdds) {
    const top = esc(setTitle(f.catalogAdds.topMainSetName, f.catalogAdds.topSetName));
    paragraphs.push(f.catalogAdds.count === 1
      ? `Since your last visit, we added 1 card to a set you collect, in ${top}.`
      : `Since your last visit, we added ${fmtNum(f.catalogAdds.count)} cards to sets you collect, including ${top}.`);
  }
  if (f.newFeatures.length) {
    paragraphs.push(`New since you were last in: ${joinList(f.newFeatures.map(esc))}.`);
  }
  if (f.topCard) {
    stats.push({ label: 'Top card by estimated value', value: `${esc(f.topCard.name)}, ${fmtMoney(f.topCard.price)}` });
    footnote = f.topCard.basis === 'sold'
      ? 'Estimated value is based on recent eBay sold prices and can change.'
      : 'Estimated value is based on current eBay asking prices, not sold prices, and can change.';
  }
  paragraphs.push('Come back in whenever you are ready.');
  return { subject, preheader, heading, paragraphs, stats, ctaLabel, ctaUrl, footnote };
}
