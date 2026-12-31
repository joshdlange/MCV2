import { db } from '../db';
import { mainSets, cardSets, cards, adminAuditLogs } from '../../shared/schema';
import { eq, and, inArray, sql, isNull } from 'drizzle-orm';
import { isProtectedImageUrl, protectedImageSql } from './protectedCardImages';
// Reference transfer is done set-based below (a batched version of
// dataQualityAudit's transferReferencesAndArchive) so ~1,100 card merges
// commit in seconds instead of minutes of per-card round trips.

/**
 * One-time idempotent remediation: merge legacy duplicate sets into their
 * canonical counterparts, then retire the legacy sets.
 *
 * Everything is resolved by SLUG (never by numeric id) and cards are matched
 * by card number + normalized name at runtime, so the same code is safe to
 * run against dev and prod even if row ids differ.
 *
 * Covered duplicates (legacy -> canonical):
 *  - "Marvel 1992 Masterpieces" main set (old base subset + its Feb-2026
 *    "-base" duplicate) -> "1992 SkyBox Marvel Masterpieces" (base + Battle
 *    Spectra; "Johnny Blaze" maps to "Blaze").
 *  - "Marvel 1993 Masterpieces" main set -> "1993 SkyBox Marvel Masterpieces"
 *    (spacing/typo names like "CaptainAmerica" map via squashed-name match).
 *  - Orphan subset "1994 Fleer Marvel Masterpieces Hildebrandt Brothers" ->
 *    main set of the same name ("N of 10" holofoils -> Gold Holofoils).
 *  - Orphan subset "1995 Fleer Marvel Masterpieces" -> main set of the same
 *    name ("N of 22" -> Canvas, "N/8" -> Holoflash).
 *  - 2023 UD Marvel Platinum: attach the orphan base subset to its main set
 *    (renamed "... - Base") and merge the Feb-2026 duplicate subset into it.
 *    (Survivor card #149 is renamed to "Thunderbolts" to match every
 *    parallel checklist in the product.)
 *  - 1994 Flair Marvel Annual PowerBlast: merge the 20-card punctuation-name
 *    duplicate into the verified 18-card checklist. The duplicate's extra
 *    #2 Punisher and #6 Spider-Man rows map by their unique character names
 *    to canonical #10 and #15.
 *  - Relocate misplaced LM-1..LM-5 cards from the 1994 Flair Marvel Annual
 *    base subset into the existing 1992 SkyBox Marvel Masterpieces Lost
 *    Marvel Bonus Cards subset without retiring the 1994 base subset.
 *  - Relocate the 24 CC Carved cards and 60 FT Flairium cards mistakenly
 *    included in the 2023 Flair Marvel base subset into their existing
 *    subsets, carrying source images only into empty target image slots.
 *  - Merge the 100 erroneous CharacterLEN rows in the 2024 Upper Deck Marvel
 *    Masterpieces '92 Platinum Lenticular subset into the matching regular
 *    Character rows at the same card number.
 *  - Repair 1994 Hildebrandt collisions: move the misplaced Gold Foil Wrecker
 *    #138 out of Base, and merge the duplicate numeric 1-9 PowerBlast rows
 *    into the canonical PB1-PB9 checklist.
 *  - Merge the duplicate 2023 What If...? 1990 Marvel Universe subset and its
 *    49-card twin, preserving collector references from both copies.
 *  - Merge exact blank twin rows in the 2023 Marvel Platinum 1962/1963
 *    subsets into their image-bearing counterparts.
 *  - Deactivate the empty orphan subset "2020 Upper Deck Marvel Avengers
 *    Endgame & Captain Marvel".
 *
 * Safety rules:
 *  - A legacy card with ANY user references (collection/wishlist/binder/etc.)
 *    that cannot be matched to a canonical card aborts the whole transaction.
 *  - Unmatched cards with zero references are soft-archived.
 *  - Legacy cards are soft-archived (never deleted); legacy subsets/main sets
 *    are deactivated + archived, not deleted.
 *  - Runs under an advisory lock; retired sources are skipped except for the
 *    strict PowerBlast terminal/reference validation.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type CardRow = typeof cards.$inferSelect;
type CardSetRow = typeof cardSets.$inferSelect;
type ImageTransferMode = 'prefer-curated' | 'missing-only' | 'reviewed-separately';

const LOG = '[Legacy Set Merge]';

function normName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normCardNumber(number: string): string {
  return number.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function assertExactPrefixedCardNumbers(
  label: string,
  cardNumbers: string[],
  prefix: string,
  expectedCount: number,
): void {
  const actual = cardNumbers.map(normCardNumber);
  const actualSet = new Set(actual);
  const expected = new Set(
    Array.from({ length: expectedCount }, (_, index) => `${prefix}${index + 1}`),
  );
  const missing = [...expected].filter((number) => !actualSet.has(number));
  const unexpected = [...actualSet].filter((number) => !expected.has(number));
  const duplicateCount = actual.length - actualSet.size;
  if (
    actual.length !== expectedCount
    || actualSet.size !== expectedCount
    || missing.length > 0
    || unexpected.length > 0
  ) {
    throw new Error(
      `${label}: expected exact ${prefix}1-${prefix}${expectedCount} checklist; `
      + `missing [${missing.join(', ')}], unexpected [${unexpected.join(', ')}], `
      + `duplicates ${duplicateCount}`,
    );
  }
}

type LenDuplicateCard = Pick<CardRow, 'id' | 'cardNumber' | 'name'>;

export function buildExactLenDuplicatePairs(
  label: string,
  cardRows: LenDuplicateCard[],
  expectedCount: number,
): Array<{ dup: number; surv: number }> {
  const malformedLenNames = cardRows.filter((card) =>
    normName(card.name).endsWith('len') && !/LEN$/i.test(card.name.trim()));
  if (malformedLenNames.length > 0) {
    throw new Error(
      `${label}: malformed LEN suffix on "${malformedLenNames[0].name}"`,
    );
  }
  const duplicates = cardRows.filter((card) => /LEN$/i.test(card.name.trim()));
  const survivors = cardRows.filter((card) => !/LEN$/i.test(card.name.trim()));
  if (
    cardRows.length !== expectedCount * 2
    || duplicates.length !== expectedCount
    || survivors.length !== expectedCount
  ) {
    throw new Error(
      `${label}: expected ${expectedCount} regular + ${expectedCount} LEN cards; `
      + `found ${survivors.length} regular + ${duplicates.length} LEN among ${cardRows.length} active cards`,
    );
  }

  assertExactPrefixedCardNumbers(
    `${label} regular cards`,
    survivors.map((card) => card.cardNumber),
    '',
    expectedCount,
  );
  assertExactPrefixedCardNumbers(
    `${label} LEN cards`,
    duplicates.map((card) => card.cardNumber),
    '',
    expectedCount,
  );

  const survivorByKey = new Map<string, LenDuplicateCard>();
  for (const survivor of survivors) {
    const key = `${normCardNumber(survivor.cardNumber)}|${normName(survivor.name)}`;
    if (survivorByKey.has(key)) {
      throw new Error(`${label}: ambiguous regular card ${survivor.cardNumber} ${survivor.name}`);
    }
    survivorByKey.set(key, survivor);
  }

  const usedSurvivors = new Set<number>();
  const pairs: Array<{ dup: number; surv: number }> = [];
  for (const duplicate of duplicates) {
    const duplicateName = normName(duplicate.name);
    if (!duplicateName.endsWith('len') || duplicateName.length === 3) {
      throw new Error(`${label}: malformed LEN name "${duplicate.name}"`);
    }
    const regularName = duplicateName.slice(0, -3);
    const key = `${normCardNumber(duplicate.cardNumber)}|${regularName}`;
    const survivor = survivorByKey.get(key);
    if (!survivor) {
      throw new Error(
        `${label}: no exact regular match for ${duplicate.cardNumber} ${duplicate.name}`,
      );
    }
    if (usedSurvivors.has(survivor.id)) {
      throw new Error(
        `${label}: multiple LEN cards resolve to ${survivor.cardNumber} ${survivor.name}`,
      );
    }
    usedSurvivors.add(survivor.id);
    pairs.push({ dup: duplicate.id, surv: survivor.id });
  }
  if (usedSurvivors.size !== survivors.length) {
    throw new Error(
      `${label}: expected to use all ${survivors.length} regular cards, used ${usedSurvivors.size}`,
    );
  }

  return pairs;
}

type HildebrandtPowerBlastCard = Pick<CardRow, 'id' | 'cardNumber' | 'name'>;

export function buildHildebrandtPowerBlastPairs(
  cardRows: HildebrandtPowerBlastCard[],
): Array<{ dup: number; surv: number }> {
  const numericRows = cardRows.filter((card) => /^\d+$/.test(card.cardNumber.trim()));
  if (numericRows.length === 0) return [];

  const canonicalRows = cardRows.filter((card) => /^PB\d+$/i.test(card.cardNumber.trim()));
  assertExactPrefixedCardNumbers(
    '1994 Hildebrandt PowerBlast canonical cards',
    canonicalRows.map((card) => card.cardNumber),
    'PB',
    9,
  );

  const survivorByNumber = new Map(
    canonicalRows.map((card) => [normCardNumber(card.cardNumber), card]),
  );
  return numericRows.map((duplicate) => {
    const number = Number(duplicate.cardNumber.trim());
    if (!Number.isInteger(number) || number < 1 || number > 9) {
      throw new Error(
        `1994 Hildebrandt PowerBlast: unexpected numeric card ${duplicate.cardNumber} ${duplicate.name}`,
      );
    }
    const survivor = survivorByNumber.get(`PB${number}`);
    if (!survivor) {
      throw new Error(
        `1994 Hildebrandt PowerBlast: no PB${number} survivor for ${duplicate.name}`,
      );
    }
    const duplicateName = normName(duplicate.name).replace(/sabretooth/g, 'sabertooth');
    const survivorName = normName(survivor.name).replace(/sabretooth/g, 'sabertooth');
    if (
      duplicateName !== survivorName
      && !duplicateName.endsWith(survivorName)
    ) {
      throw new Error(
        `1994 Hildebrandt PowerBlast: name mismatch ${duplicate.cardNumber} `
        + `"${duplicate.name}" -> ${survivor.cardNumber} "${survivor.name}"`,
      );
    }
    return { dup: duplicate.id, surv: survivor.id };
  });
}

type ExactDuplicateCard = Pick<
  CardRow,
  'id' | 'cardNumber' | 'name' | 'variation' | 'frontImageUrl' | 'backImageUrl'
>;

export function buildExactDuplicateCardPairs(
  cardRows: ExactDuplicateCard[],
): Array<{ dup: number; surv: number }> {
  const groups = new Map<string, ExactDuplicateCard[]>();
  for (const card of cardRows) {
    const key = [
      normCardNumber(card.cardNumber),
      normName(card.name),
      normName(card.variation ?? ''),
    ].join('|');
    groups.set(key, [...(groups.get(key) ?? []), card]);
  }

  const pairs: Array<{ dup: number; surv: number }> = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) => {
      const imageScore = (card: ExactDuplicateCard) =>
        Number(Boolean(card.frontImageUrl)) + Number(Boolean(card.backImageUrl));
      return imageScore(b) - imageScore(a) || a.id - b.id;
    });
    const survivor = ranked[0];
    for (const duplicate of ranked.slice(1)) {
      pairs.push({ dup: duplicate.id, surv: survivor.id });
    }
  }
  return pairs;
}

/** Curated (hand-picked / approved) image paths — shared with the merge image repair. */
const isCuratedImage = isProtectedImageUrl;

