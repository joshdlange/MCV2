import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { CcHeading } from "@/components/command-center/primitives";
import { Button } from "@/components/ui/button";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import { Star, Plus, Heart, Check } from "lucide-react";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { CardThumbnail } from "@/components/cards/card-thumbnail";
import { useCardPricing } from "@/hooks/useCardPricing";
import type { CardWithSet, CollectionItem, InsertUserCollection, InsertUserWishlist, WishlistItem } from "@shared/schema";
import { formatCardName, formatSetName } from "@/lib/formatTitle";
import { trackDashboardClick, useDashboardViewId } from "@/lib/dashboardAnalytics";
import { cardSetLabel } from "@/lib/setDisplayName";

interface TrendingCardProps {
  card: CardWithSet;
  isInCollection?: boolean;
  onClick?: () => void;
  onImageError?: (cardId: number) => void;
}

function TrendingCard({ card, isInCollection, onClick, onImageError }: TrendingCardProps) {
  const [isFlipped, setIsFlipped] = useState(false);

  // Use pricing data directly from the card object (now included in backend response)
  const backendPriceStr = (card as any).avgPrice;
  const backendPrice = backendPriceStr ? parseFloat(backendPriceStr) : 0;
  const databasePrice = card.estimatedValue ? parseFloat(card.estimatedValue) : 0;
  const currentValue = backendPrice > 0 ? backendPrice : databasePrice;
  const hasBackendPricing = Boolean(backendPrice > 0);
  const hasDatabasePricing = Boolean(!hasBackendPricing && databasePrice > 0);


  return (
    <div 
      className="relative w-full aspect-[2.5/3.5] perspective-1000 cursor-pointer"
      onMouseEnter={() => setIsFlipped(true)}
      onMouseLeave={() => setIsFlipped(false)}
      onClick={onClick}
    >
      {/* Card Container with 3D flip */}
      <div className={`relative w-full h-full transition-transform duration-700 transform-style-preserve-3d ${isFlipped ? 'rotate-y-180' : ''}`}>
        
        {/* Front of Card */}
        <div className="absolute inset-0 w-full h-full backface-hidden bg-gradient-to-br from-gray-900 to-black rounded-lg overflow-hidden shadow-lg">
          {card.frontImageUrl ? (
            <CardThumbnail size="large"
              src={card.frontImageUrl}
              alt={card.name}
              className="w-full h-full object-contain"
              onError={() => {
                onImageError?.(card.id);
              }}
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-gray-800 to-gray-900 flex items-center justify-center">
              <span className="text-gray-400 text-sm">No Image</span>
            </div>
          )}
          
          {/* Front overlay with card name */}
          <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 to-transparent p-4">
            <h3 className="text-white font-bold text-lg tracking-wide font-bebas">
              {formatCardName(card.name)}
            </h3>
          </div>

          {/* Insert badge */}
          {card.isInsert && (
            <div className="absolute top-2 right-2 bg-purple-600 text-white rounded-full w-6 h-6 flex items-center justify-center shadow-lg">
              <span className="text-sm">💎</span>
            </div>
          )}
          
          {/* Collection status badge */}
          {isInCollection && (
            <div className="absolute top-2 left-2 bg-green-500 text-white rounded-full p-1 shadow-lg flex items-center justify-center">
              <Check className="w-3 h-3" />
            </div>
          )}
        </div>

        {/* Back of Card - Details */}
        <div className="absolute inset-0 w-full h-full backface-hidden rotate-y-180 bg-gradient-to-br from-gray-900 to-black rounded-lg p-2 md:p-4 flex flex-col justify-between text-white shadow-lg">
          <div>
            <h3 className="font-bold text-sm md:text-xl mb-1 md:mb-2 font-bebas tracking-wide text-center leading-tight">
              {formatCardName(card.name)}
            </h3>
            
            <div className="space-y-1 md:space-y-3 text-xs md:text-sm">
              <div>
                <span className="text-gray-300">Set:</span>
                <span className="ml-1 md:ml-2 text-xs">{formatSetName(cardSetLabel((card as any).setName || card.set?.name))}</span>
              </div>

              <div>
                <span className="text-gray-300">Card #:</span>
                <span className="ml-1 md:ml-2">{card.cardNumber}</span>
              </div>
              
              <div className="text-center">
                <span className="text-gray-300 block text-xs mb-1">Est. Value (USD)</span>
                <div>
                  {hasBackendPricing ? (
                    <div className="flex items-center justify-center gap-1">
                      <span className="font-bold text-green-400 text-lg md:text-2xl">
                        ${currentValue.toFixed(2)}
                      </span>
                      <span className="text-xs text-blue-400">eBay</span>
                    </div>
                  ) : hasDatabasePricing ? (
                    <div className="flex items-center justify-center gap-1">
                      <span className="font-bold text-green-400 text-lg md:text-2xl">
                        ${currentValue.toFixed(2)}
                      </span>
                      <span className="text-xs text-gray-400">DB</span>
                    </div>
                  ) : (
                    <span className="font-bold text-lg md:text-2xl text-gray-500">
                      No data
                    </span>
                  )}
                </div>
                {hasBackendPricing && (
                  <span className="text-xs text-blue-300 block mt-1">
                    eBay asking price
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Click to view details hint */}
          <div className="text-center mt-2 md:mt-4">
            <span className="text-xs text-gray-400">Tap for details</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TrendingCards() {
  const [selectedCard, setSelectedCard] = useState<CardWithSet | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [failedImageIds, setFailedImageIds] = useState<Set<number>>(new Set());
  const { toast } = useToast();
  const viewId = useDashboardViewId();

  const { data: trendingCards, isLoading } = useQuery<CardWithSet[]>({
    queryKey: ["/api/trending-cards"],
  });

  const handleImageError = (cardId: number) => {
    setFailedImageIds(prev => new Set(prev).add(cardId));
  };

  const { data: collection } = useQuery<CollectionItem[]>({
    queryKey: ["/api/collection"],
  });

  const { data: wishlist } = useQuery<WishlistItem[]>({
    queryKey: ["/api/wishlist"],
  });

  // Helper function to check if a card is in the collection
  const isCardInCollection = (cardId: number) => {
    return collection?.some(item => item.card?.id === cardId) || false;
  };

  // Helper function to check if a card is in the wishlist
  const isCardInWishlist = (cardId: number) => {
    return wishlist?.some(item => item.card?.id === cardId) || false;
  };

  // Handle card click to open modal
  const handleCardClick = (card: CardWithSet) => {
    trackDashboardClick(viewId, "trending_card");
    setSelectedCard(card);
    setIsModalOpen(true);
  };

  // Add to collection mutation
  const addToCollectionMutation = useMutation({
    mutationFn: async (cardId: number) => {
      const insertData: InsertUserCollection = {
        userId: 1,
        cardId,
        condition: "Near Mint",
        quantity: 1,
        personalValue: "0",
        isForSale: false,
        isFavorite: false,
      };
      return apiRequest("POST", "/api/collection", insertData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/collection"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] });
      toast({
        title: "Added to Collection",
        description: "Card successfully added to your collection",
      });
    },
  });

  // Add to wishlist mutation
  const addToWishlistMutation = useMutation({
    mutationFn: async (cardId: number) => {
      const insertData: InsertUserWishlist = {
        userId: 1,
        cardId,
        priority: 1,
        maxPrice: null,
      };
      return apiRequest("POST", "/api/wishlist", insertData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/wishlist"] });
      toast({
        title: "Added to Wishlist",
        description: "Card successfully added to your wishlist",
      });
    },
  });

  if (isLoading) {
    return (
      <section className="space-y-3" aria-busy="true">
        <CcHeading>Trending Cards</CcHeading>
        <div className="cc-panel cc-panel--quiet p-3 sm:p-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            {[...Array(8)].map((_, i) => (
              <div key={i} className="aspect-[2.5/3.5] bg-white/[0.06] rounded-md animate-pulse"></div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (!trendingCards || trendingCards.length === 0) {
    return (
      <section className="space-y-3">
        <CcHeading>Trending Cards</CcHeading>
        <div className="cc-panel cc-panel--quiet p-6 text-center">
          <p className="text-white/60">No trending cards available</p>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="space-y-3" aria-label="Trending cards">
        <CcHeading sub="The most popular cards right now - Do you have these yet?">Trending Cards</CcHeading>
        <div className="cc-panel cc-panel--quiet p-3 sm:p-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            {trendingCards
              .filter((card) => !failedImageIds.has(card.id))
              .slice(0, 8)
              .map((card) => (
                <div key={card.id} className="cc-card-tile">
                  <TrendingCard
                    card={card}
                    isInCollection={isCardInCollection(card.id)}
                    onClick={() => handleCardClick(card)}
                    onImageError={handleImageError}
                  />
                </div>
              ))}
          </div>
        </div>
      </section>

      {/* Card Detail Modal */}
      <CardDetailModal sequence={trendingCards.filter(card => !failedImageIds.has(card.id)).slice(0, 8)}
        card={selectedCard}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        isInCollection={selectedCard ? isCardInCollection(selectedCard.id) : false}
        isInWishlist={selectedCard ? isCardInWishlist(selectedCard.id) : false}
        onAddToCollection={() => {
          if (selectedCard) {
            addToCollectionMutation.mutate(selectedCard.id);
          }
        }}
        onAddToWishlist={() => {
          if (selectedCard) {
            addToWishlistMutation.mutate(selectedCard.id);
          }
        }}
      />
    </>
  );
}