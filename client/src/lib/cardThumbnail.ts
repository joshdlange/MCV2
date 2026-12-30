import { isDisplayableCardImageUrl } from "../../../shared/cardImageUrls";
import {
  convertGoogleDriveUrl,
  deliverySource,
  deliveryUrl,
  type DeliveryWidth,
} from "./utils";

export type TileSize = "compact" | "grid" | "large" | "cover" | "preview";

// Match existing SimpleImage (200), Vault Intel (320), and search (600)
// delivery URLs exactly. Never generate new sizes for each device or list.
export function cardThumbnail(src: string | null | undefined, size: TileSize) {
  if (
    !isDisplayableCardImageUrl(src) ||
    /^(null|undefined|No Image)$/i.test(src.trim())
  )
    return "";
  const original = convertGoogleDriveUrl(src.trim());
  const source = deliverySource(original);
  if (!source) return original;
  const widths: DeliveryWidth[] = [200, 320, 480, 600, 800];
  const minimum = (
    { compact: 200, preview: 320, grid: 320, large: 600, cover: 800 } as const
  )[size];
  // Never probe the CDN. Reuse an adequate rendition already seen on this page.
  if (typeof performance !== "undefined" && performance.getEntriesByName) {
    for (const width of widths) {
      if (width < minimum) continue;
      const candidate = deliveryUrl(source.path, width);
      if (
        performance
          .getEntriesByName(candidate, "resource")
          .some(
            (entry) =>
              !("responseStatus" in entry) ||
              Number(entry.responseStatus) < 400,
          )
      )
        return candidate;
    }
  }
  if (!source.heavy) return original;
  return deliveryUrl(source.path, size === "grid" ? 600 : minimum);
}