// Applied only as a fallback when the exact normalized name does not match.
const NAME_ALIASES: Record<string, string> = {
  johnnyblaze: 'blaze',                       // 1992 #2 official checklist name
  sabretooth: 'sabertooth',                   // 1994 PowerBlast PB8 spelling
  spidermansymbiotesuit: 'spidermansymbiote', // Platinum #83 duplicate naming
};

interface NumberRule {
  re: RegExp;               // matched against the trimmed legacy card number
  targetSubsetSlug: string; // subset the rewritten number lives in
}

interface MergeGroup {
  label: string;
  sourceSubsetSlugs: string[];      // legacy subsets to drain & retire
  targetMainSlug?: string;          // match into all active subsets of this main set
  targetSubsetSlugs?: string[];     // ...or into this explicit subset list
  retireMainSlug?: string;          // legacy main set to deactivate afterwards
  numberRules?: NumberRule[];
  numberOnlyFallback?: boolean;     // allow unique-number match when names differ
  nameOnlyFallback?: boolean;       // allow unique normalized-name match when source numbers are wrong
  targetMetadata?: {
    isCanonical?: boolean;
    isInsertSubset?: boolean;
    canonicalSource?: string;
    cardsAreInserts?: boolean;
  };
}

const GROUPS: MergeGroup[] = [
  {
    label: '1992 Masterpieces',
    sourceSubsetSlugs: [
      '1992-skybox-marvel-masterpieces',
      'marvel-1992-masterpieces--marvel-1992-masterpieces--base',
    ],
    targetMainSlug: '1992-skybox-marvel-masterpieces',
    retireMainSlug: 'marvel-1992-masterpieces',
  },
  {
    label: '1993 Masterpieces',
    sourceSubsetSlugs: [
      '1993-skybox-marvel-masterpieces',
      'marvel-1993-masterpieces-marvel-1993-masterpieces-base',
    ],
    targetMainSlug: '1993-skybox-marvel-masterpieces',
    retireMainSlug: 'marvel-1993-masterpieces',
  },
  {
    label: '1994 Hildebrandt',
    sourceSubsetSlugs: ['1994-fleer-marvel-masterpieces-hildebrandt-brothers'],
    targetMainSlug: '1994-fleer-marvel-masterpieces-hildebrandt-brothers',
    numberRules: [
      {
        re: /^(\d+) of 10$/i,
        targetSubsetSlug: '1994-1994-fleer-marvel-masterpieces-hildebrandt-brothers-gold-holofoils',
      },
    ],
  },
  {
    label: '1995 Fleer Masterpieces',
    sourceSubsetSlugs: ['1995-fleer-marvel-masterpieces'],
    targetMainSlug: '1995-fleer-marvel-masterpieces',
    numberRules: [
      { re: /^(\d+) of 22$/i, targetSubsetSlug: '1995-1995-fleer-marvel-masterpieces-canvas' },
      { re: /^(\d+)\/8$/, targetSubsetSlug: '1995-1995-fleer-marvel-masterpieces-holoflash' },
    ],
  },
  {
    label: '2023 UD Platinum base',
    sourceSubsetSlugs: ['2023-upper-deck-marvel-platinum--2023-upper-deck-marvel-platinum--base'],
    targetSubsetSlugs: ['2023-2023-upper-deck-marvel-platinum-base'],
    numberOnlyFallback: true,
  },
  {
    label: '2023 What If 1990 Marvel Universe',
    sourceSubsetSlugs: ['2023-upper-deck-marvel-what-if-1990-marvel-universe'],
    targetSubsetSlugs: ['2023-2023-upper-deck-marvel-what-if-1990-marvel-universe'],
  },
];

const PLATINUM_MAIN_SLUG = '2023-upper-deck-marvel-platinum';
const FLAIR_POWERBLAST_SOURCE_SLUG = '1994-1994-flair-marvel-annual-flair-marvel-universe-powerblast';
const FLAIR_POWERBLAST_TARGET_SLUG = '1994-flair-marvel-annual-flair-marvel-universe-powerblast';
// The 18 identities in Marvel_Cards_with_Images.csv, not inferred from the
// legacy source (which contains two additional, wrongly numbered duplicates).
const FLAIR_POWERBLAST_CHECKLIST = [
  'Cable', 'Cyclops', 'Iron Man', 'Magneto', 'Phoenix', 'Storm',
  'Venom', 'Wolverine', 'Ghost Rider', 'Punisher', 'Captain America',
  'Gambit', 'Thor', 'Silver Surfer', 'Spider-Man', 'Deadpool',
  'Invisible Woman', 'Dr. Doom',
] as const;
const PLATINUM_BASE_SLUG = '2023-2023-upper-deck-marvel-platinum-base';
const EMPTY_ORPHAN_SLUG = '2020-upper-deck-marvel-avengers-endgame-captain-marvel';
const LOST_MARVEL_SOURCE_SLUG = '1994-1994-flair-marvel-annual-base';
const LOST_MARVEL_TARGET_SLUG = '1992-1992-skybox-marvel-masterpieces-lost-marvel-bonus-cards';
const LOST_MARVEL_CARDS = new Map([
  ['LM-1', 'scarletwitch'],
  ['LM-2', 'feral'],
  ['LM-3', 'deathbird'],
  ['LM-4', 'typhoidmary'],
  ['LM-5', 'jubilee'],
]);
const FLAIR_2023_BASE_SLUG = '2023-2023-flair-marvel-base';
const FLAIR_2023_CARVED_SLUG = '2023-2023-flair-marvel-carved';
const FLAIR_2023_FLAIRIUM_SLUG = '2023-2023-flair-marvel-flairium';
const FLAIR_2023_EXPECTED_COUNTS = {
  base: 90,
  carved: 24,
  flarium: 60,
} as const;
const FLAIR_2023_NAME_EXCEPTION = {
  number: 'FT53',
  sourceName: 'bucky',
  targetName: 'buckybarnes',
} as const;
const LENTICULAR_2024_SLUG = '2024-2024-upper-deck-marvel-masterpieces-92-platinum-lenticular';
const LENTICULAR_2024_NAME = "2024 Upper Deck Marvel Masterpieces '92 Platinum - Lenticular";
const LENTICULAR_2024_PARENT_SLUG = '2024-upper-deck-marvel-masterpieces-92-platinum';
const LENTICULAR_2024_EXPECTED_CARDS = 100;
const HILDEBRANDT_BASE_SLUG = '1994-1994-fleer-marvel-masterpieces-hildebrandt-brothers-base';
const HILDEBRANDT_GOLD_FOIL_SLUG = '1994-1994-fleer-marvel-masterpieces-hildebrandt-brothers-gold-foil-signature';
const HILDEBRANDT_POWERBLAST_SLUG = '1994-1994-fleer-marvel-masterpieces-hildebrandt-brothers-powerblast';
const PLATINUM_EXACT_DUPLICATE_SLUGS = [
  '2023-upper-deck-marvel-platinum-1962',
  '2023-upper-deck-marvel-platinum-1963',
] as const;

async function refCount(tx: Tx, cardId: number): Promise<number> {
  const r: any = await tx.execute(sql`
    SELECT (SELECT count(*) FROM user_collections WHERE card_id = ${cardId})
         + (SELECT count(*) FROM user_wishlists WHERE card_id = ${cardId})
         + (SELECT count(*) FROM pc_binder_cards WHERE card_id = ${cardId})
         + (SELECT count(*) FROM listings WHERE card_id = ${cardId})
         + (SELECT count(*) FROM xp_events WHERE card_id = ${cardId})
         + (SELECT count(*) FROM pending_card_images WHERE card_id = ${cardId})
         + (SELECT count(*) FROM scan_uploads WHERE top_match_card_id = ${cardId})
     + (SELECT count(*) FROM scan_feedback WHERE selected_card_id = ${cardId})
     + (SELECT count(*) FROM feed_events
        WHERE related_type = 'card' AND related_id = ${cardId}) AS n`);
  return Number(r.rows?.[0]?.n ?? 0);
}

