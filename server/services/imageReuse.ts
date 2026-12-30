import { createHash } from "node:crypto";

// No photo bytes or client-supplied public IDs are cached. Immutable, scoped
// Cloudinary IDs also protect retries across instances (overwrite:false).
export function uploadIdentity(
  bytes: Buffer,
  user: number,
  card: number,
  side: "front" | "back",
) {
  const key = createHash("sha256")
    .update(`mcv-collector-v1:${user}:${card}:${side}:`)
    .update(bytes)
    .digest("hex");
  return `${side}-${key}`;
}

export function retryWindow() {
  const uploads = new Map<string, { until: number; result: Promise<string> }>();
  return (key: string, send: () => Promise<string>, now = Date.now()) => {
    const existing = uploads.get(key);
    if (existing && existing.until > now) return existing.result;
    for (const [id, row] of uploads) if (row.until <= now) uploads.delete(id);
    if (uploads.size >= 512) uploads.delete(uploads.keys().next().value!);
    const result = Promise.resolve()
      .then(send)
      .catch((error) => {
        if (uploads.get(key)?.result === result) uploads.delete(key);
        throw error;
      });
    uploads.set(key, { until: now + 10 * 60_000, result });
    return result;
  };
}

// Reuse is limited to exact, already published catalog URLs in this cloud.
// A Cloudinary hostname alone does not establish ownership or approval.
export async function reusableCatalogUrl(
  url: string,
  isPublished: (url: string) => Promise<boolean>,
  verify: (id: string, original: string) => Promise<boolean>,
) {
  const prefix = "https://res.cloudinary.com/dgu7hjfvn/image/upload/";
  if (!url.startsWith(prefix) || /[?#\\\s]/.test(url)) return false;
  const original = url
    .slice(prefix.length)
    .replace(/^f_auto,q_auto,c_limit,w_1600\//, "");
  const match = /^v\d+\/(.+)\.(?:jpe?g|png|webp|avif)$/i.exec(original);
  if (!match) return false;
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return false;
  }
  if (
    id.split("/").some((part) => !part || part === "." || part === "..") ||
    /[?#\\%\x00-\x1f]/.test(id)
  )
    return false;
  if (!(await isPublished(url))) return false;
  if (!(await verify(id, prefix + original)))
    throw new Error("Could not verify the current catalog image version.");
  return true;
}
