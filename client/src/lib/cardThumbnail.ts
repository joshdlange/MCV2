import { isDisplayableCardImageUrl } from '../../../shared/cardImageUrls';
import { CATALOG_SCAN_DELIVERY, convertGoogleDriveUrl, optimizedImageUrl } from './utils';

export type TileSize = 'compact' | 'grid' | 'large';

// Match existing SimpleImage (200), Vault Intel (320), and search (600)
// delivery URLs exactly. Never generate new sizes for each device or list.
export function cardThumbnail(src: string | null | undefined, size: TileSize) {
  if (!isDisplayableCardImageUrl(src) || /^(null|undefined|No Image)$/i.test(src.trim())) return '';
  const original = convertGoogleDriveUrl(src.trim());
  const prefix = 'https://res.cloudinary.com/dgu7hjfvn/image/upload/';
  if (!original.startsWith(prefix)) return original;
  const path = original.slice(prefix.length);
  const clean = path.startsWith(CATALOG_SCAN_DELIVERY + '/') ? path.slice(CATALOG_SCAN_DELIVERY.length + 1) : path;
  // Don't alter signed, versionless, or already customized deliveries.
  if (!/^v\d+\//.test(clean) || original.includes('__cld_token__')) return original;
  const compact = prefix + 'w_200,q_auto,f_auto/' + clean;
  const grid = optimizedImageUrl(original, 160);
  const large = optimizedImageUrl(original, 300);
  const variants = size === 'compact' ? [compact, grid, large] : size === 'grid' ? [grid, large] : [large];
  // Prefer an adequate image already requested on this page. No URL probes.
  const reused = [...variants, original].find(url => typeof performance !== 'undefined' && performance.getEntriesByName?.(url, 'resource').length);
  if (reused) return reused;
  // Conserve transformation credits: only derive on demand for high-byte
  // folders and bulk scans. Leave lightweight originals alone on a cold visit.
  const heavy = /^v\d+\/(mcv\/sets|image-admin\/catalog-imports|owner-catalog|marvel-cards\/catalog-standard)\//.test(clean);
  if (!heavy && clean === path) return original;
  // Cold grids use the same size as card search, not another 320px variant.
  return size === 'compact' ? compact : large;
}
