import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";

interface FavoritesEmptyStateProps {
  level: "sets" | "cards";
  /** Active search text; empty when not searching. */
  search: string;
  /** Whether the collector has any favorites at this level (in this view). */
  hasFavorites: boolean;
  onShowAll: () => void;
  onClearSearch: () => void;
}

/** Compact empty state for the My Collection Favorites filter. */
export function FavoritesEmptyState({ level, search, hasFavorites, onShowAll, onClearSearch }: FavoritesEmptyStateProps) {
  const noun = level === "sets" ? "subset" : "card";
  const searching = hasFavorites && search.length > 0;

  return (
    <div className="text-center py-12 px-4" data-testid={`empty-favorites-${level}`}>
      <Star className="mx-auto mb-3 h-8 w-8 text-yellow-500" aria-hidden="true" />
      {searching ? (
        <>
          <p className="font-medium text-gray-900 break-words">No favorite {noun}s match "{search}".</p>
          <p className="mt-1 text-sm text-gray-600">Try a different search, or show everything.</p>
        </>
      ) : (
        <>
          <p className="font-medium text-gray-900">No favorite {noun}s yet.</p>
          <p className="mt-1 text-sm text-gray-600">Tap the star on a {noun} to save it as a favorite.</p>
        </>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {searching && (
          <Button variant="outline" size="sm" onClick={onClearSearch}>Clear search</Button>
        )}
        <Button size="sm" onClick={onShowAll} className="bg-red-600 hover:bg-red-700 text-white">
          Show all {noun}s
        </Button>
      </div>
    </div>
  );
}