function pickUnique(cands: CardRow[]): CardRow | null {
  return cands.length === 1 ? cands[0] : null;
}

/**
 * Choose a survivor when several target subsets share the same checklist
 * (e.g. Base + Jusko Signed Parallel): prefer the "- Base" subset, then any
 * subset that isn't a parallel/promo/autograph-style insert.
 */
function pickPreferred(cands: CardRow[], subsetById: Map<number, typeof cardSets.$inferSelect>): CardRow | null {
  if (cands.length === 1) return cands[0];
  if (cands.length === 0) return null;
  const inBase = cands.filter((c) => /\s-\s*base\s*$/i.test(subsetById.get(c.setId)?.name ?? ''));
  if (inBase.length === 1) return inBase[0];
  const nonParallel = cands.filter(
    (c) => !/parallel|promo|autograph|signed|sketch|foil|holo/i.test(subsetById.get(c.setId)?.name ?? ''),
  );
  if (nonParallel.length === 1) return nonParallel[0];
  return null;
}

/**
 * Set-based equivalent of dataQualityAudit's transferReferencesAndArchive for
 * a batch of (dup -> survivor) pairs already loaded into the merge_pairs temp
 * table. Handles multiple dups mapping to one survivor, and users who own
 * several dups of the same survivor, without violating unique constraints.
 */
async function applyPairBatch(
  tx: Tx,
  archiveReason: string,
  imageTransferMode: ImageTransferMode,
  preserveCollectionMetadata: boolean,
  retainArchivedPriceCache: boolean,
): Promise<void> {
  // --- user_collections (unique user_id+card_id; quantities merge) ---
  // Only PowerBlast opts in. Never place absorbed private metadata in survivor
  // notes: listings can expose those notes. Audit each row about to be deleted
  // in the admin-only ledger; leave all survivor scalar metadata unchanged.
  if (preserveCollectionMetadata) {
    await tx.execute(sql`
      INSERT INTO admin_audit_logs (action_type, entity_type, entity_id, notes)
      SELECT 'legacy_powerblast_collection_fold', 'user_collection', d.id,
        jsonb_build_object(
          'ownerId', d.user_id, 'survivorCollectionId', s.id,
          'survivorCardId', p.surv_id, 'absorbedRow', to_jsonb(d)
        )::text
      FROM user_collections d JOIN merge_pairs p ON d.card_id = p.dup_id
      JOIN user_collections s ON s.user_id = d.user_id AND s.card_id = p.surv_id`);
  }
  await tx.execute(sql`
    UPDATE user_collections uc SET quantity = uc.quantity + agg.q
    FROM (SELECT d.user_id, p.surv_id, sum(d.quantity) q
          FROM user_collections d JOIN merge_pairs p ON d.card_id = p.dup_id
          WHERE EXISTS (SELECT 1 FROM user_collections s WHERE s.user_id = d.user_id AND s.card_id = p.surv_id)
          GROUP BY 1, 2) agg
    WHERE uc.user_id = agg.user_id AND uc.card_id = agg.surv_id`);
  // listings.user_collection_id is a required FK — repoint any listing that
  // references a dup collection row onto the surviving collection row BEFORE
  // that dup row is deleted.
  await tx.execute(sql`
    UPDATE listings l SET user_collection_id = s.id
    FROM user_collections d
    JOIN merge_pairs p ON d.card_id = p.dup_id
    JOIN user_collections s ON s.user_id = d.user_id AND s.card_id = p.surv_id
    WHERE l.user_collection_id = d.id`);
  await tx.execute(sql`
    DELETE FROM user_collections d USING merge_pairs p
    WHERE d.card_id = p.dup_id
      AND EXISTS (SELECT 1 FROM user_collections s WHERE s.user_id = d.user_id AND s.card_id = p.surv_id)`);
  // Fold multiple remaining dup rows per (user, survivor) into one keeper row
  if (preserveCollectionMetadata) {
    await tx.execute(sql`
      WITH ranked AS (
        SELECT d.*, p.surv_id,
          row_number() OVER (PARTITION BY d.user_id, p.surv_id ORDER BY d.id) rn,
          first_value(d.id) OVER (PARTITION BY d.user_id, p.surv_id ORDER BY d.id) keeper_id
        FROM user_collections d JOIN merge_pairs p ON d.card_id = p.dup_id
      )
      INSERT INTO admin_audit_logs (action_type, entity_type, entity_id, notes)
      SELECT 'legacy_powerblast_collection_fold', 'user_collection', r.id,
        jsonb_build_object(
          'ownerId', r.user_id, 'survivorCollectionId', r.keeper_id,
          'survivorCardId', r.surv_id,
          'absorbedRow', to_jsonb(r) - 'rn' - 'keeper_id' - 'surv_id'
        )::text
      FROM ranked r WHERE r.rn > 1`);
  }
  await tx.execute(sql`
    WITH ranked AS (
      SELECT d.id, d.user_id, d.quantity, p.surv_id,
             row_number() OVER (PARTITION BY d.user_id, p.surv_id ORDER BY d.id) rn
      FROM user_collections d JOIN merge_pairs p ON d.card_id = p.dup_id)
    UPDATE user_collections k SET quantity = k.quantity + x.extra
    FROM ranked r1
    JOIN (SELECT user_id, surv_id, sum(quantity) extra FROM ranked WHERE rn > 1 GROUP BY 1, 2) x
      ON x.user_id = r1.user_id AND x.surv_id = r1.surv_id AND r1.rn = 1
    WHERE k.id = r1.id`);
  await tx.execute(sql`
    WITH ranked AS (
      SELECT d.id, d.user_id, p.surv_id,
             row_number() OVER (PARTITION BY d.user_id, p.surv_id ORDER BY d.id) rn,
             first_value(d.id) OVER (PARTITION BY d.user_id, p.surv_id ORDER BY d.id) keeper_id
      FROM user_collections d JOIN merge_pairs p ON d.card_id = p.dup_id)
    UPDATE listings l SET user_collection_id = r.keeper_id
    FROM ranked r WHERE r.rn > 1 AND l.user_collection_id = r.id`);
  await tx.execute(sql`
    WITH ranked AS (
      SELECT d.id, row_number() OVER (PARTITION BY d.user_id, p.surv_id ORDER BY d.id) rn
      FROM user_collections d JOIN merge_pairs p ON d.card_id = p.dup_id)
    DELETE FROM user_collections k USING ranked r WHERE k.id = r.id AND r.rn > 1`);
  await tx.execute(sql`
    UPDATE user_collections d SET card_id = p.surv_id FROM merge_pairs p WHERE d.card_id = p.dup_id`);

  // --- user_wishlists (unique user_id+card_id; dups dropped) ---
  await tx.execute(sql`
    DELETE FROM user_wishlists d USING merge_pairs p
    WHERE d.card_id = p.dup_id
      AND EXISTS (SELECT 1 FROM user_wishlists s WHERE s.user_id = d.user_id AND s.card_id = p.surv_id)`);
  await tx.execute(sql`
    WITH ranked AS (
      SELECT d.id, row_number() OVER (PARTITION BY d.user_id, p.surv_id ORDER BY d.id) rn
      FROM user_wishlists d JOIN merge_pairs p ON d.card_id = p.dup_id)
    DELETE FROM user_wishlists k USING ranked r WHERE k.id = r.id AND r.rn > 1`);
  await tx.execute(sql`
    UPDATE user_wishlists d SET card_id = p.surv_id FROM merge_pairs p WHERE d.card_id = p.dup_id`);

  // --- pc_binder_cards (unique binder_id+card_id; dups dropped) ---
  await tx.execute(sql`
    DELETE FROM pc_binder_cards d USING merge_pairs p
    WHERE d.card_id = p.dup_id
      AND EXISTS (SELECT 1 FROM pc_binder_cards s WHERE s.binder_id = d.binder_id AND s.card_id = p.surv_id)`);
  await tx.execute(sql`
    WITH ranked AS (
      SELECT d.id, row_number() OVER (PARTITION BY d.binder_id, p.surv_id ORDER BY d.id) rn
      FROM pc_binder_cards d JOIN merge_pairs p ON d.card_id = p.dup_id)
    DELETE FROM pc_binder_cards k USING ranked r WHERE k.id = r.id AND r.rn > 1`);
  await tx.execute(sql`
    UPDATE pc_binder_cards d SET card_id = p.surv_id FROM merge_pairs p WHERE d.card_id = p.dup_id`);

  // --- other references: straight repoint / cleanup ---
  await tx.execute(sql`UPDATE pending_card_images d SET card_id = p.surv_id FROM merge_pairs p WHERE d.card_id = p.dup_id`);
  await tx.execute(sql`UPDATE listings d SET card_id = p.surv_id FROM merge_pairs p WHERE d.card_id = p.dup_id`);
  // xp_events has a unique (user_id, event_type, card_id) anti-farming index:
  // drop dup-side events that would collide, then repoint the rest.
  await tx.execute(sql`
    DELETE FROM xp_events d USING merge_pairs p
    WHERE d.card_id = p.dup_id
      AND EXISTS (SELECT 1 FROM xp_events s
                  WHERE s.user_id = d.user_id AND s.event_type = d.event_type AND s.card_id = p.surv_id)`);
  await tx.execute(sql`
    WITH ranked AS (
      SELECT d.id, row_number() OVER (PARTITION BY d.user_id, d.event_type, p.surv_id ORDER BY d.id) rn
      FROM xp_events d JOIN merge_pairs p ON d.card_id = p.dup_id)
    DELETE FROM xp_events k USING ranked r WHERE k.id = r.id AND r.rn > 1`);
  await tx.execute(sql`UPDATE xp_events d SET card_id = p.surv_id FROM merge_pairs p WHERE d.card_id = p.dup_id`);
  await tx.execute(sql`UPDATE scan_uploads d SET top_match_card_id = p.surv_id FROM merge_pairs p WHERE d.top_match_card_id = p.dup_id`);
  await tx.execute(sql`UPDATE scan_feedback d SET selected_card_id = p.surv_id FROM merge_pairs p WHERE d.selected_card_id = p.dup_id`);
  await tx.execute(sql`
    UPDATE feed_events d SET related_id = p.surv_id
    FROM merge_pairs p
    WHERE d.related_type = 'card' AND d.related_id = p.dup_id`);
  if (!retainArchivedPriceCache) await tx.execute(sql`DELETE FROM card_price_cache d USING merge_pairs p WHERE d.card_id = p.dup_id`);

  // Carry over images when the survivor is missing them. Most legacy merges
  // also prefer a curated duplicate image over a non-curated survivor image,
  // but selected-card relocations can explicitly preserve every existing
  // target image by requesting missing-only transfer.
  const curated = (col: string) => sql.raw(protectedImageSql(col));
  const frontCanReplace = imageTransferMode === 'missing-only'
    ? sql`NULLIF(s.front_image_url, '') IS NULL`
    : sql`(s.front_image_url IS NULL
        OR (${curated('d.front_image_url')} AND NOT ${curated('s.front_image_url')}))`;
  const backCanReplace = imageTransferMode === 'missing-only'
    ? sql`NULLIF(s.back_image_url, '') IS NULL`
    : sql`(s.back_image_url IS NULL
        OR (${curated('d.back_image_url')} AND NOT ${curated('s.back_image_url')}))`;
  if (imageTransferMode !== 'reviewed-separately') await tx.execute(sql`
    UPDATE cards s SET front_image_url = d.front_image_url
    FROM merge_pairs p JOIN cards d ON d.id = p.dup_id
    WHERE s.id = p.surv_id AND NULLIF(d.front_image_url, '') IS NOT NULL
      AND ${frontCanReplace}`);
  if (imageTransferMode !== 'reviewed-separately') await tx.execute(sql`
    UPDATE cards s SET back_image_url = d.back_image_url
    FROM merge_pairs p JOIN cards d ON d.id = p.dup_id
    WHERE s.id = p.surv_id AND NULLIF(d.back_image_url, '') IS NOT NULL
      AND ${backCanReplace}`);

  // Soft-archive the duplicates (never hard-delete)
  await tx.execute(sql`
    UPDATE cards c SET archived_at = now(),
      archive_reason = ${archiveReason} || ' (merged into card ' || p.surv_id || ')'
    FROM merge_pairs p WHERE c.id = p.dup_id AND c.archived_at IS NULL`);
}

