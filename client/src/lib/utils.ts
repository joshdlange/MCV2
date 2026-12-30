import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function convertGoogleDriveUrl(url: string): string {
  if (!url) return url;
  
  // Check if it's a Google Drive URL with file/d/ format (including view links)
  const driveRegex = /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/;
  const match = url.match(driveRegex);
  
  if (match) {
    const fileId = match[1];
    // Try the uc export format first, it's more reliable for direct display
    return `https://drive.google.com/uc?export=view&id=${fileId}`;
  }
  
  // Handle sharing URLs with open?id= format
  const shareRegex = /drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/;
  const shareMatch = url.match(shareRegex);
  
  if (shareMatch) {
    const fileId = shareMatch[1];
    return `https://drive.google.com/uc?export=view&id=${fileId}`;
  }
  
  // Handle URLs that already have the correct format
  if (url.includes('googleusercontent.com') || url.includes('drive.google.com/thumbnail') || url.includes('drive.google.com/uc?export=view')) {
    return url;
  }
  
  // Return original URL if not a Google Drive URL
  return url;
}

// Exact established delivery paths. Only replace the known bulk-import default;
// signatures, custom transforms (including chains) and other clouds are opaque.
export const CATALOG_SCAN_DELIVERY = "f_auto,q_auto,c_limit,w_1600";
const uploadRoot = "https://res.cloudinary.com/dgu7hjfvn/image/upload/";
const heavyFolder = /^(?:mcv\/sets|image-admin\/catalog-imports|owner-catalog|marvel-cards\/catalog-standard)\//;

export function deliverySource(url: string) {
  if (!url.startsWith(uploadRoot) || /[?#]/.test(url)) return null;
  const raw = url.slice(uploadRoot.length);
  const bulk = raw.startsWith(CATALOG_SCAN_DELIVERY + '/');
  const path = bulk ? raw.slice(CATALOG_SCAN_DELIVERY.length + 1) : raw;
  const id = path.replace(/^v\d+\//, '');
  const heavy = heavyFolder.test(id) || /^(?:user_uploads|marvel-cards\/image-admin|scan_uploads)\//.test(id);
  if (!id || (path === id && !heavy)) return null;
  return { path, heavy: heavy || bulk };
}

export type DeliveryWidth = 200 | 320 | 480 | 600 | 800;
export function deliveryUrl(path: string, width: DeliveryWidth) {
  const recipe = width === 200 ? 'w_200,q_auto,f_auto' : `f_auto,q_auto,w_${width},c_limit`;
  return `${uploadRoot}${recipe}/${path}`;
}

// Compatibility for non-card callers (set art and dialog previews). CSS pixels.
export function optimizedImageUrl(url: string | null | undefined, width: number): string {
  if (!url) return '';
  const source = deliverySource(url);
  if (!source) return convertGoogleDriveUrl(url);
  if (width > 400) return url;
  return deliveryUrl(source.path, width <= 100 ? 200 : width <= 160 ? 320 : width <= 240 ? 480 : width <= 300 ? 600 : 800);
}
