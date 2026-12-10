import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { CcHeading } from "@/components/command-center/primitives";
import { Check } from "lucide-react";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import SimpleImage from "@/components/ui/simple-image";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { usePreviewGrid } from "@/components/command-center/preview-grid";

interface RecentCardItem {
  id: number;
  cardId: number;
  cardName: string;
  cardNumber: string;
  frontImageUrl: string | null;
  setName: string;
  isInsert?: boolean;
  acquiredDate: string;
  condition: string;
}
import { useLocation } from "wouter";
import { cardSetLabel } from "@/lib/setDisplayName";

/**
 * Preview-grid convention (docs/command-center-design.md): complete rows only.
 * /api/recent-cards returns up to 24; the old auto-fill grid rendered all 24,
 * which rarely divides by the column count (e.g. 7 columns → 3 rows + 3), so
 * the last row looked unfinished. Now: measured columns × 2 rows (3 rows on
 * narrow 2–3 column layouts), never more than 24, from the same cached query.
 */
const RECENT_GRID = { minItem: 120, gap: 8, rows: (cols: number) => (cols <= 3 ? 3 : 2), minCols: 2, maxCols: 12 } as const;

export function RecentCards() {
  const [selectedCard, setSelectedCard] = useState<RecentCardItem | null>(null);
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const { data: recentCards, isLoading } = useQuery<RecentCardItem[]>({
    queryKey: ["/api/recent-cards"],
  });
  const eligible = (recentCards ?? []).filter((item) => item.cardName);
  const grid = usePreviewGrid(isLoading ? Number.POSITIVE_INFINITY : eligible.length, RECENT_GRID);

  const removeFromCollectionMutation = useMutation({
    mutationFn: async (collectionItemId: number) => {
      return apiRequest("DELETE", `/api/collection/${collectionItemId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/recent-cards"] });
      queryClient.invalidateQueries({ queryKey: ["/api/collection"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] });
      toast({ title: "Card removed from collection" });
      setSelectedCard(null);
    },
    onError: () => {
      toast({ title: "Failed to remove card from collection", variant: "destructive" });
    },
  });

  if (isLoading) {
    return (
      <section className="space-y-3" aria-busy="true">
        <CcHeading>Recent Additions</CcHeading>
        <div className="cc-panel cc-panel--quiet p-3 sm:p-4">
          <div ref={grid.ref} style={grid.style}>
            {Array.from({ length: grid.capacity }, (_, i) => (
              <div key={i} className="aspect-[2.5/3.5] bg-white/[0.06] rounded-md animate-pulse" />
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (eligible.length === 0) {
    return (
      <section className="space-y-3">
        <CcHeading>Recent Additions</CcHeading>
        <div className="cc-panel cc-panel--quiet p-6 text-center">
          <p className="text-white/60">No cards in your collection yet</p>
          <button type="button" className="cc-btn cc-btn--primary cc-focus mt-4" onClick={() => setLocation('/browse')}>
            <span>Add Your First Card</span>
          </button>
        </div>
      </section>
    );
  }

  const getRarityColor = (rarity: string) => {
    switch (rarity.toLowerCase()) {
      case 'common': return 'bg-blue-600';
      case 'uncommon': return 'bg-green-600';
      case 'rare': return 'bg-marvel-red';
      case 'epic': return 'bg-purple-600';
      case 'legendary': return 'bg-orange-600';
      case 'insert': return 'bg-marvel-gold';
      default: return 'bg-gray-600';
    }
  };

  return (
    <section className="space-y-3" aria-label="Recent additions">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0"><CcHeading>Recent Additions</CcHeading></div>
        <button
          type="button"
          className="font-bebas text-base tracking-[0.14em] text-[#f25555] hover:text-white px-2 py-1.5 min-h-[36px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          onClick={() => setLocation('/my-collection')}
        >
          View All
        </button>
      </div>
      <div className="cc-panel cc-panel--quiet p-3 sm:p-4">
        <div ref={grid.ref} style={grid.style} data-testid="recent-additions-grid" data-cols={grid.cols}>
          {eligible.slice(0, grid.count).map((item) => (
            <div 
              key={item.id} 
              className="cc-card-tile bg-[#15151b] rounded-md overflow-hidden cursor-pointer border border-white/10 relative"
              onClick={() => setSelectedCard(item)}
            >
              {/* Trading card with proper 2.5:3.5 aspect ratio */}
              <div className="aspect-[2.5/3.5] relative">
                <SimpleImage
                  src={item.frontImageUrl || ""}
                  alt={item.cardName}
                  className="w-full h-full"
                />
                
                {/* Status badges */}
                <div className="absolute top-1 right-1 flex flex-col gap-1">
                  <div className="bg-green-500 text-white rounded-full p-1 shadow-lg">
                    <Check className="w-3 h-3" />
                  </div>
                  {item.isInsert && (
                    <div className="bg-purple-600 text-white rounded-full w-5 h-5 flex items-center justify-center shadow-lg">
                      <span className="text-xs">💎</span>
                    </div>
                  )}
                </div>
              </div>
              
              {/* Card info below image */}
              <div className="p-1">
                <p className="font-medium text-white text-xs leading-snug break-words">
                  {item.cardName}
                </p>
                <p className="text-xs text-white/55 leading-snug break-words">
                  {cardSetLabel(item.setName)}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Card Detail Modal */}
      <CardDetailModal
        card={selectedCard ? {
          id: selectedCard.cardId,
          name: selectedCard.cardName,
          cardNumber: selectedCard.cardNumber,
          frontImageUrl: selectedCard.frontImageUrl,
          setName: selectedCard.setName,
          isInsert: selectedCard.isInsert || false,
          rarity: '',
          description: '',
          setId: 0,
          backImageUrl: null,
          createdAt: new Date().toISOString(),
        } as any : null}
        isOpen={!!selectedCard}
        onClose={() => setSelectedCard(null)}
        isInCollection={true}
        isInWishlist={false}
        collectionItemId={selectedCard?.id}
        onRemoveFromCollection={() => {
          if (selectedCard && !removeFromCollectionMutation.isPending) {
            removeFromCollectionMutation.mutate(selectedCard.id);
          }
        }}
      />
    </section>
  );
}