export async function applyCardMergePairs(
  tx: Tx,
  pairs: Array<{ dup: number; surv: number }>,
  archiveReason: string,
  options: { imageTransferMode?: ImageTransferMode; preserveCollectionMetadata?: boolean; retainArchivedPriceCache?: boolean } = {},
): Promise<void> {
  if (pairs.length === 0) return;

  await tx.execute(sql`
    CREATE TEMP TABLE IF NOT EXISTS merge_pairs (
      dup_id integer PRIMARY KEY,
      surv_id integer NOT NULL
    ) ON COMMIT DROP`);
  await tx.execute(sql`TRUNCATE merge_pairs`);
  for (let i = 0; i < pairs.length; i += 500) {
    const chunk = pairs.slice(i, i + 500);
    await tx.execute(sql`
      INSERT INTO merge_pairs (dup_id, surv_id)
      VALUES ${sql.join(chunk.map((pair) => sql`(${pair.dup}, ${pair.surv})`), sql`, `)}`);
  }
  await applyPairBatch(tx, archiveReason, options.imageTransferMode ?? 'prefer-curated',
    options.preserveCollectionMetadata ?? false, options.retainArchivedPriceCache ?? false);
}

/**
 * Strict PowerBlast-only remediation. The archived source is deliberately
 * included: old runs may have retired it without repointing newer references.
 * Can be called with a caller-owned transaction (e.g. rollback fixtures), or
 * without one to run in its own advisory-locked transaction.
 */
export async function repair1994FlairPowerBlast(tx?: Tx): Promise<void> {
  if (!tx) {
    await db.transaction(async (transaction) => {
      await repair1994FlairPowerBlast(transaction);
    });
    return;
  }

  const label = '1994 Flair PowerBlast';
  // The caller-owned transaction must obey the same lock protocol as the
  // standalone entry point and startup integration. Block concurrent inserts
  // into reference tables until the transfer and terminal check commit.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('merge_duplicate_legacy_sets'))`);
  await tx.execute(sql`
    LOCK TABLE user_collections, user_wishlists, pc_binder_cards,
      listings, pending_card_images, xp_events,
      scan_uploads, scan_feedback, feed_events, card_price_cache
    IN SHARE ROW EXCLUSIVE MODE`);
  await tx.execute(sql`
    SELECT id FROM card_sets
    WHERE slug IN (${FLAIR_POWERBLAST_SOURCE_SLUG}, ${FLAIR_POWERBLAST_TARGET_SLUG})
    ORDER BY id FOR UPDATE`);
  const [source] = await tx.select().from(cardSets)
    .where(eq(cardSets.slug, FLAIR_POWERBLAST_SOURCE_SLUG));
  const [target] = await tx.select().from(cardSets)
    .where(eq(cardSets.slug, FLAIR_POWERBLAST_TARGET_SLUG));
  if (!source || !target || source.id === target.id || !target.isActive || target.archivedAt) {
    throw new Error(`${label}: source and active canonical target must both resolve by slug`);
  }
  await tx.execute(sql`
    SELECT id FROM cards WHERE set_id IN (${source.id}, ${target.id})
    ORDER BY id FOR UPDATE`);
  const sourceCards = await tx.select().from(cards).where(eq(cards.setId, source.id));
  const targetCards = await tx.select().from(cards)
    .where(and(eq(cards.setId, target.id), isNull(cards.archivedAt)));
  if (sourceCards.length !== 20) {
    throw new Error(`${label}: expected exactly 20 source rows, found ${sourceCards.length}`);
  }
  if (targetCards.length !== FLAIR_POWERBLAST_CHECKLIST.length) {
    throw new Error(`${label}: expected exactly 18 active canonical rows, found ${targetCards.length}`);
  }
  const targetByNumber = new Map<string, CardRow>();
  for (const card of targetCards) {
    const number = card.cardNumber.trim();
    if (!/^(?:[1-9]|1[0-8])$/.test(number) || targetByNumber.has(number)) {
      throw new Error(`${label}: invalid or duplicate canonical number "${card.cardNumber}"`);
    }
    if (normName(card.name) !== normName(FLAIR_POWERBLAST_CHECKLIST[Number(number) - 1])) {
      throw new Error(`${label}: unexpected canonical identity #${number} ${card.name}`);
    }
    targetByNumber.set(number, card);
  }
  for (let n = 1; n <= 18; n++) {
    if (!targetByNumber.has(String(n))) throw new Error(`${label}: missing canonical #${n}`);
  }
  const seenRegular = new Set<string>();
  const seenExtras = new Set<string>();
  const pairs: Array<{ dup: number; surv: number }> = [];
  for (const card of sourceCards) {
    const number = card.cardNumber.trim();
    const name = normName(card.name);
    let survivor = targetByNumber.get(number);
    // These are the ONLY permitted bad-number exceptions; no generic
    // name-only fallback can silently swallow a foreign source identity.
    const exception = number === '2' && name === 'punisher' ? '10'
      : number === '6' && name === 'spiderman' ? '15' : null;
    if (exception) {
      if (seenExtras.has(exception)) throw new Error(`${label}: repeated extra #${number} ${card.name}`);
      seenExtras.add(exception);
      survivor = targetByNumber.get(exception);
    } else {
      if (!survivor || seenRegular.has(number) || normName(survivor.name) !== name) {
        throw new Error(`${label}: unexpected source identity #${number} ${card.name}`);
      }
      seenRegular.add(number);
    }
    pairs.push({ dup: card.id, surv: survivor!.id });
  }
  if (seenRegular.size !== 18 || seenExtras.size !== 2) {
    throw new Error(`${label}: expected all 18 regular identities and both bad-number exceptions`);
  }

  const actionable: typeof pairs = [];
  for (let i = 0; i < sourceCards.length; i++) {
    if (!sourceCards[i].archivedAt || await refCount(tx, sourceCards[i].id) > 0) {
      actionable.push(pairs[i]);
    }
  }
  if (actionable.length) {
    await applyCardMergePairs(tx, actionable, `Legacy duplicate set merged (${label})`,
      { imageTransferMode: 'missing-only', preserveCollectionMetadata: true });
    for (const pair of actionable) {
      const card = sourceCards.find((row) => row.id === pair.dup)!;
      await tx.insert(adminAuditLogs).values({
        actionType: 'legacy_powerblast_card_merge',
        entityType: 'card',
        entityId: pair.dup,
        entityName: card.name,
        notes: JSON.stringify({ sourceSlug: source.slug, targetSlug: target.slug,
          sourceNumber: card.cardNumber, survivorId: pair.surv, previouslyArchived: !!card.archivedAt }),
      });
    }
  }

  if (source.isActive || source.isCanonical || !source.archivedAt) {
    await tx.update(cardSets).set({
      isActive: false, isCanonical: false, archivedAt: source.archivedAt ?? new Date(),
    }).where(eq(cardSets.id, source.id));
  }
  if (!target.isCanonical || !target.isInsertSubset || target.canonicalSource !== 'manual_verified'
    || target.totalCards !== 18) {
    await tx.update(cardSets).set({
      isCanonical: true, isInsertSubset: true, canonicalSource: 'manual_verified', totalCards: 18,
    }).where(eq(cardSets.id, target.id));
  }
  await tx.update(cards).set({ isInsert: true })
    .where(and(eq(cards.setId, target.id), isNull(cards.archivedAt),
      sql`${cards.isInsert} IS DISTINCT FROM TRUE`));

  const [finalSource] = await tx.select().from(cardSets).where(eq(cardSets.id, source.id));
  const [finalTarget] = await tx.select().from(cardSets).where(eq(cardSets.id, target.id));
  const finalSourceCards = await tx.select().from(cards).where(eq(cards.setId, source.id));
  const finalTargets = await tx.select().from(cards)
    .where(and(eq(cards.setId, target.id), isNull(cards.archivedAt)));
  if (finalSource!.isActive || finalSource!.isCanonical || !finalSource!.archivedAt
    || !finalTarget!.isActive || finalTarget!.archivedAt || !finalTarget!.isCanonical || !finalTarget!.isInsertSubset
    || finalTarget!.canonicalSource !== 'manual_verified' || finalTarget!.totalCards !== 18
    || finalTargets.length !== 18 || finalTargets.some((card) => !card.isInsert)
    || finalSourceCards.some((card) => !card.archivedAt)) {
    throw new Error(`${label}: terminal metadata or archive validation failed`);
  }
  for (const card of finalSourceCards) {
    if (await refCount(tx, card.id) !== 0) {
      throw new Error(`${label}: residual reference to source card ${card.id}`);
    }
  }
}

