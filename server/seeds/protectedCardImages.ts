/**
 * Card image URLs that came from a deliberate, approved source and must never
 * be replaced by automated startup repairs or merge image-preference rules.
 *
 *  - /marvel-cards/card_            direct card uploads (admin upload, image finders)
 *  - /marvel-cards/catalog-standard/ owner-authorised bulk catalog imports
 *  - /marvel-cards/image-admin/     Image Admin replacements
 *  - /user_uploads/                 approved collector photos
 *  - /mcv/sets/                     Drive set imports
 *
 * Keep the JS and SQL forms in sync; both are covered by tests.
 */
export const PROTECTED_IMAGE_PATH_FRAGMENTS = [
  '/marvel-cards/card_',
  '/marvel-cards/catalog-standard/',
  '/marvel-cards/image-admin/',
  '/user_uploads/',
  '/mcv/sets/',
] as const;

export function isProtectedImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return PROTECTED_IMAGE_PATH_FRAGMENTS.some((fragment) => url.includes(fragment));
}

/** Raw SQL boolean for a column/expression. LIKE wildcards in fragments are escaped. */
export function protectedImageSql(col: string): string {
  const likes = PROTECTED_IMAGE_PATH_FRAGMENTS.map((fragment) =>
    `${col} LIKE '%${fragment.replace(/[\\%_]/g, (c) => `\\${c}`)}%'`);
  return `(${likes.join(' OR ')})`;
}
