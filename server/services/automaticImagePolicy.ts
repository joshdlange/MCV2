import { db } from "../db";
import { sql } from "drizzle-orm";

// Owner-cleared checklist: only reviewed/manual image assignments are allowed.
export const manualImageOnlySlug = "2016-2016-upper-deck-marvel-masterpieces-silver-spectrum-autograph";
export const redSpectrumManualImageSlug = "2016-2016-upper-deck-marvel-masterpieces-red-spectrum-foil";
export const manualImageOnlySlugs = [manualImageOnlySlug, redSpectrumManualImageSlug];

export async function assertAutomaticImageAllowed(cardId: number) {
  const result = await db.execute(sql`SELECT s.slug FROM cards c
    JOIN card_sets s ON s.id=c.set_id WHERE c.id=${cardId}`);
  if (!result.rows.length) throw new Error("Card not found");
  if (manualImageOnlySlugs.includes(String(result.rows[0].slug))) {
    throw new Error("This subset requires manually approved images");
  }
}

/** Front image values that count as "no image yet" for the missing-image jobs (NULL also qualifies). */
export const MISSING_FRONT_IMAGE_VALUES = [
  '',
  '/images/image-coming-soon.png',
  '/images/placeholder.png',
  'https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png',
] as const;

/** Missing-image jobs: the card received an image (approval/import) while the search ran; nothing saved. */
export const IMAGE_NO_LONGER_MISSING = 'Card already has an image; automatic image not saved';

/**
 * Recheck protection at write time, including requests started before a repair.
 * `onlyIfMissing` (missing-image jobs): the same UPDATE also requires the card to
 * still have no image or a placeholder, so an image approved or imported while
 * the job was searching is never overwritten.
 */
export async function saveAutomaticImage(
  cardId: number,
  url: string,
  opts: { onlyIfMissing?: boolean } = {},
): Promise<boolean> {
  const stillMissing = opts.onlyIfMissing
    ? sql`AND (c.front_image_url IS NULL OR c.front_image_url IN (${sql.join(MISSING_FRONT_IMAGE_VALUES.map(v => sql`${v}`), sql`, `)}))`
    : sql``;
  const result = await db.execute(sql`UPDATE cards c SET front_image_url=${url}
    FROM card_sets s WHERE s.id=c.set_id AND c.id=${cardId}
      AND s.slug NOT IN (${sql.join(manualImageOnlySlugs.map(slug => sql`${slug}`), sql`, `)})
      ${stillMissing}
    RETURNING c.id`);
  return result.rows.length === 1;
}