export async function mergeExactLenDuplicateRows(
  tx: Tx,
  subset: CardSetRow,
  expectedCount: number,
  label: string,
): Promise<{ merged: number; frontImagesCopied: number; backImagesCopied: number }> {
  const activeCards = await tx.select().from(cards).where(and(
    eq(cards.setId, subset.id),
    isNull(cards.archivedAt),
  ));
  const lenCards = activeCards.filter((card) => /LEN$/i.test(card.name.trim()));
  if (lenCards.length === 0) {
    const malformedLenNames = activeCards.filter((card) => normName(card.name).endsWith('len'));
    if (malformedLenNames.length > 0) {
      throw new Error(`${label}: malformed LEN suffix remains in terminal checklist`);
    }
    if (activeCards.length !== expectedCount) {
      throw new Error(
        `${label}: terminal checklist expected ${expectedCount} active regular cards, found ${activeCards.length}`,
      );
    }
    assertExactPrefixedCardNumbers(
      `${label} terminal cards`,
      activeCards.map((card) => card.cardNumber),
      '',
      expectedCount,
    );
    if (subset.totalCards !== expectedCount) {
      await tx.update(cardSets)
        .set({ totalCards: expectedCount })
        .where(eq(cardSets.id, subset.id));
    }
    return { merged: 0, frontImagesCopied: 0, backImagesCopied: 0 };
  }

  const pairs = buildExactLenDuplicatePairs(label, activeCards, expectedCount);
  const cardById = new Map(activeCards.map((card) => [card.id, card]));
  let frontImagesCopied = 0;
  let backImagesCopied = 0;
  for (const pair of pairs) {
    const duplicate = cardById.get(pair.dup)!;
    const survivor = cardById.get(pair.surv)!;
    if (duplicate.frontImageUrl && !survivor.frontImageUrl) frontImagesCopied++;
    if (duplicate.backImageUrl && !survivor.backImageUrl) backImagesCopied++;
  }

  await applyCardMergePairs(
    tx,
    pairs,
    `Erroneous ${label} LEN duplicate merged into matching regular card`,
    { imageTransferMode: 'missing-only' },
  );
  const remaining: any = await tx.execute(sql`
    SELECT count(*)::int AS count
    FROM cards
    WHERE set_id = ${subset.id} AND archived_at IS NULL`);
  if (Number(remaining.rows?.[0]?.count ?? -1) !== expectedCount) {
    throw new Error(`${label}: merge did not leave exactly ${expectedCount} active cards`);
  }
  await tx.update(cardSets)
    .set({ totalCards: expectedCount })
    .where(eq(cardSets.id, subset.id));

  return { merged: pairs.length, frontImagesCopied, backImagesCopied };
}

async function repair1994HildebrandtCollisions(tx: Tx): Promise<void> {
  const subsets = await tx.select().from(cardSets).where(inArray(cardSets.slug, [
    HILDEBRANDT_BASE_SLUG,
    HILDEBRANDT_GOLD_FOIL_SLUG,
    HILDEBRANDT_POWERBLAST_SLUG,
  ]));
  const subsetBySlug = new Map(subsets.map((subset) => [subset.slug, subset]));
  const base = subsetBySlug.get(HILDEBRANDT_BASE_SLUG);
  const goldFoil = subsetBySlug.get(HILDEBRANDT_GOLD_FOIL_SLUG);
  const powerBlast = subsetBySlug.get(HILDEBRANDT_POWERBLAST_SLUG);
  if (!base || !goldFoil || !powerBlast) {
    throw new Error('1994 Hildebrandt repair: expected Base, Gold Foil Signature, and PowerBlast subsets');
  }

  const activeCards = await tx.select().from(cards).where(and(
    inArray(cards.setId, [base.id, goldFoil.id, powerBlast.id]),
    isNull(cards.archivedAt),
  ));

  const powerBlastPairs = buildHildebrandtPowerBlastPairs(
    activeCards.filter((card) => card.setId === powerBlast.id),
  );
  await applyCardMergePairs(
    tx,
    powerBlastPairs,
    '1994 Hildebrandt PowerBlast duplicate checklist',
    { imageTransferMode: 'missing-only' },
  );

  const base138 = activeCards.filter(
    (card) => card.setId === base.id && normCardNumber(card.cardNumber) === '138',
  );
  const misplacedWreckers = base138.filter(
    (card) => normName(card.name).includes('wreckergoldfoilsignature'),
  );
  if (base138.length > 1 && misplacedWreckers.length !== base138.length - 1) {
    throw new Error(
      `1994 Hildebrandt repair: Base #138 has ${base138.length} rows but `
      + `${misplacedWreckers.length} recognizable misplaced Gold Foil row(s)`,
    );
  }
  if (misplacedWreckers.length > 1) {
    throw new Error('1994 Hildebrandt repair: multiple misplaced Gold Foil Wrecker rows');
  }

  let movedWrecker = false;
  const misplacedWrecker = misplacedWreckers[0];
  if (misplacedWrecker) {
    const goldFoil138 = activeCards.filter(
      (card) => card.setId === goldFoil.id && normCardNumber(card.cardNumber) === '138',
    );
    if (goldFoil138.length > 1) {
      throw new Error('1994 Hildebrandt repair: multiple Gold Foil Signature #138 targets');
    }
    if (goldFoil138.length === 1) {
      await applyCardMergePairs(
        tx,
        [{ dup: misplacedWrecker.id, surv: goldFoil138[0].id }],
        '1994 Hildebrandt misplaced Gold Foil Wrecker',
        { imageTransferMode: 'missing-only' },
      );
    } else {
      await tx.update(cards).set({
        setId: goldFoil.id,
        name: 'Wrecker',
        variation: null,
      }).where(eq(cards.id, misplacedWrecker.id));
    }
    movedWrecker = true;
  }

  if (powerBlastPairs.length > 0 || movedWrecker) {
    await tx.execute(sql`
      UPDATE card_sets cs
      SET total_cards = (
        SELECT count(*)::integer FROM cards c
        WHERE c.set_id = cs.id AND c.archived_at IS NULL
      )
      WHERE cs.id IN (${base.id}, ${goldFoil.id}, ${powerBlast.id})`);
    console.log(
      `${LOG} 1994 Hildebrandt: merged ${powerBlastPairs.length} PowerBlast row(s); `
      + `Gold Foil Wrecker ${movedWrecker ? 'relocated' : 'already correct'}`,
    );
  }
}

async function repair2023PlatinumExactDuplicates(tx: Tx): Promise<void> {
  const subsets = await tx.select().from(cardSets).where(
    inArray(cardSets.slug, [...PLATINUM_EXACT_DUPLICATE_SLUGS]),
  );
  let merged = 0;
  for (const subset of subsets) {
    const activeCards = await tx.select().from(cards).where(and(
      eq(cards.setId, subset.id),
      isNull(cards.archivedAt),
    ));
    const pairs = buildExactDuplicateCardPairs(activeCards);
    if (pairs.length === 0) continue;
    await applyCardMergePairs(
      tx,
      pairs,
      '2023 Marvel Platinum exact duplicate card',
      { imageTransferMode: 'missing-only' },
    );
    await tx.execute(sql`
      UPDATE card_sets
      SET total_cards = (
        SELECT count(*)::integer FROM cards
        WHERE set_id = ${subset.id} AND archived_at IS NULL
      )
      WHERE id = ${subset.id}`);
    merged += pairs.length;
  }
  if (merged > 0) {
    console.log(`${LOG} 2023 Marvel Platinum: merged ${merged} exact duplicate card row(s)`);
  }
}

