// Shared helpers for the catalog image import scripts. No third-party dependencies beyond
// those the app already uses (pg, cloudinary, sharp).
import { createHash } from "node:crypto";

/** RFC 4180 CSV parser (quoted fields, embedded commas/newlines, "" escapes). Values stay text. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); if (row.some((v) => v !== "")) rows.push(row); }
  const [header, ...body] = rows;
  if (!header) return [];
  const keys = header.map((h) => h.trim().toLowerCase());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ""])));
}

export const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export const md5 = (b: Buffer) => createHash("md5").update(b).digest("hex");

/** Detects the real image format from magic bytes (never trusts the extension). */
export function sniffImage(b: Buffer): "jpg" | "png" | "webp" | "tiff" | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (b.length > 4 && (b.toString("hex", 0, 4) === "49492a00" || b.toString("hex", 0, 4) === "4d4d002a")) return "tiff";
  return null;
}

/** "Missing" for import purposes: no URL, or the shared generic placeholder asset. */
export const isMissingImage = (u: string | null | undefined) => !u || !u.trim() || /card-placeholder/i.test(u);

/** Extracts the Cloudinary public ID from a delivery URL (for the rollback journal). */
export function cloudinaryPublicId(u: string | null | undefined): string | null {
  if (!u) return null;
  const m = u.match(/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:.*?\/)?(?:v\d+\/)(.+?)(?:\.[a-z0-9]+)?$/i);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Transient = worth retrying (rate limits, server errors, network). Cloudinary errors are plain objects. */
export function isTransient(error: any): boolean {
  const code = error?.http_code ?? error?.error?.http_code ?? error?.status;
  if (code === 429 || (code >= 500 && code < 600)) return true;
  const msg = String(error?.message ?? error?.error?.message ?? "");
  return /timeout|timed out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|ENOTFOUND|rate limit|fetch failed/i.test(msg);
}
export const errorText = (error: any) =>
  String(error?.message ?? error?.error?.message ?? (typeof error === "object" ? JSON.stringify(error) : error)).slice(0, 500);

export async function withRetry<T>(fn: () => Promise<T>, attempts = 5, baseMs = 1000): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (error) {
      if (i >= attempts || !isTransient(error)) throw error;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** (i - 1) + Math.floor(Math.random() * 250)));
    }
  }
}

/** Runs tasks with a fixed concurrency cap. */
export async function pool<T>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (next < items.length) { const i = next++; await fn(items[i], i); }
  }));
}
