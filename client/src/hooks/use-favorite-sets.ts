import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useAppStore } from "@/lib/store";
import { useToast } from "@/hooks/use-toast";

/**
 * Favorite subsets (card sets), saved on the collector's account so they
 * follow them across web, iOS and Android. Shared by My Collection and Browse.
 *
 * Older app versions kept favorites only on the device, under
 * `favoriteSetIds_user_<id>`. Each device imports its own list once (additive
 * merge, never overwriting account favorites), then records a per-account
 * "migrated" marker and clears the old list, so a removed favorite can never
 * be restored from stale device data. The unscoped legacy `favoriteSetIds`
 * key cannot be tied to an account and is never imported.
 */
export const legacyFavoritesKey = (userId: number) => `favoriteSetIds_user_${userId}`;
export const favoritesMigratedKey = (userId: number) => `favoriteSetIds_migrated_user_${userId}`;
export const favoriteSetsQueryKey = (userId: number | undefined) => ["/api/favorite-sets", userId] as const;

type FavoriteSetsResponse = { setIds: number[] };

// One import at a time per account, even with several components mounted.
const importsInFlight = new Map<number, Promise<number[] | null>>();

export function readLegacyFavorites(userId: number): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(legacyFavoritesKey(userId)) || "[]");
    return Array.isArray(saved) ? Array.from(new Set(saved.map(Number).filter(n => Number.isInteger(n) && n > 0))) : [];
  } catch {
    return [];
  }
}

function writeLegacyFavorites(userId: number, ids: number[]) {
  try { localStorage.setItem(legacyFavoritesKey(userId), JSON.stringify(ids)); } catch { /* storage blocked */ }
}

function isMigrated(userId: number) {
  try { return localStorage.getItem(favoritesMigratedKey(userId)) === "1"; } catch { return false; }
}

/** Import this device's legacy list once. Resolves the account list, or null on failure. */
export function migrateLegacyFavorites(userId: number): Promise<number[] | null> {
  const running = importsInFlight.get(userId);
  if (running) return running;
  const job = (async () => {
    const local = readLegacyFavorites(userId);
    if (local.length === 0) {
      try {
        localStorage.setItem(favoritesMigratedKey(userId), "1");
        localStorage.removeItem(legacyFavoritesKey(userId));
      } catch { /* storage blocked */ }
      return null;
    }
    try {
      const res = await apiRequest("POST", "/api/favorite-sets/import", { setIds: local });
      const body = (await res.json()) as { setIds: number[] };
      // Only after the server confirms: mark this device done, then clear.
      localStorage.setItem(favoritesMigratedKey(userId), "1");
      localStorage.removeItem(legacyFavoritesKey(userId));
      return body.setIds;
    } catch (error) {
      console.warn("[FavoriteSets] device favorites not imported yet; will retry", error);
      return null;
    }
  })().finally(() => importsInFlight.delete(userId));
  importsInFlight.set(userId, job);
  return job;
}

export function useFavoriteSets() {
  const { currentUser } = useAppStore();
  const userId = currentUser?.id;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const key = favoriteSetsQueryKey(userId);

  const query = useQuery<FavoriteSetsResponse>({
    queryKey: key,
    queryFn: async () => (await apiRequest("GET", "/api/favorite-sets")).json(),
    enabled: !!userId,
    staleTime: 30_000,
  });

  // Favorites still waiting to be imported from this device (empty once migrated).
  const [pendingLocal, setPendingLocal] = useState<number[]>([]);

  useEffect(() => {
    if (!userId) { setPendingLocal([]); return; }
    if (isMigrated(userId)) {
      // Stale lists written later by an old app version must not resurrect removed favorites.
      try { localStorage.removeItem(legacyFavoritesKey(userId)); } catch { /* storage blocked */ }
      setPendingLocal([]);
      return;
    }
    setPendingLocal(readLegacyFavorites(userId));
    let cancelled = false;
    migrateLegacyFavorites(userId).then(setIds => {
      if (cancelled) return;
      if (setIds) queryClient.setQueryData<FavoriteSetsResponse>(favoriteSetsQueryKey(userId), { setIds });
      if (isMigrated(userId)) setPendingLocal([]);
    });
    return () => { cancelled = true; };
  }, [userId, queryClient]);

  const ids = useMemo(() => {
    const server = query.data?.setIds ?? [];
    return [...server, ...pendingLocal.filter(id => !server.includes(id))];
  }, [query.data, pendingLocal]);
  const idSet = useMemo(() => new Set(ids), [ids]);

  const mutation = useMutation({
    mutationFn: async ({ setId, favorite }: { setId: number; favorite: boolean }) => {
      await apiRequest(favorite ? "PUT" : "DELETE", `/api/favorite-sets/${setId}`);
    },
    onMutate: async ({ setId, favorite }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<FavoriteSetsResponse>(key);
      const current = previous?.setIds ?? [];
      queryClient.setQueryData<FavoriteSetsResponse>(key, {
        setIds: favorite ? (current.includes(setId) ? current : [...current, setId]) : current.filter(id => id !== setId),
      });
      const previousLocal = pendingLocal;
      // Keep a not-yet-imported device list in step so a retry reflects this change.
      if (!favorite && userId && pendingLocal.includes(setId)) {
        const next = pendingLocal.filter(id => id !== setId);
        writeLegacyFavorites(userId, next);
        setPendingLocal(next);
      }
      return { previous, previousLocal };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      if (userId && context && !isMigrated(userId)) {
        writeLegacyFavorites(userId, context.previousLocal);
        setPendingLocal(context.previousLocal);
      }
      toast({ title: "Couldn't update favorite subset", description: "Your change wasn't saved. Please try again.", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const toggle = useCallback((setId: number) => {
    if (!userId) return;
    mutation.mutate({ setId, favorite: !idSet.has(setId) });
  }, [userId, idSet, mutation]);

  return {
    favoriteSetIds: ids,
    favoriteSetIdSet: idSet,
    toggleFavoriteSet: toggle,
    isLoading: query.isLoading,
  };
}