async function mergeGroup(tx: Tx, group: MergeGroup): Promise<void> {
  const sources = await tx.select().from(cardSets).where(
    and(inArray(cardSets.slug, group.sourceSubsetSlugs), eq(cardSets.isActive, true)),
  );
  if (sources.length === 0) {
    console.log(`${LOG} ${group.label}: sources already retired — skipping`);
    return;
  }

  // Resolve target subsets
  let targetSubsets: (typeof cardSets.$inferSelect)[] = [];
  if (group.targetMainSlug) {
    const [main] = await tx.select().from(mainSets).where(eq(mainSets.slug, group.targetMainSlug));
    if (!main) throw new Error(`${group.label}: target main set slug "${group.targetMainSlug}" not found`);
    const sourceIds = new Set(sources.map((s) => s.id));
    targetSubsets = (await tx.select().from(cardSets)
      .where(and(eq(cardSets.mainSetId, main.id), eq(cardSets.isActive, true))))
      .filter((s) => !sourceIds.has(s.id));
  }
  if (group.targetSubsetSlugs?.length) {
    const extra = await tx.select().from(cardSets).where(
      and(inArray(cardSets.slug, group.targetSubsetSlugs), eq(cardSets.isActive, true)),
    );
    if (extra.length !== group.targetSubsetSlugs.length) {
      throw new Error(`${group.label}: some explicit target subsets missing/inactive`);
    }
    targetSubsets = targetSubsets.concat(extra);
  }
  if (targetSubsets.length === 0) throw new Error(`${group.label}: no target subsets resolved`);

  const targetIds = targetSubsets.map((s) => s.id);
  const subsetById = new Map(targetSubsets.map((s) => [s.id, s]));
  const subsetIdBySlug = new Map(targetSubsets.map((s) => [s.slug, s.id]));
  const targetCards = await tx.select().from(cards)
    .where(and(inArray(cards.setId, targetIds), isNull(cards.archivedAt)));

  // Index: num -> cards, and (num|normName) -> cards
  const byNum = new Map<string, CardRow[]>();
  const byNumName = new Map<string, CardRow[]>();
  const byName = new Map<string, CardRow[]>();

  let moved = 0, archivedUnref = 0;
  const pairs: Array<{ dup: number; surv: number }> = [];

  // The canonical subsets themselves occasionally contain identical twin
  // rows (same subset + number + normalized name). Fold twins into one
  // survivor (prefer a curated image, then any image, then the most recently
  // updated, then lowest id) so matching is unambiguous, the canonical set
  // comes out clean, and curated images are never discarded.
  const twinGroups = new Map<string, CardRow[]>();
  for (const c of targetCards) {
    const k = `${c.setId}|${(c.cardNumber ?? '').trim()}|${normName(c.name)}|${normName(c.variation ?? '')}`;
    (twinGroups.get(k) ?? twinGroups.set(k, []).get(k)!).push(c);
  }
  const dedupedTargets: CardRow[] = [];
  for (const grp of twinGroups.values()) {
    grp.sort((a, b) =>
      (isCuratedImage(b.frontImageUrl) ? 1 : 0) - (isCuratedImage(a.frontImageUrl) ? 1 : 0) ||
      (b.frontImageUrl ? 1 : 0) - (a.frontImageUrl ? 1 : 0) ||
      (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0) ||
      a.id - b.id);
    dedupedTargets.push(grp[0]);
    for (const twin of grp.slice(1)) {
      pairs.push({ dup: twin.id, surv: grp[0].id });
      moved++;
    }
  }

  for (const c of dedupedTargets) {
    const num = (c.cardNumber ?? '').trim();
    (byNum.get(num) ?? byNum.set(num, []).get(num)!).push(c);
    const normalizedName = normName(c.name);
    const k = `${num}|${normalizedName}`;
    (byNumName.get(k) ?? byNumName.set(k, []).get(k)!).push(c);
    (byName.get(normalizedName) ?? byName.set(normalizedName, []).get(normalizedName)!).push(c);
  }
  for (const src of sources) {
    const srcCards = await tx.select().from(cards)
      .where(and(eq(cards.setId, src.id), isNull(cards.archivedAt)));
    for (const card of srcCards) {
      const num = (card.cardNumber ?? '').trim();
      const nm = normName(card.name);

      // Tier 1: exact number + normalized name
      let survivor = pickPreferred(byNumName.get(`${num}|${nm}`) ?? [], subsetById);
      // Tier 2: aliased name
      if (!survivor && NAME_ALIASES[nm]) {
        survivor = pickPreferred(byNumName.get(`${num}|${NAME_ALIASES[nm]}`) ?? [], subsetById);
      }
      // Tier 3: number rewrite rules into a specific subset
      if (!survivor && group.numberRules) {
        for (const rule of group.numberRules) {
          const m = num.match(rule.re);
          if (!m) continue;
          const subsetId = subsetIdBySlug.get(rule.targetSubsetSlug);
          if (!subsetId) throw new Error(`${group.label}: rule subset ${rule.targetSubsetSlug} not in targets`);
          const inSubset = (byNum.get(m[1]) ?? []).filter((c) => c.setId === subsetId);
          survivor = pickUnique(inSubset.filter((c) => {
            const tn = normName(c.name);
            return tn === nm || tn === NAME_ALIASES[nm];
          })) ?? pickUnique(inSubset);
          if (survivor) break;
        }
      }
      // Tier 4: unique number-only match (Platinum, where names drifted)
      if (!survivor && group.numberOnlyFallback) {
        survivor = pickPreferred(byNum.get(num) ?? [], subsetById);
      }
      // Tier 5: unique character-name match for a curated group whose legacy
      // source contains known bad numbers (1994 Flair PowerBlast).
      if (!survivor && group.nameOnlyFallback) {
        survivor = pickPreferred(byName.get(nm) ?? [], subsetById);
      }

      if (!survivor) {
        const refs = await refCount(tx, card.id);
        if (refs > 0) {
          throw new Error(
            `${group.label}: card "${card.cardNumber} ${card.name}" (id ${card.id}) has ${refs} user reference(s) but no canonical match — aborting merge`,
          );
        }
        await tx.update(cards)
          .set({ archivedAt: new Date(), archiveReason: `Legacy duplicate set retired (${group.label}); no canonical match; unreferenced` })
          .where(eq(cards.id, card.id));
        archivedUnref++;
        continue;
      }

      pairs.push({ dup: card.id, surv: survivor.id });
      moved++;
    }
  }

  // Apply all repointing for the group in one set-based batch.
  await applyCardMergePairs(tx, pairs, `Legacy duplicate set merged (${group.label})`);

  for (const src of sources) {
    await tx.update(cardSets)
      .set({ isActive: false, isCanonical: false, archivedAt: new Date() })
      .where(eq(cardSets.id, src.id));
  }

  // Retire the legacy main set once its subsets are drained
  if (group.retireMainSlug) {
    const [legacyMain] = await tx.select().from(mainSets).where(eq(mainSets.slug, group.retireMainSlug));
    if (legacyMain && legacyMain.isActive) {
      const leftover: any = await tx.execute(sql`
        SELECT count(*) AS n FROM cards c
        JOIN card_sets cs ON cs.id = c.set_id
        WHERE cs.main_set_id = ${legacyMain.id} AND cs.is_active = true AND c.archived_at IS NULL`);
      if (Number(leftover.rows?.[0]?.n ?? 0) > 0) {
        throw new Error(`${group.label}: legacy main set still has active cards — refusing to retire`);
      }
      await tx.update(mainSets)
        .set({ isActive: false, archivedAt: new Date() })
        .where(eq(mainSets.id, legacyMain.id));
    }
  }

  // Refresh cached counts on target subsets
  for (const t of targetSubsets) {
    await tx.execute(sql`
      UPDATE card_sets SET total_cards =
        (SELECT count(*) FROM cards WHERE set_id = ${t.id} AND archived_at IS NULL)
      WHERE id = ${t.id}`);
    if (group.targetMetadata) {
      await tx.update(cardSets)
        .set({
          isCanonical: group.targetMetadata.isCanonical,
          isInsertSubset: group.targetMetadata.isInsertSubset,
          canonicalSource: group.targetMetadata.canonicalSource,
        })
        .where(eq(cardSets.id, t.id));
      if (group.targetMetadata.cardsAreInserts !== undefined) {
        await tx.update(cards)
          .set({ isInsert: group.targetMetadata.cardsAreInserts })
          .where(and(eq(cards.setId, t.id), isNull(cards.archivedAt)));
      }
    }
  }

  console.log(`${LOG} ${group.label}: repointed ${moved} card(s), archived ${archivedUnref} unreferenced unmatched card(s)`);
}

