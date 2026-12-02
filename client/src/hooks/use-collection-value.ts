import { useInfiniteQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useAppStore } from "@/lib/store";
import { VALUE_QUERY_KEY, valueEndpoint, valueParams, type ValueFilters, type CollectionValueResponse } from "@/lib/collectionValue";

// `previewLimit` lets a preview grid request exactly the items it can show
// in complete rows (server max 25). Defaults keep existing callers unchanged.
export function useCollectionValue(filters: ValueFilters = {}, username?: string, preview = false, previewLimit = 5) {
  const limit = preview ? Math.max(1, Math.min(25, previewLimit)) : 25;
  const endpoint = valueEndpoint(username);
  const viewerId = useAppStore(state => state.currentUser?.id);
  return useInfiniteQuery<CollectionValueResponse>({
    queryKey: [VALUE_QUERY_KEY, viewerId, endpoint, valueParams(filters, limit)],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) =>
      (await apiRequest("GET", `${endpoint}?${valueParams(filters, limit, Number(pageParam))}`, undefined, signal)).json(),
    getNextPageParam: (last, pages) =>
      !preview && last.hasMore ? pages.reduce((count, page) => count + page.cards.length, 0) : undefined,
    staleTime: 60_000,
    retry: false,
    enabled: !!viewerId,
  });
}
