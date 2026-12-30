import type { CropRect } from "./cardCrop";
import { scanCanvasBlob } from "./scanImage";

type Size = { width: number; height: number };
// Both the preview and the crop use the user's rotated coordinate system.
export function photoRegion(
  source: Size,
  preview: Size,
  crop: CropRect,
  rotation: number,
) {
  const sideways = rotation % 180 !== 0;
  const width = sideways ? source.height : source.width;
  const height = sideways ? source.width : source.height;
  const x = (crop.x * width) / preview.width,
    y = (crop.y * height) / preview.height;
  const w = (crop.width * width) / preview.width,
    h = (crop.height * height) / preview.height;
  const scale = Math.min(1, 1200 / Math.max(w, h)); // match the collector upload limit
  const output = {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
  const box =
    rotation === 90
      ? [y, width - x - w, h, w]
      : rotation === 180
        ? [width - x - w, height - y - h, w, h]
        : rotation === 270
          ? [height - y - h, x, h, w]
          : [x, y, w, h];
  return {
    box,
    output,
    sideways,
    small: Math.min(output.width, output.height) < 560,
  };
}

// Draw directly from the native, EXIF-oriented source into a crop-sized canvas.
// No full-resolution canvas, upscaling, or intermediate JPEG in the output path.
export async function encodePhotoCrop(
  file: Blob,
  preview: Size,
  crop: CropRect,
  rotation: number,
) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () =>
        reject(new Error("Could not open the original photo."));
      image.src = url;
    });
    const { box, output, sideways } = photoRegion(
      { width: image.naturalWidth, height: image.naturalHeight },
      preview,
      crop,
      rotation,
    );
    canvas.width = output.width;
    canvas.height = output.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not prepare this crop.");
    ctx.imageSmoothingQuality = "high";
    ctx.translate(output.width / 2, output.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    const w = sideways ? output.height : output.width,
      h = sideways ? output.width : output.height;
    ctx.drawImage(image, box[0], box[1], box[2], box[3], -w / 2, -h / 2, w, h);
    return await scanCanvasBlob(canvas);
  } finally {
    image.src = "";
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