async function relocateLostMarvelBonusCards(tx: Tx): Promise<void> {
  const [source] = await tx.select().from(cardSets).where(eq(cardSets.slug, LOST_MARVEL_SOURCE_SLUG));
  if (!source) {
    console.log(`${LOG} Lost Marvel Bonus Cards: source subset absent — skipping`);
    return;
  }

  const sourceCards = await tx.select().from(cards).where(and(
    eq(cards.setId, source.id),
    inArray(cards.cardNumber, [...LOST_MARVEL_CARDS.keys()]),
    isNull(cards.archivedAt),
  ));
  if (sourceCards.length === 0) {
    console.log(`${LOG} Lost Marvel Bonus Cards: misplaced cards already relocated — skipping`);
    return;
  }
  if (sourceCards.length !== LOST_MARVEL_CARDS.size) {
    throw new Error(
      `Lost Marvel Bonus Cards: expected ${LOST_MARVEL_CARDS.size} active source cards, found ${sourceCards.length}`,
    );
  }

  const [target] = await tx.select().from(cardSets).where(and(
    eq(cardSets.slug, LOST_MARVEL_TARGET_SLUG),
    eq(cardSets.isActive, true),
  ));
  if (!target) throw new Error('Lost Marvel Bonus Cards: active target subset not found');

  const targetCards = await tx.select().from(cards).where(and(
    eq(cards.setId, target.id),
    inArray(cards.cardNumber, [...LOST_MARVEL_CARDS.keys()]),
    isNull(cards.archivedAt),
  ));
  if (targetCards.length !== LOST_MARVEL_CARDS.size) {
    throw new Error(
      `Lost Marvel Bonus Cards: expected ${LOST_MARVEL_CARDS.size} active target cards, found ${targetCards.length}`,
    );
  }

  const sourceByNumber = new Map(sourceCards.map((card) => [card.cardNumber.trim(), card]));
  const targetByNumber = new Map(targetCards.map((card) => [card.cardNumber.trim(), card]));
  const pairs: Array<{ dup: number; surv: number }> = [];
  for (const [number, expectedName] of LOST_MARVEL_CARDS) {
    const duplicate = sourceByNumber.get(number);
    const survivor = targetByNumber.get(number);
    if (!duplicate || normName(duplicate.name) !== expectedName) {
      throw new Error(`Lost Marvel Bonus Cards: source ${number} is missing or has the wrong character`);
    }
    if (!survivor || normName(survivor.name) !== expectedName) {
      throw new Error(`Lost Marvel Bonus Cards: target ${number} is missing or has the wrong character`);
    }
    pairs.push({ dup: duplicate.id, surv: survivor.id });
  }

  await applyCardMergePairs(
    tx,
    pairs,
    'Misplaced Lost Marvel Bonus card relocated to 1992 SkyBox Marvel Masterpieces',
  );

  await tx.execute(sql`
    UPDATE card_sets SET total_cards =
      (SELECT count(*) FROM cards WHERE set_id = ${source.id} AND archived_at IS NULL)
    WHERE id = ${source.id}`);
  await tx.execute(sql`
    UPDATE card_sets SET total_cards =
      (SELECT count(*) FROM cards WHERE set_id = ${target.id} AND archived_at IS NULL)
    WHERE id = ${target.id}`);

  console.log(`${LOG} Lost Marvel Bonus Cards: relocated ${pairs.length} card(s)`);
}

