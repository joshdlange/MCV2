/** Local review only: tsx scripts/catalog-images/preview-crops.ts <folder> [--upscale]
 * Reads local photos only. Never upload or replace a catalog image from this job.
 * Upscaling is ordinary Lanczos interpolation, not reconstruction of missing detail.
 */
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { once } from "node:events";
import sharp from "sharp";
import { suggestCardFrame } from "../../client/src/lib/suggestCardFrame";

async function* files(dir: string): AsyncGenerator<string> {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) yield* files(path);
    else if (item.isFile() && /\.(jpe?g|png|webp)$/i.test(item.name))
      yield path;
  }
}

async function main() {
  const [folder, option, ...extra] = process.argv.slice(2);
  if (!folder || extra.length || (option && option !== "--upscale"))
    throw Error("Supply a local folder and optionally --upscale");
  const source = await realpath(folder);
  await mkdir("generated-artifacts", { recursive: true });
  const base = await realpath("generated-artifacts");
  if (!relative(source, base).startsWith(".."))
    throw Error("Choose an input folder separate from the output directory.");
  const output = await mkdtemp(join(base, "crop-review-"));
  const log = createWriteStream(join(output, "review.jsonl"), { flags: "wx" });
  let total = 0,
    previews = 0,
    failed = 0;
  for await (const path of files(source)) {
    total++;
    const record: Record<string, unknown> = {
      source: relative(source, path),
      status: "manual review",
    };
    try {
      const photo = sharp(path, { limitInputPixels: 50000000 }).rotate();
      const { data, info } = await photo
        .clone()
        .resize({
          width: 1200,
          height: 1200,
          fit: "inside",
          withoutEnlargement: true,
        })
        .toColourspace("srgb")
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const frame = suggestCardFrame(data, info.width, info.height);
      if (frame) {
        const meta = await photo.metadata();
        const swapped = (meta.orientation ?? 1) >= 5;
        const w = swapped ? meta.height! : meta.width!,
          h = swapped ? meta.width! : meta.height!;
        const { x, y, width, height } = frame.crop;
        const left = Math.floor((x * w) / info.width),
          top = Math.floor((y * h) / info.height);
        const box = {
          left,
          top,
          width: Math.min(w, Math.ceil(((x + width) * w) / info.width)) - left,
          height:
            Math.min(h, Math.ceil(((y + height) * h) / info.height)) - top,
        };
        const longest = Math.max(box.width, box.height);
        const target =
          option === "--upscale"
            ? Math.min(1600, longest * 2)
            : Math.min(1600, longest);
        const preview = `preview-${total}.jpg`;
        await photo
          .extract(box)
          .resize({
            width: target,
            height: target,
            fit: "inside",
            kernel: "lanczos3",
          })
          .jpeg({ quality: 92 })
          .toFile(join(output, preview));
        Object.assign(record, {
          status: "review suggested crop",
          preview,
          box,
          enlarged: target > longest,
        });
        previews++;
      }
    } catch {
      failed++;
      record.status = "unreadable or unsupported; review original";
    }
    if (!log.write(JSON.stringify(record) + "\n")) await once(log, "drain");
  }
  log.end();
  await once(log, "finish");
  console.log({
    total,
    previews,
    manual: total - previews - failed,
    failed,
    output,
  });
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
