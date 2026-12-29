import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TrendingUp } from "lucide-react";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useCollectionValue } from "@/hooks/use-collection-value";
import { formatMarketValue, type ValueCard } from "@/lib/collectionValue";
import { formatCardName, formatSetName } from "@/lib/formatTitle";
import { apiRequest } from "@/lib/queryClient";
import { usePreviewGrid } from "@/components/command-center/preview-grid";
import type { CardWithSet } from "@shared/schema";
import { ShowcaseCard, ShowcaseSkeleton } from "./ShowcaseCard";
import { ShowroomSection } from "./Section";

/** Fixed request size (server max 25) so resizing never refetches; covers up to 6 columns × 2 rows. */
export const TOP_CARDS_PREVIEW_LIMIT = 12;
/** Showroom card width: dense on phones (3 across from ~340px of content), roomier from 560px. */
export const showcaseMinItem = (width: number) => (width < 560 ? 100 : 150);
export const TOP_CARDS_GRID = { minItem: showcaseMinItem, gap: 10, rows: 2, minCols: 2, maxCols: 6 } as const;

/**
 * Overview "Top Cards" showcase: the same ranked cards and permissions as the
 * Top Cards tab (useCollectionValue → /api/collectors/:username/top-cards),
 * shown as large framed cards in complete rows.
 */
export function TopCardsPreview({ username, onSeeAll }: { username: string; onSeeAll: () => void }) {
  const query = useCollectionValue({ order: "desc", hideUnder5: false }, username, true, TOP_CARDS_PREVIEW_LIMIT);
  const cards = query.data?.pages.flatMap((p) => p.cards) ?? [];
  const grid = usePreviewGrid(query.isLoading ? Number.POSITIVE_INFINITY : cards.length, TOP_CARDS_GRID);
  const [selected, setSelected] = useState<ValueCard | null>(null);
  const detail = useQuery<CardWithSet>({
    queryKey: ["/api/cards", selected?.id],
    queryFn: async ({ signal }) => (await apiRequest("GET", `/api/cards/${selected!.id}`, undefined, signal)).json(),
    enabled: !!selected,
    staleTime: 60_000,
    retry: false,
  });

  return (
    <ShowroomSection title="Top Cards" sub="Most valuable cards in this vault" onViewAll={onSeeAll} testId="section-top-cards">
      <div ref={grid.ref} style={grid.style} data-testid="top-cards-preview" data-cols={grid.cols}>
        {query.isLoading
          ? Array.from({ length: grid.capacity }, (_, i) => <ShowcaseSkeleton key={i} />)
          : cards.slice(0, grid.count).map((card) => (
            <ShowcaseCard
              key={card.collectionItemId}
              imageUrl={card.frontImageUrl}
              name={formatCardName(card.name)}
              sub={`#${card.cardNumber} · ${formatSetName(card.set.name)}`}
              price={formatMarketValue(card.marketValue)}
              accent="cyan"
              onClick={() => setSelected(card)}
              testId={`value-card-${card.id}`}
              ariaLabel={`${formatCardName(card.name)} #${card.cardNumber}, ${formatMarketValue(card.marketValue)}`}
            />
          ))}
      </div>
      {!query.isLoading && query.isError && !query.data && (
        <div className="cc-panel cc-panel--quiet p-5 text-center" role="alert">
          <p className="font-semibold text-white">Couldn't load card values</p>
          <button type="button" className="cc-btn cc-btn--sm cc-focus mt-3" onClick={() => void query.refetch()}><span>Retry</span></button>
        </div>
      )}
      {!query.isLoading && !query.isError && cards.length === 0 && (
        <p className="cc-panel cc-panel--quiet cc-panel--sm cc-empty-note"><TrendingUp aria-hidden="true" /> No priced cards yet.</p>
      )}
      {selected && (detail.data ? <CardDetailModal previewImage={id => cards.find(row => row.id === id)?.frontImageUrl}
        sequence={cards.slice(0, grid.count).map(item => item.id)} card={detail.data} isOpen onClose={() => setSelected(null)} /> :
        <Dialog open onOpenChange={(open) => { if (!open) setSelected(null); }}>
          <DialogContent className="w-[95vw] max-w-lg bg-gray-50 text-gray-900">
            <DialogHeader><DialogTitle>{formatCardName(selected.name)}</DialogTitle></DialogHeader>
            {detail.isError ? <div role="alert" className="py-4 text-center">
              <p className="font-semibold">Couldn't load card details</p>
              <Button variant="outline" className="mt-4 bg-white text-gray-900" onClick={() => void detail.refetch()}>Retry</Button>
            </div> : <div role="status" aria-label="Loading card details" className="animate-pulse space-y-4 py-4">
              <div className="mx-auto h-64 w-44 rounded-lg bg-gray-200" />
            </div>}
          </DialogContent>
        </Dialog>)}
    </ShowroomSection>
  );
}