export async function relocate2023FlairSubsetCards(tx: Tx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('merge_duplicate_legacy_sets'))`);
  await tx.execute(sql`
    LOCK TABLE cards, card_sets, user_collections, user_wishlists, pc_binder_cards,
      listings, pending_card_images, xp_events, scan_uploads, scan_feedback, feed_events
    IN SHARE ROW EXCLUSIVE MODE`);
  const [source] = await tx.select().from(cardSets).where(and(
    eq(cardSets.slug, FLAIR_2023_BASE_SLUG),
    eq(cardSets.isActive, true),
  ));
  if (!source) {
    console.log(`${LOG} 2023 Flair subsets: active base subset absent — skipping`);
    return;
  }

  const sourceCards = await tx.select().from(cards).where(and(
    eq(cards.setId, source.id),
    isNull(cards.archivedAt),
  ));
  const sourceCarved = sourceCards.filter((card) => normCardNumber(card.cardNumber).startsWith('CC'));
  const sourceFlairium = sourceCards.filter((card) => normCardNumber(card.cardNumber).startsWith('FT'));
  const alreadyRelocated = sourceCarved.length === 0 && sourceFlairium.length === 0;

  const sourceBase = sourceCards.filter((card) => /^\d+$/.test(card.cardNumber.trim()));
  const unexpectedSource = sourceCards.filter((card) => {
    const number = normCardNumber(card.cardNumber);
    return !/^\d+$/.test(card.cardNumber.trim())
      && !number.startsWith('CC')
      && !number.startsWith('FT');
  });
  const normalizedBaseNumbers = new Set(sourceBase.map((card) => String(Number(card.cardNumber.trim()))));
  const expectedBaseNumbers = new Set(
    Array.from({ length: FLAIR_2023_EXPECTED_COUNTS.base }, (_, index) => String(index + 1)),
  );
  if (
    sourceBase.length !== FLAIR_2023_EXPECTED_COUNTS.base
    || (!alreadyRelocated && sourceCarved.length !== FLAIR_2023_EXPECTED_COUNTS.carved)
    || (!alreadyRelocated && sourceFlairium.length !== FLAIR_2023_EXPECTED_COUNTS.flarium)
    || unexpectedSource.length > 0
    || normalizedBaseNumbers.size !== expectedBaseNumbers.size
    || [...expectedBaseNumbers].some((number) => !normalizedBaseNumbers.has(number))
  ) {
    throw new Error(
      `2023 Flair subsets: expected base 1-90 + ${FLAIR_2023_EXPECTED_COUNTS.carved} CC + `
      + `${FLAIR_2023_EXPECTED_COUNTS.flarium} FT cards; found ${sourceBase.length} base, `
      + `${sourceCarved.length} CC, ${sourceFlairium.length} FT, ${unexpectedSource.length} unexpected`,
    );
  }
  if (!alreadyRelocated) {
    assertExactPrefixedCardNumbers(
      '2023 Flair source Carved cards',
      sourceCarved.map((card) => card.cardNumber),
      'CC',
      FLAIR_2023_EXPECTED_COUNTS.carved,
    );
    assertExactPrefixedCardNumbers(
      '2023 Flair source Flairium cards',
      sourceFlairium.map((card) => card.cardNumber),
      'FT',
      FLAIR_2023_EXPECTED_COUNTS.flarium,
    );
  }

  const targets = await tx.select().from(cardSets).where(and(
    inArray(cardSets.slug, [FLAIR_2023_CARVED_SLUG, FLAIR_2023_FLAIRIUM_SLUG]),
    eq(cardSets.isActive, true),
  ));
  if (targets.length !== 2 || source.archivedAt || targets.some((target) => target.archivedAt)) {
    throw new Error('2023 Flair subsets: active Carved and Flairium target subsets are required');
  }
  if (source.mainSetId == null || targets.some((target) => target.mainSetId !== source.mainSetId)) {
    throw new Error('2023 Flair subsets: source and targets must share the same parent product');
  }

  const targetBySlug = new Map(targets.map((target) => [target.slug, target]));
  const carvedTarget = targetBySlug.get(FLAIR_2023_CARVED_SLUG)!;
  const flairiumTarget = targetBySlug.get(FLAIR_2023_FLAIRIUM_SLUG)!;
  const targetCards = await tx.select().from(cards).where(and(
    inArray(cards.setId, [carvedTarget.id, flairiumTarget.id]),
    isNull(cards.archivedAt),
  ));
  const carvedTargets = targetCards.filter((card) => card.setId === carvedTarget.id);
  const flairiumTargets = targetCards.filter((card) => card.setId === flairiumTarget.id);
  if (
    carvedTargets.length !== FLAIR_2023_EXPECTED_COUNTS.carved
    || flairiumTargets.length !== FLAIR_2023_EXPECTED_COUNTS.flarium
    || carvedTargets.some((card) => !normCardNumber(card.cardNumber).startsWith('CC'))
    || flairiumTargets.some((card) => !normCardNumber(card.cardNumber).startsWith('FT'))
  ) {
    throw new Error(
      `2023 Flair subsets: expected ${FLAIR_2023_EXPECTED_COUNTS.carved} CC target cards and `
      + `${FLAIR_2023_EXPECTED_COUNTS.flarium} FT target cards; found `
      + `${carvedTargets.length} CC and ${flairiumTargets.length} FT`,
    );
  }
  assertExactPrefixedCardNumbers(
    '2023 Flair target Carved cards',
    carvedTargets.map((card) => card.cardNumber),
    'CC',
    FLAIR_2023_EXPECTED_COUNTS.carved,
  );
  assertExactPrefixedCardNumbers(
    '2023 Flair target Flairium cards',
    flairiumTargets.map((card) => card.cardNumber),
    'FT',
    FLAIR_2023_EXPECTED_COUNTS.flarium,
  );

  const assertTerminalState = async () => {
    for (const [subset, prefix, count] of [
      [source, '', 90], [carvedTarget, 'CC', 24], [flairiumTarget, 'FT', 60],
    ] as const) {
      const active = await tx.select().from(cards).where(and(
        eq(cards.setId, subset.id), isNull(cards.archivedAt),
      ));
      assertExactPrefixedCardNumbers(`2023 Flair final ${subset.slug}`,
        active.map((card) => card.cardNumber), prefix, count);
      const [stored] = await tx.select().from(cardSets).where(eq(cardSets.id, subset.id));
      if (stored.totalCards !== count) {
        throw new Error(`2023 Flair subsets: incorrect stored total for ${subset.slug}`);
      }
    }
    const archivedSources = await tx.select().from(cards).where(eq(cards.setId, source.id));
    for (const card of archivedSources.filter((card) =>
      /^(CC|FT)/.test(normCardNumber(card.cardNumber)))) {
      if (!card.archivedAt || await refCount(tx, card.id) > 0) {
        throw new Error(`2023 Flair subsets: source ${card.cardNumber} still active or referenced`);
      }
    }
  };
  if (alreadyRelocated) {
    await assertTerminalState();
    return;
  }

  const targetByNumber = new Map<string, CardRow>();
  for (const target of targetCards) {
    const number = normCardNumber(target.cardNumber);
    if (targetByNumber.has(number)) {
      throw new Error(`2023 Flair subsets: duplicate active target card number ${target.cardNumber}`);
    }
    targetByNumber.set(number, target);
  }

  const pairs: Array<{ dup: number; surv: number }> = [];
  const usedTargetIds = new Set<number>();
  let frontImagesToCopy = 0;
  let backImagesToCopy = 0;
  for (const duplicate of [...sourceCarved, ...sourceFlairium]) {
    const number = normCardNumber(duplicate.cardNumber);
    const survivor = targetByNumber.get(number);
    if (!survivor) {
      throw new Error(`2023 Flair subsets: no unique target for ${duplicate.cardNumber} ${duplicate.name}`);
    }
    const expectedTargetSetId = number.startsWith('CC') ? carvedTarget.id : flairiumTarget.id;
    if (survivor.setId !== expectedTargetSetId) {
      throw new Error(`2023 Flair subsets: ${duplicate.cardNumber} resolved to the wrong target subset`);
    }

    const sourceName = normName(duplicate.name);
    const targetName = normName(survivor.name);
    const isVerifiedException = number === FLAIR_2023_NAME_EXCEPTION.number
      && sourceName === FLAIR_2023_NAME_EXCEPTION.sourceName
      && targetName === FLAIR_2023_NAME_EXCEPTION.targetName;
    if (sourceName !== targetName && !isVerifiedException) {
      throw new Error(
        `2023 Flair subsets: name mismatch for ${duplicate.cardNumber}: `
        + `"${duplicate.name}" vs "${survivor.name}"`,
      );
    }
    if (usedTargetIds.has(survivor.id)) {
      throw new Error(`2023 Flair subsets: multiple source cards resolve to ${survivor.cardNumber}`);
    }

    usedTargetIds.add(survivor.id);
    pairs.push({ dup: duplicate.id, surv: survivor.id });
    if (duplicate.frontImageUrl && !survivor.frontImageUrl) frontImagesToCopy++;
    if (duplicate.backImageUrl && !survivor.backImageUrl) backImagesToCopy++;
  }
  if (usedTargetIds.size !== targetCards.length) {
    throw new Error(
      `2023 Flair subsets: expected to use all ${targetCards.length} targets, used ${usedTargetIds.size}`,
    );
  }

  await applyCardMergePairs(
    tx,
    pairs,
    'Misplaced 2023 Flair Carved/Flairium card relocated to its existing subset',
    { imageTransferMode: 'missing-only' },
  );

  for (const subset of [source, carvedTarget, flairiumTarget]) {
    await tx.execute(sql`
      UPDATE card_sets SET total_cards =
        (SELECT count(*) FROM cards WHERE set_id = ${subset.id} AND archived_at IS NULL)
      WHERE id = ${subset.id}`);
  }
  await assertTerminalState();

  console.log(
    `${LOG} 2023 Flair subsets: relocated ${sourceCarved.length} CC + ${sourceFlairium.length} FT cards; `
    + `filled ${frontImagesToCopy} front and ${backImagesToCopy} back image slot(s)`,
  );
}

async function merge2024LenticularLenDuplicates(tx: Tx): Promise<void> {
  const [subset] = await tx.select().from(cardSets)
    .where(eq(cardSets.slug, LENTICULAR_2024_SLUG));
  if (!subset) {
    console.log(`${LOG} 2024 Lenticular LEN duplicates: subset absent — skipping`);
    return;
  }
  if (!subset.isActive || subset.name !== LENTICULAR_2024_NAME || subset.mainSetId == null) {
    throw new Error('2024 Lenticular LEN duplicates: subset identity or parent product is invalid');
  }
  const [parent] = await tx.select().from(mainSets).where(eq(mainSets.id, subset.mainSetId));
  if (!parent || parent.slug !== LENTICULAR_2024_PARENT_SLUG || !parent.isActive) {
    throw new Error('2024 Lenticular LEN duplicates: expected active parent product is missing');
  }

  const result = await mergeExactLenDuplicateRows(
    tx,
    subset,
    LENTICULAR_2024_EXPECTED_CARDS,
    '2024 Lenticular LEN duplicates',
  );
  if (result.merged === 0) {
    console.log(`${LOG} 2024 Lenticular LEN duplicates: exact terminal checklist confirmed — skipping`);
    return;
  }
  console.log(
    `${LOG} 2024 Lenticular LEN duplicates: merged ${result.merged} card(s); `
    + `filled ${result.frontImagesCopied} front and ${result.backImagesCopied} back image slot(s)`,
  );
}

export async function mergeDuplicateLegacySets(): Promise<void> {
  // Cheap idempotency probe before taking the lock
  const allSourceSlugs = GROUPS.flatMap((g) => g.sourceSubsetSlugs);
  const active = await db.select({ id: cardSets.id }).from(cardSets)
    .where(and(inArray(cardSets.slug, allSourceSlugs), eq(cardSets.isActive, true)));
  const [orphan] = await db.select().from(cardSets)
    .where(and(eq(cardSets.slug, EMPTY_ORPHAN_SLUG), eq(cardSets.isActive, true)));
  const [platBase] = await db.select().from(cardSets).where(eq(cardSets.slug, PLATINUM_BASE_SLUG));
  const needsPlatinumAttach = platBase && platBase.mainSetId == null;
  const lostMarvelProbe: any = await db.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM cards c
      JOIN card_sets cs ON cs.id = c.set_id
      WHERE cs.slug = ${LOST_MARVEL_SOURCE_SLUG}
        AND c.card_number IN ('LM-1', 'LM-2', 'LM-3', 'LM-4', 'LM-5')
        AND c.archived_at IS NULL
    ) AS needed`);
  const needsLostMarvelRelocation = Boolean(lostMarvelProbe.rows?.[0]?.needed);
  const flair2023Probe: any = await db.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM cards c
      JOIN card_sets cs ON cs.id = c.set_id
      WHERE cs.slug = ${FLAIR_2023_BASE_SLUG}
        AND (upper(c.card_number) LIKE 'CC%' OR upper(c.card_number) LIKE 'FT%')
        AND c.archived_at IS NULL
    ) AS needed`);
  const needs2023FlairRelocation = Boolean(flair2023Probe.rows?.[0]?.needed);
  const hildebrandtProbe: any = await db.execute(sql`
    SELECT EXISTS (
      SELECT 1
      FROM cards c
      JOIN card_sets cs ON cs.id = c.set_id
      WHERE c.archived_at IS NULL
        AND (
          (cs.slug = ${HILDEBRANDT_POWERBLAST_SLUG} AND c.card_number ~ '^[0-9]+$')
          OR
          (cs.slug = ${HILDEBRANDT_BASE_SLUG} AND trim(c.card_number) = '138'
            AND lower(c.name) LIKE '%gold foil signature%')
        )
    ) AS needed`);
  const needsHildebrandtRepair = Boolean(hildebrandtProbe.rows?.[0]?.needed);
  // This subset is small, so always validate its exact terminal state under
  // the advisory lock. That prevents the cheap no-op path from ever bypassing
  // a name, parent, suffix, count, or card-number identity guard.
  const [lenticular2024Subset] = await db.select({ id: cardSets.id }).from(cardSets)
    .where(eq(cardSets.slug, LENTICULAR_2024_SLUG));
  const needs2024LenticularValidation = Boolean(lenticular2024Subset);
  // Validate PowerBlast even after the legacy source has been archived.
  const [powerBlastSource] = await db.select({ id: cardSets.id }).from(cardSets)
    .where(eq(cardSets.slug, FLAIR_POWERBLAST_SOURCE_SLUG));
  if (
    active.length === 0
    && !orphan
    && !needsPlatinumAttach
    && !needsLostMarvelRelocation
    && !needs2023FlairRelocation
    && !needsHildebrandtRepair
    && !needs2024LenticularValidation
    && !powerBlastSource
  ) {
    console.log(`${LOG} Nothing to do — all legacy duplicate sets already retired`);
    return;
  }

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('merge_duplicate_legacy_sets'))`);

    // Pre-step: attach the orphan Platinum base subset to its main set and
    // align card #149 with the checklist used by every parallel subset.
    if (needsPlatinumAttach) {
      const [platMain] = await tx.select().from(mainSets).where(eq(mainSets.slug, PLATINUM_MAIN_SLUG));
      if (!platMain) throw new Error('Platinum main set not found by slug');
      await tx.update(cardSets)
        .set({ mainSetId: platMain.id, name: '2023 Upper Deck Marvel Platinum - Base' })
        .where(eq(cardSets.id, platBase!.id));
      await tx.execute(sql`
        UPDATE cards SET name = 'Thunderbolts'
        WHERE set_id = ${platBase!.id} AND trim(card_number) = '149'
          AND name = 'Firestar' AND archived_at IS NULL`);
      console.log(`${LOG} Attached Platinum base subset to its main set`);
    }

    for (const group of GROUPS) {
      await mergeGroup(tx, group);
    }
    if (powerBlastSource) await repair1994FlairPowerBlast(tx);
    await relocateLostMarvelBonusCards(tx);
    await relocate2023FlairSubsetCards(tx);
    await merge2024LenticularLenDuplicates(tx);
    if (needsHildebrandtRepair) {
      await repair1994HildebrandtCollisions(tx);
    }
    await repair2023PlatinumExactDuplicates(tx);

    // Deactivate the empty orphan subset (only if it truly has no active cards)
    if (orphan) {
      const n: any = await tx.execute(sql`
        SELECT count(*) AS n FROM cards WHERE set_id = ${orphan.id} AND archived_at IS NULL`);
      if (Number(n.rows?.[0]?.n ?? 0) === 0) {
        await tx.update(cardSets)
          .set({ isActive: false, archivedAt: new Date() })
          .where(eq(cardSets.id, orphan.id));
        console.log(`${LOG} Deactivated empty orphan subset "${orphan.name}"`);
      }
    }
  });

  console.log(`${LOG} Complete`);
}
