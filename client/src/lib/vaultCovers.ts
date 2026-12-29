import type { VaultCover } from "@shared/vaultCovers";
/**
 * Vault Cover artwork lookup. Covers are defined in shared/vaultCovers.ts;
 * artwork lives in client/src/assets/vault-covers/<id>.webp (banner) and
 * <id>-thumb.webp (gallery). Only URL strings are bundled here — images
 * download only when rendered.
 */
const files = import.meta.glob<string>("../assets/vault-covers/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});

const FULL: Record<string, string> = {};
const THUMB: Record<string, string> = {};
for (const path of Object.keys(files)) {
  const name = path.split("/").pop()!.replace(/\.webp$/, "");
  if (name.endsWith("-thumb")) THUMB[name.slice(0, -6)] = files[path];
  else FULL[name] = files[path];
}

export function vaultCoverImage(id: string | null | undefined): string | null {
  return id ? FULL[id] ?? null : null;
}

export function vaultCoverThumb(id: string | null | undefined): string | null {
  return id ? THUMB[id] ?? FULL[id] ?? null : null;
}

export const VAULT_COVERS_QUERY_KEY = ["/api/vault-covers"] as const;

export interface VaultCoverStateDto {
  level: number;
  selectedCoverId: string;
  covers: Array<{ id: string; name: string; description: string; level: number; focal?: string; swatch?: string; unlock?: VaultCover["unlock"]; unlocked: boolean }>;
  unlockedCount: number;
  totalCount: number;
  nextUnlock: { id: string; name: string; level: number } | null;
  announcementPending: boolean;
  galleryNew: boolean;
}
