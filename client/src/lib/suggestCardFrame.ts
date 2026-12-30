import { cropForCard, type CardOrientation, type CropRect } from "./cardCrop";

/** Suggest a straight 5:7 frame only when all four sides have a clear,
 * uniform background. Coordinates are in the sampled RGBA image. No writes. */
export function suggestCardFrame(
  pixels: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
): { crop: CropRect; orientation: CardOrientation } | null {
  if (Math.min(w, h) < 80 || pixels.length !== w * h * 4) return null;
  const corners = [0, w - 1, w * (h - 1), w * h - 1];
  const bg = [0, 1, 2].map(
    (channel) =>
      corners.reduce((sum, i) => sum + pixels[i * 4 + channel], 0) / 4,
  );
  const differs = (i: number) =>
    pixels[i * 4 + 3] < 245 ||
    Math.max(
      Math.abs(pixels[i * 4] - bg[0]),
      Math.abs(pixels[i * 4 + 1] - bg[1]),
      Math.abs(pixels[i * 4 + 2] - bg[2]),
    ) > 32;
  if (corners.some(differs)) return null;
  const cols = new Uint32Array(w),
    rows = new Uint32Array(h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (differs(y * w + x)) {
        cols[x]++;
        rows[y]++;
      }
  const edges = (axis: Uint32Array, length: number) => {
    let low = 0,
      high = axis.length - 1;
    while (low < axis.length && axis[low] < length * 0.08) low++;
    while (high >= 0 && axis[high] < length * 0.08) high--;
    return [low, high + 1];
  };
  const [left, right] = edges(cols, h),
    [top, bottom] = edges(rows, w);
  const width = right - left,
    height = bottom - top;
  if (
    width < w * 0.35 ||
    height < h * 0.35 ||
    Math.min(left, top, w - right, h - bottom) < Math.min(w, h) * 0.035
  )
    return null;
  const orientation = width > height ? "landscape" : "portrait";
  if (
    Math.abs(Math.min(width, height) / Math.max(width, height) - 5 / 7) > 0.035
  )
    return null;
  // Rounded cards are fine; tilted, low-contrast or irregular edges need manual review.
  if (
    Math.min(cols[left], cols[right - 1]) < height * 0.6 ||
    Math.min(rows[top], rows[bottom - 1]) < width * 0.6
  )
    return null;
  const base = cropForCard(w, h, 1, orientation, "visual-v1");
  const scale = Math.max(width / base.width, height / base.height) * 1.012;
  if (scale > 1) return null;
  const crop = cropForCard(w, h, scale, orientation, "visual-v1");
  crop.x = (left + right - crop.width) / 2;
  crop.y = (top + bottom - crop.height) / 2;
  if (
    crop.x < 0 ||
    crop.y < 0 ||
    crop.x + crop.width > w ||
    crop.y + crop.height > h
  )
    return null;
  return { crop, orientation };
}
