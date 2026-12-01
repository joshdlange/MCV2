// Preview-only stand-ins for app data hooks so the real Vault Cover components render statically.
import { VAULT_COVERS } from "./shared-vaultCovers";

let STATE: any = null;
export function setPreviewState(level: number, opts: { selected?: string; galleryNew?: boolean; announcementPending?: boolean; hasCard?: boolean } = {}) {
  const covers = VAULT_COVERS.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, description: c.description, level: c.level, focal: c.focal, swatch: c.swatch, unlock: c.unlock, unlocked: c.unlock ? opts.hasCard !== false : c.level <= level }));
  const next = covers.find((c) => !c.unlocked && !c.unlock) ?? null;
  STATE = {
    level, selectedCoverId: opts.selected ?? "original", covers,
    unlockedCount: covers.filter((c) => c.unlocked && !c.unlock).length, totalCount: covers.filter((c) => !c.unlock).length,
    nextUnlock: next ? { id: next.id, name: next.name, level: next.level } : null,
    announcementPending: opts.announcementPending ?? true, galleryNew: opts.galleryNew ?? false,
  };
}
export function useQuery(opts: any) {
  const k = opts.queryKey?.[0];
  if (k === "/api/vault-covers") return { data: opts.enabled === false ? undefined : STATE, isLoading: false };
  if (k === "/api/user/profile") return { data: { username: "preview", createdAt: new Date().toISOString(), profileCustomizationCompletedAt: new Date().toISOString(), heardAbout: "x" } };
  return { data: undefined, isLoading: false };
}
export function useMutation(_o: any) { return { mutate: () => {}, isPending: false }; }
export function useQueryClient() { return { invalidateQueries: () => Promise.resolve() }; }
export async function apiRequest() { return { json: async () => ({}) } as any; }
export function useToast() { return { toast: () => {} }; }
export function useAppStore() { return { currentUser: { onboardingComplete: true, username: "preview" } }; }
export function useLocation() { return ["/", () => {}] as const; }
