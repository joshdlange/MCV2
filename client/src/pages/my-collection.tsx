import { checklistOwnership } from "@/lib/checklistOwnership";
import { useState, useEffect, useMemo, useDeferredValue } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import { CardValue } from "@/components/cards/card-value";
import { BinderView } from "@/components/collection/binder-view";
import { UpgradeModal } from "@/components/subscription/upgrade-modal";
import { Star, Heart, Check, ShoppingCart, Trash2, Search, Grid3X3, List, Filter, X, Plus, BookOpen, ArrowLeft, Share2 } from "lucide-react";
import { ShareBinderModal } from "@/components/collection/share-binder-modal";
import { FEATURE_FLAGS } from "@/lib/featureFlags";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { convertGoogleDriveUrl } from "@/lib/utils";
import { compareCardNumbers } from "@shared/cardNumberSort";
import type { CollectionItem, CardWithSet, CardSet, MainSet } from "@shared/schema";
import { formatCardName, formatSetName } from "@/lib/formatTitle";
import { useAppStore } from "@/lib/store";
import { CollectionValueList } from "@/components/collection/collection-value-list";
import { FavoritesEmptyState } from "@/components/collection/favorites-empty-state";
import { useFavoriteSets } from "@/hooks/use-favorite-sets";
import { VALUE_QUERY_KEY } from "@/lib/collectionValue";
import { cardSetLabel } from "@/lib/setDisplayName";

/** Deep link from Vault Intel etc.: /my-collection?set=<id>&view=missing|owned. Read once. */
function readSetDeepLink(): { setId: string; view: "owned" | "missing" } | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const setId = params.get("set");
    if (!setId || !/^\d{1,9}$/.test(setId)) return null;
    return { setId, view: params.get("view") === "missing" ? "missing" : "owned" };
  } catch {
    return null;
  }
}

export default function MyCollection() {
  const [, setLocation] = useLocation();
  const [deepLink] = useState(readSetDeepLink);
  // Drop the one-time deep-link params so a refresh shows the normal page.
  useEffect(() => {
    if (deepLink) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);
  const { currentUser } = useAppStore();
  const [selectedCard, setSelectedCard] = useState<CardWithSet | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedItems, setSelectedItems] = useState<Set<number>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSet, setSelectedSet] = useState<string>(deepLink?.setId ?? "all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [collectionSort, setCollectionSort] = useState<"existing" | "desc" | "asc">("existing");
  const [collectionView, setCollectionView] = useState<"cards" | "sets">(deepLink ? "cards" : "sets");
  // When searching from the sets overview: show matching cards (default) or the sets containing them
  const [searchResultMode, setSearchResultMode] = useState<"cards" | "sets">("cards");
  const [cardsViewMode, setCardsViewMode] = useState<"owned" | "missing">(deepLink?.view ?? "owned");
  const [binderViewMode, setBinderViewMode] = useState<"binder" | "grid">("binder");
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const { favoriteSetIdSet, toggleFavoriteSet } = useFavoriteSets();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: collection, isLoading } = useQuery<CollectionItem[]>({
    queryKey: ["/api/collection"],
  });



  const { data: cardSets } = useQuery<CardSet[]>({
    queryKey: ["/api/card-sets"],
  });

  const { data: mainSetsData } = useQuery<MainSet[]>({
    queryKey: ["/api/main-sets"],
  });

  // Helper to fetch all pages from a paginated endpoint
  const fetchAllPages = async (baseUrl: string): Promise<CardWithSet[]> => {
    let allCards: CardWithSet[] = [];
    let page = 1;
    let hasMore = true;
    
    while (hasMore) {
      // Signed request: these endpoints require the collector's auth token, and
      // failures must surface as errors rather than an empty "nothing missing".
      const response = await apiRequest("GET", `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}page=${page}&limit=100`);
      const data = await response.json();
      const cards = data.cards || data;
      if (!Array.isArray(cards)) throw new Error("Unexpected card list response");
      allCards = [...allCards, ...cards];
      hasMore = data.totalPages ? page < data.totalPages : false;
      page++;
    }
    return allCards;
  };

  // Query for missing cards when in missing view mode (fetch all pages)
  const { data: missingCards, isLoading: missingCardsLoading, isError: missingCardsError, refetch: refetchMissingCards } = useQuery<CardWithSet[]>({
    queryKey: [`/api/missing-cards/${selectedSet}`, 'all-pages'],
    queryFn: () => fetchAllPages(`/api/missing-cards/${selectedSet}`),
    enabled: collectionView === "cards" && cardsViewMode === "missing" && selectedSet !== "all",
  });

  // Query for all cards in the selected set (for binder view - fetch all pages)
  // Keep query warm when viewing a specific set to avoid data loss on view toggle
  const { data: allSetCards, isLoading: allSetCardsLoading } = useQuery<CardWithSet[]>({
    queryKey: [`/api/sets/${selectedSet}/cards`, 'all-pages'],
    queryFn: () => fetchAllPages(`/api/sets/${selectedSet}/cards`),
    enabled: collectionView === "cards" && selectedSet !== "all",
  });

  // Handle favorite set toggle
  const handleFavoriteSet = (setId: number) => toggleFavoriteSet(setId);

  const ownership = useMemo(() => checklistOwnership(collection ?? []), [collection]);
  const selectedOwnership = ownership.get(Number(selectedSet));
  const selectedOwned = allSetCards && selectedOwnership
    ? allSetCards.flatMap(card => selectedOwnership.get(card.id) ?? [])
    : Array.from(selectedOwnership?.values() ?? []);

  // Get unique sets from collection with completion data
  const collectionSets = Array.from(new Set(collection?.map(item => item.card?.set?.id) || []))
    .map(setId => {
      const set = collection?.find(item => item.card?.set?.id === setId)?.card?.set;
      if (!set) return null;
      
      const ownedCards = ownership.get(setId)?.size ?? 0;
      const totalCards = cardSets?.find(s => s.id === setId)?.totalCards || 0;
      const completionPercentage = totalCards > 0 ? Math.round((ownedCards / totalCards) * 100) : 0;
      
      // Try to find a card image from collection, then fallback to any card from the set
      const collectionCard = collection?.find(item => item.card?.set?.id === setId && item.card?.frontImageUrl);
      const setFromCardSets = cardSets?.find(s => s.id === setId);
      
      return {
        ...set,
        ownedCards,
        totalCards,
        completionPercentage,
        firstCardImage: collectionCard?.card?.frontImageUrl || setFromCardSets?.imageUrl,
        isFavorite: favoriteSetIdSet.has(set.id)
      };
    })
    .filter((set): set is NonNullable<typeof set> => set !== null)
    .sort((a, b) => {
      // Sort favorites first
      if (a.isFavorite && !b.isFavorite) return -1;
      if (!a.isFavorite && b.isFavorite) return 1;
      // Then by completion percentage (highest first), then by year (newest first)
      if (a.completionPercentage !== b.completionPercentage) {
        return b.completionPercentage - a.completionPercentage;
      }
      return (b.year || 0) - (a.year || 0);
    });

  // Owned cards matching the search box, independent of set/mode context —
  // drives the search results shown from the sets overview and its count.
  // Deferred + memoized so typing stays smooth on large collections.
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const activeSearch = deferredSearchQuery.trim().toLowerCase();
  const searchMatches = useMemo(() => {
    if (!activeSearch) return [] as CollectionItem[];
    return (collection || []).filter(item => {
      if (!item.card) return false;
      const matchesSearch = (item.card.name || '').toLowerCase().includes(activeSearch) ||
        (item.card.set?.name || '').toLowerCase().includes(activeSearch) ||
        (item.card.cardNumber || '').toLowerCase().includes(activeSearch) ||
        (item.card.rarity || '').toLowerCase().includes(activeSearch);
      // On the subsets overview, Favorites means favorite subsets.
      const matchesFavorites = !showFavoritesOnly || favoriteSetIdSet.has(item.card.set?.id);
      return matchesSearch && matchesFavorites;
    });
  }, [collection, activeSearch, showFavoritesOnly, favoriteSetIdSet]);
  const matchingSetIds = useMemo(
    () => new Set(searchMatches.map(item => item.card?.set?.id).filter(Boolean)),
    [searchMatches]
  );
  const isSearchingSetsView = collectionView === "sets" && activeSearch.length > 0;
  const showFilteredSetTiles = isSearchingSetsView && searchResultMode === "sets";
  const favoriteSetCount = collectionSets.filter(set => set.isFavorite).length;
  const visibleSets = collectionSets.filter(set =>
    (!showFavoritesOnly || set.isFavorite) &&
    (!showFilteredSetTiles || matchingSetIds.has(set.id)));
  const isSetCardsView = collectionView === "cards" && selectedSet !== "all";
  const showBinder = binderViewMode === "binder" && !showFavoritesOnly;
  const SEARCH_RESULTS_CAP = 200;
  const cappedSearchMatches = searchMatches.length > SEARCH_RESULTS_CAP
    ? searchMatches.slice(0, SEARCH_RESULTS_CAP)
    : searchMatches;
  // Each NEW search starts in Cards mode (the expected default); the user's
  // toggle choice is preserved only while refining the same active search.
  const hasActiveQuery = searchQuery.trim().length > 0;
  useEffect(() => {
    if (hasActiveQuery) setSearchResultMode("cards");
  }, [hasActiveQuery]);

  // Get filtered cards based on view mode (owned vs missing)
  const filteredCards = (() => {
    if (cardsViewMode === "missing") {
      if (missingCardsLoading) return [];
      if (!missingCards) return [];
      
      let filtered = missingCards;
      
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        filtered = filtered.filter(card => 
          card.name.toLowerCase().includes(query) ||
          card.cardNumber.toLowerCase().includes(query) ||
          card.set.name.toLowerCase().includes(query)
        );
      }
      
      return filtered.sort((a, b) =>
        compareCardNumbers(a.cardNumber, b.cardNumber),
      );
    }
    
    // For owned cards (collection items)
    const filteredCollection = collection?.filter(item => {
      if (!item.card) return false;
      const matchesSearch = (item.card.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.card.set?.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.card.cardNumber || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.card.rarity || '').toLowerCase().includes(searchQuery.toLowerCase());
      
      const matchesSet = selectedSet === "all" || item.card.set?.id?.toString() === selectedSet;
      
      // Filter by favorites if enabled
      const matchesFavorites = !showFavoritesOnly || item.isFavorite;
      
      return matchesSearch && matchesSet && matchesFavorites;
    }).sort((a, b) => {
      if (a.isFavorite && !b.isFavorite) return -1;
      if (!a.isFavorite && b.isFavorite) return 1;
      return compareCardNumbers(a.card?.cardNumber, b.card?.cardNumber);
    }) || [];
    
    return filteredCollection;
  })();

  const removeFromCollectionMutation = useMutation({
    mutationFn: async (itemId: number) => {
      return apiRequest('DELETE', `/api/collection/${itemId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/collection'] });
      toast({ title: "Card removed from collection" });
    },
    onError: () => {
      toast({ title: "Failed to remove card", variant: "destructive" });
    }
  });

  const updateCollectionItemMutation = useMutation({
    mutationFn: async ({ itemId, updates }: { itemId: number; updates: any }) => {
      const response = await apiRequest('PATCH', `/api/collection/${itemId}`, updates);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/collection'] });
      toast({ title: "Collection item updated" });
    },
    onError: (error: Error) => {
      let errorMessage = "Failed to update collection item";
      let requiresShippingAddress = false;
      if (error.message) {
        const match = error.message.match(/\d+: (.+)/);
        if (match) {
          try {
            const parsed = JSON.parse(match[1]);
            if (parsed.message) {
              errorMessage = parsed.message;
            }
            if (parsed.requiresShippingAddress) {
              requiresShippingAddress = true;
            }
          } catch {
            errorMessage = match[1];
          }
        }
      }
      if (requiresShippingAddress) {
        toast({ 
          title: "Shipping Address Required", 
          description: "Please add your shipping address in your Profile settings before listing items for sale.",
          variant: "destructive",
          duration: 8000
        });
      } else {
        toast({ title: errorMessage, variant: "destructive" });
      }
    }
  });

  // Card favorites: optimistic so the star (and a Favorites-only list) responds
  // instantly; a failed save restores the previous state and says so.
  const toggleCardFavoriteMutation = useMutation({
    mutationFn: async ({ itemId, isFavorite }: { itemId: number; isFavorite: boolean }) => {
      const response = await apiRequest('PATCH', `/api/collection/${itemId}`, { isFavorite });
      return response.json();
    },
    onMutate: async ({ itemId, isFavorite }) => {
      await queryClient.cancelQueries({ queryKey: ['/api/collection'] });
      const previous = queryClient.getQueryData<CollectionItem[]>(['/api/collection']);
      queryClient.setQueryData<CollectionItem[]>(['/api/collection'], items =>
        items?.map(item => item.id === itemId ? { ...item, isFavorite } : item));
      return { previous };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(['/api/collection'], context.previous);
      toast({ title: "Couldn't update favorite", description: "Your change wasn't saved. Please try again.", variant: "destructive" });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/collection'] });
      queryClient.invalidateQueries({ queryKey: [VALUE_QUERY_KEY] });
    },
  });

  const addToCollectionMutation = useMutation({
    mutationFn: async (cardId: number) => {
      const response = await apiRequest('POST', '/api/collection', { cardId });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/collection'] });
      queryClient.invalidateQueries({ queryKey: ['/api/stats'] });
      toast({ title: "Card added to collection" });
    },
    onError: (error: Error) => {
      const msg = error.message || '';
      if (msg.includes('COLLECTION_LIMIT_REACHED')) {
        setShowUpgradeModal(true);
        return;
      }
      let errorMessage = "Failed to add card";
      const match = msg.match(/\d+: (.+)/);
      if (match) {
        try {
          const parsed = JSON.parse(match[1]);
          if (parsed.message) errorMessage = parsed.message;
        } catch {
          errorMessage = match[1];
        }
      }
      toast({ title: errorMessage, variant: "destructive" });
    }
  });

  // "Create '<term>' Binder" from the search results. Reuses the standard
  // binder build flow: create (or reuse a same-named) binder, then the bulk
  // search-add endpoint — the DB's unique (binder, card) index guarantees no
  // duplicate entries, so re-running just tops up missing matches.
  const hasPcBinderAccess = !!currentUser && (currentUser.plan === 'SUPER_HERO' || currentUser.isAdmin);
  const createSearchBinderMutation = useMutation({
    mutationFn: async (term: string) => {
      // Server-side atomic get-or-create (advisory-locked) — safe against
      // double-taps and multiple tabs. Binder names cap at 60 chars.
      const res = await apiRequest('POST', '/api/pc-binders/get-or-create', {
        name: term.slice(0, 60).trim(),
        category: 'Other',
      });
      const binder: { id: number; name: string; reused?: boolean } = await res.json();
      const bulkRes = await apiRequest('POST', `/api/pc-binders/${binder.id}/cards/bulk`, { search: term });
      const bulk = await bulkRes.json();
      return { binder, reused: !!binder.reused, added: bulk.added ?? 0 };
    },
    onSuccess: ({ binder, reused, added }) => {
      queryClient.invalidateQueries({ queryKey: ['/api/pc-binders'] });
      toast({
        title: reused ? `Updated "${binder.name}" binder` : `Created "${binder.name}" binder`,
        description: added > 0 ? `${added} matching card${added === 1 ? '' : 's'} added` : 'No new cards to add',
      });
      setLocation(`/pc-binders/${binder.id}`);
    },
    onError: (error: Error) => {
      const msg = error.message || '';
      if (msg.includes('SUPER_HERO_REQUIRED') || msg.includes('403')) {
        setShowUpgradeModal(true);
        return;
      }
      const match = msg.match(/\d+: (.+)/);
      let errorMessage = 'Failed to create binder';
      if (match) {
        try { errorMessage = JSON.parse(match[1]).message || errorMessage; } catch { errorMessage = match[1]; }
      }
      toast({ title: errorMessage, variant: 'destructive' });
    },
  });
  const handleCreateSearchBinder = () => {
    // Use the SETTLED term (what the results on screen reflect), not the raw
    // input — a quick type-and-tap must not build a binder for a different
    // term than the one displayed.
    const term = deferredSearchQuery.trim();
    if (term.length < 2) {
      toast({ title: 'Search term must be at least 2 characters', variant: 'destructive' });
      return;
    }
    if (!hasPcBinderAccess) {
      setShowUpgradeModal(true);
      return;
    }
    createSearchBinderMutation.mutate(term.slice(0, 100));
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="bg-white shadow-sm border-b border-gray-200 px-6 py-4">
          <h2 className="text-2xl font-bebas text-gray-900 tracking-wide">MY COLLECTION</h2>
        </div>
        <div className="p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
            {[...Array(8)].map((_, i) => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-0">
                  <div className="w-full h-64 bg-gray-200 rounded-t-lg"></div>
                  <div className="p-4 space-y-2">
                    <div className="h-4 bg-gray-200 rounded"></div>
                    <div className="h-3 bg-gray-200 rounded w-3/4"></div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const handleRemoveFromCollection = (itemId: number) => {
    removeFromCollectionMutation.mutate(itemId);
  };

  const handleCardClick = (item: CardWithSet | CollectionItem) => {
    // Handle both CardWithSet (missing cards) and CollectionItem (owned cards)
    let cardData: CardWithSet;
    
    if ('card' in item && item.card) {
      // This is a CollectionItem with nested card data
      cardData = {
        id: item.card.id,
        name: item.card.name,
        cardNumber: item.card.cardNumber,
        frontImageUrl: item.card.frontImageUrl,
        estimatedValue: item.card.estimatedValue,
        isInsert: item.card.isInsert,
        rarity: item.card.rarity,
        description: '',
        createdAt: new Date(),
        setId: item.card.set.id,
        variation: null,
        backImageUrl: null,
        set: item.card.set,
        alternateImages: null,
        lastImageSearchAttempt: null
      };
    } else if ('setId' in item) {
      // This is a CardWithSet (missing card or card from allCardsInSet)
      cardData = item as CardWithSet;
    } else {
      console.warn('Unexpected data structure in collection item:', item);
      return;
    }
    
    setSelectedCard(cardData);
    setIsModalOpen(true);
  };

  const handleToggleFavorite = (item: CollectionItem) => {
    toggleCardFavoriteMutation.mutate({ itemId: item.id, isFavorite: !item.isFavorite });
  };

  const handleToggleForSale = (itemId: number, isForSale: boolean) => {
    updateCollectionItemMutation.mutate({
      itemId,
      updates: { isForSale: !isForSale }
    });
  };

  const handleToggleSelection = (itemId: number) => {
    const newSelection = new Set(selectedItems);
    if (newSelection.has(itemId)) {
      newSelection.delete(itemId);
    } else {
      newSelection.add(itemId);
    }
    setSelectedItems(newSelection);
  };

  const handleToggleSelectionMode = () => {
    if (isSelectionMode) {
      // Exit selection mode and clear selections
      setIsSelectionMode(false);
      setSelectedItems(new Set());
    } else {
      // Enter selection mode
      setIsSelectionMode(true);
    }
  };

  const formatCondition = (condition: string) => {
    return condition
      .split('_')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  };

  // Helper functions to handle both CardWithSet and CollectionItem types
  const getCardId = (item: CardWithSet | CollectionItem): number => {
    return 'card' in item ? item.card.id : item.id;
  };

  const getCardName = (item: CardWithSet | CollectionItem): string => {
    return 'card' in item ? item.card.name : item.name;
  };

  const getImageUrl = (item: CardWithSet | CollectionItem): string | null => {
    return 'card' in item ? item.card.frontImageUrl : item.frontImageUrl;
  };

  const getEstimatedValue = (item: CardWithSet | CollectionItem): string | null => {
    return 'card' in item ? item.card.estimatedValue : item.estimatedValue;
  };

  const getCurrentPrice = (item: CardWithSet | CollectionItem): number | null => {
    // CollectionItems don't have currentPrice, only cards do
    return 'card' in item ? null : null;
  };

  const getSetName = (item: CardWithSet | CollectionItem): string => {
    return 'card' in item ? item.card.set.name : item.set.name;
  };

  const getCardNumber = (item: CardWithSet | CollectionItem): string => {
    return 'card' in item ? item.card.cardNumber : item.cardNumber;
  };

  const getIsInsert = (item: CardWithSet | CollectionItem): boolean => {
    return 'card' in item ? item.card.isInsert : item.isInsert;
  };

  const getCollectionCondition = (item: CollectionItem): string => {
    return item.condition;
  };

  const getCollectionQuantity = (item: CollectionItem): number => {
    return item.quantity;
  };

  const handleBulkAddToMarketplace = () => {
    if (selectedItems.size === 0) {
      toast({ title: "Please select items to add to marketplace", variant: "destructive" });
      return;
    }

    // Update all selected items to be for sale
    selectedItems.forEach(itemId => {
      updateCollectionItemMutation.mutate({
        itemId,
        updates: { isForSale: true }
      });
    });

    setSelectedItems(new Set());
    toast({ title: `Added ${selectedItems.size} items to marketplace` });
  };

  const handleSelectAll = () => {
    if (selectedItems.size === filteredCards.length) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(filteredCards.map(item => item.id)));
    }
  };

  if (!collection || collection.length === 0) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="bg-white shadow-sm border-b border-gray-200 px-6 py-4">
          <h2 className="text-2xl font-bebas text-gray-900 tracking-wide">MY COLLECTION</h2>
        </div>
        <div className="flex flex-col items-center justify-center p-12 text-center">
          <div className="w-24 h-24 bg-gray-200 rounded-full flex items-center justify-center mb-6">
            <Heart className="h-12 w-12 text-gray-400" />
          </div>
          <h3 className="text-xl font-semibold text-gray-900 mb-2">No Cards in Collection</h3>
          <p className="text-gray-600 mb-6 max-w-md">
            Start building your Marvel card collection by browsing available cards and adding them to your collection.
          </p>
          <Button 
            onClick={() => setLocation("/browse")}
            className="bg-red-600 hover:bg-red-700 text-white"
          >
            Browse Cards
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Sticky Header - flush with mobile header */}
      <div className="sticky top-[calc(4rem_+_var(--safe-area-top))] lg:top-0 z-20 bg-white shadow-sm border-b border-gray-200 px-4 sm:px-6 py-2 sm:py-3">
        <div className="flex flex-col gap-2">
          {/* Row 1: Title/Back + toggles */}
          <div className="flex items-center justify-between">
            {collectionView === "cards" && selectedSet !== "all" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCollectionView("sets");
                  setSelectedSet("all");
                }}
                className="border-gray-300 text-gray-700 hover:text-gray-900 hover:bg-gray-50"
              >
                <ArrowLeft className="h-4 w-4 mr-1" />
                Back to Sets
              </Button>
            ) : (
              <h2 className="text-lg sm:text-xl md:text-2xl font-bebas text-gray-900 tracking-wide">MY COLLECTION</h2>
            )}
            
            <div className="flex items-center gap-2 flex-shrink-0">
              {collectionView === "cards" && selectedSet !== "all" && (
                <div className="flex border border-gray-300 rounded-lg overflow-hidden">
                  <Button
                    variant={showBinder ? "default" : "ghost"}
                    size="sm"
                    aria-label="Binder view"
                    aria-pressed={showBinder}
                    onClick={() => { setBinderViewMode("binder"); setShowFavoritesOnly(false); }}
                    className={`rounded-none px-2 ${showBinder ? "text-white" : "text-gray-900"}`}
                  >
                    <BookOpen className="h-4 w-4" />
                  </Button>
                  <Button
                    variant={!showBinder ? "default" : "ghost"}
                    size="sm"
                    aria-label="Grid view"
                    aria-pressed={!showBinder}
                    onClick={() => setBinderViewMode("grid")}
                    className={`rounded-none px-2 ${!showBinder ? "text-white" : "text-gray-900"}`}
                  >
                    <Grid3X3 className="h-4 w-4" />
                  </Button>
                </div>
              )}
              {!(collectionView === "cards" && selectedSet !== "all") && (
                <div className="flex border border-gray-300 rounded-lg overflow-hidden">
                  <Button
                    variant={viewMode === "grid" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("grid")}
                    className={`rounded-none px-2 ${viewMode === "grid" ? "text-white" : "text-gray-900"}`}
                  >
                    <Grid3X3 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant={viewMode === "list" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("list")}
                    className={`rounded-none px-2 ${viewMode === "list" ? "text-white" : "text-gray-900"}`}
                  >
                    <List className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </div>
          
          {/* Row 2: Search + Favorites (wraps rather than pushing buttons off narrow screens) */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[140px] max-w-[280px]">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
              <Input
                placeholder="Search your collection..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 w-full bg-white text-gray-900 placeholder:text-gray-500"
              />
            </div>
            
            <button
              type="button"
              aria-pressed={showFavoritesOnly}
              title={showFavoritesOnly ? "Showing favorites only. Tap to show everything." : "Show favorites only"}
              onClick={() => {
                const next = !showFavoritesOnly;
                setShowFavoritesOnly(next);
                // Only owned cards can be favorites.
                if (next) setCardsViewMode("owned");
              }}
              className="mcv-fav-toggle"
              data-testid="button-favorites-filter"
            >
              <Star className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Favorites</span>
              {showFavoritesOnly && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            </button>

            {selectedSet !== "all" && (
              <Button
                size="sm"
                onClick={() => setShowShareModal(true)}
                className="bg-red-600 hover:bg-red-700 text-white border-2 border-red-600"
              >
                <Share2 className="h-4 w-4 mr-1" />
                <span className="hidden sm:inline">Share Binder</span>
                <span className="sm:hidden">Share</span>
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setLocation("/collection/value")} className="rounded-full border-red-200 bg-red-50 text-red-700">Most valuable</Button>
            <Select value={collectionSort} onValueChange={(value: "existing" | "desc" | "asc") => {
              setCollectionSort(value);
              if (value !== "existing") setCardsViewMode("owned");
            }}>
              <SelectTrigger aria-label="Collection sort" className="w-full sm:w-[210px] bg-white text-gray-900"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="existing">Default collection order</SelectItem>
                <SelectItem value="desc">Value: High → Low</SelectItem>
                <SelectItem value="asc">Value: Low → High</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-sm text-gray-600 [&>span]:whitespace-nowrap [&>span.mcv-wrap]:whitespace-normal">
          {selectedSet !== "all" && collectionView === "cards" ? (
            <>
              {(() => {
                const ownedCount = selectedOwned.length;
                const totalCount = allSetCards?.length ?? cardSets?.find(s => s.id.toString() === selectedSet)?.totalCards ?? 0;
                const missingCount = Math.max(0, totalCount - ownedCount);
                return (
                  <>
                    <span className="text-green-600 font-medium">Owned: {ownedCount}</span>
                    <span>•</span>
                    <span className="text-red-500 font-medium">Missing: {missingCount}</span>
                    <span>•</span>
                    <span>Total: {totalCount}</span>
                  </>
                );
              })()}
            </>
          ) : (
            <span>{collection?.length || 0} cards in collection</span>
          )}
          {showFavoritesOnly && collectionSort === "existing" && !(collectionView === "sets" ? isSearchingSetsView : Boolean(searchQuery.trim())) && (
            <>
              <span>•</span>
              <span className="mcv-fav-summary" data-testid="text-favorites-summary">
                {isSetCardsView
                  ? `Showing ${filteredCards.length} favorite card${filteredCards.length === 1 ? '' : 's'}`
                  : `Showing ${favoriteSetCount} favorite subset${favoriteSetCount === 1 ? '' : 's'}`}
              </span>
            </>
          )}
          {(collectionView === "sets" ? isSearchingSetsView : Boolean(searchQuery.trim())) && (
            <>
              <span>•</span>
              <span className="mcv-wrap break-words min-w-0">
                {collectionView === "sets"
                  ? (searchResultMode === "sets"
                      ? `${matchingSetIds.size} set${matchingSetIds.size === 1 ? '' : 's'} with matches`
                      : `${searchMatches.length} matching "${deferredSearchQuery.trim()}"`)
                  : `${filteredCards.length} ${showFavoritesOnly ? 'favorite ' : ''}matching "${searchQuery.trim()}"`}
              </span>
            </>
          )}
          {FEATURE_FLAGS.MARKETPLACE_ENABLED && (
            <>
              <span>•</span>
              <span>{collection?.filter(item => 'isForSale' in item ? item.isForSale : false).length || 0} listed for sale</span>
            </>
          )}
        </div>
      </div>

      <div className="p-4 sm:p-6">
        {collectionSort !== "existing" && cardsViewMode !== "missing" ? (
          <CollectionValueList
            key={`${collectionSort}-${selectedSet}-${deferredSearchQuery}-${showFavoritesOnly}`}
            controlledOrder={collectionSort}
            filters={{ search: deferredSearchQuery, setId: selectedSet === "all" ? undefined : Number(selectedSet), favorite: showFavoritesOnly }}
          />
        ) : collectionView === "cards" ? (
          <>
            
            {selectedSet !== "all" && cardsViewMode === "owned" && showBinder ? (
              allSetCardsLoading || !cardSets ? (
                <div className="relative rounded-2xl p-4 sm:p-6" style={{ background: 'linear-gradient(135deg, #1e1e2f 0%, #141422 50%, #0d0d1a 100%)' }}>
                  <div className="grid grid-cols-3 gap-2 sm:gap-3">
                    {[...Array(9)].map((_, i) => (
                      <div key={i} className="aspect-[2.5/3.5] rounded-lg bg-gray-700/50 animate-pulse" />
                    ))}
                  </div>
                  <div className="mt-4 text-center text-white/60 text-sm">Loading binder...</div>
                </div>
              ) : (
                <BinderView
                  ownedCards={selectedOwned}
                  allCardsInSet={allSetCards || []}
                  totalCardsInSet={allSetCards?.length || 0}
                  setName={cardSets?.find(s => s.id.toString() === selectedSet)?.name || ""}
                  onCardClick={(item) => {
                    if ('card' in item) {
                      handleCardClick(item as CollectionItem);
                    } else {
                      setSelectedCard(item as CardWithSet);
                      setIsModalOpen(true);
                    }
                  }}
                />
              )
            ) : cardsViewMode === "missing" && missingCardsLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {[...Array(8)].map((_, i) => (
                <Card key={i} className="animate-pulse">
                  <CardContent className="p-0">
                    <div className="w-full h-64 bg-gray-200 rounded-t-lg"></div>
                    <div className="p-4 space-y-2">
                      <div className="h-4 bg-gray-200 rounded"></div>
                      <div className="h-3 bg-gray-200 rounded w-3/4"></div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : cardsViewMode === "missing" && missingCardsError ? (
            <div className="text-center py-12 space-y-3">
              <p className="text-gray-300">We couldn't load the missing cards for this set.</p>
              <Button variant="outline" onClick={() => refetchMissingCards()}>Try again</Button>
            </div>
          ) : cardsViewMode === "missing" && (!missingCards || missingCards.length === 0) ? (
            <div className="text-center py-12">
              <p className="text-gray-300">You own every card in this set.</p>
            </div>
          ) : showFavoritesOnly && filteredCards.length === 0 ? (
            <FavoritesEmptyState
              level="cards"
              search={searchQuery.trim()}
              hasFavorites={(collection || []).some(item => item.isFavorite && (selectedSet === "all" || item.card?.set?.id?.toString() === selectedSet))}
              onShowAll={() => setShowFavoritesOnly(false)}
              onClearSearch={() => setSearchQuery("")}
            />
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {filteredCards.map((item) => (
            <Card 
              key={getCardId(item)} 
              className="group hover:shadow-lg transition-all duration-200 cursor-pointer relative"
              onClick={() => handleCardClick(item)}
            >
              <CardContent className="p-0">
                {/* Selection Checkbox - Only visible in selection mode */}
                {isSelectionMode && (
                  <div 
                    className="absolute top-2 left-2 z-10"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleSelection(item.id);
                    }}
                  >
                    <Checkbox 
                      checked={selectedItems.has(item.id)}
                      className="bg-white/80 border-2"
                    />
                  </div>
                )}

                {/* Sale Status and Favorite - Only for owned cards */}
                {'card' in item && (
                  <div className="absolute top-2 right-2 z-10 flex gap-1">
                    {FEATURE_FLAGS.MARKETPLACE_ENABLED && item.isForSale && (
                      <Badge className="bg-green-100 text-green-800 text-xs px-2 py-1">
                        For Sale
                      </Badge>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleFavorite(item);
                      }}
                      type="button"
                      aria-pressed={item.isFavorite}
                      aria-label={item.isFavorite ? "Remove card from favorites" : "Add card to favorites"}
                      className={`p-1 rounded-full transition-colors ${
                        item.isFavorite 
                          ? 'bg-yellow-500 text-white' 
                          : 'bg-white/80 text-gray-400 hover:text-yellow-500'
                      }`}
                    >
                      <Star className={`w-4 h-4 ${item.isFavorite ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                )}

                {/* Card Image */}
                <div className="relative aspect-[2.5/3.5] bg-gray-100 rounded-t-lg overflow-hidden">
                  {getImageUrl(item) ? (
                    <img
                      src={getImageUrl(item) ?? ''}
                      alt={getCardName(item)}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-red-100 to-red-200 flex items-center justify-center">
                      <span className="text-red-600 font-bold text-xs text-center px-2">
                        {getCardName(item)}
                      </span>
                    </div>
                  )}

                  {/* Badges */}
                  <div className="absolute bottom-2 left-2 flex gap-1">
                    {('card' in item ? item.card.isInsert : item.isInsert) && (
                      <div className="bg-purple-600 text-white rounded-full w-5 h-5 flex items-center justify-center">
                        <span className="text-xs">💎</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Info */}
                <div className="p-3 space-y-1">
                  <h3 className="font-semibold text-sm text-gray-900 line-clamp-2 leading-tight">
                    {getCardName(item)}
                  </h3>
                  <p className="text-xs text-gray-600">
                    {cardSetLabel(getSetName(item))} #{getCardNumber(item)}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-1 mt-2">
                    <div className="flex gap-1">
                      {'card' in item ? (
                        <Badge className="bg-blue-100 text-blue-800 text-xs border-blue-200">
                          {formatCondition(getCollectionCondition(item))}
                        </Badge>
                      ) : (
                        <Badge className="bg-red-100 text-red-800 text-xs border-red-200">
                          Missing
                        </Badge>
                      )}
                      {'card' in item && getCollectionQuantity(item) > 1 && (
                        <Badge className="bg-orange-100 text-orange-800 text-xs border-orange-200">
                          Qty: {getCollectionQuantity(item)}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <CardValue 
                        cardId={getCardId(item)} 
                        estimatedValue={getEstimatedValue(item)}
                        currentPrice={getCurrentPrice(item)}
                        showRefresh={true}
                      />
                      {'card' in item ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveFromCollection(item.id);
                          }}
                          className="h-6 w-6 p-0 hover:bg-red-100"
                        >
                          <Trash2 className="h-3 w-3 text-gray-400 hover:text-red-600" />
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            addToCollectionMutation.mutate(item.id);
                          }}
                          className="h-6 w-6 p-0 hover:bg-green-100"
                          title="Add to Collection"
                        >
                          <Plus className="h-3 w-3 text-green-600" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
            // List View
            <div className="space-y-3">
              {filteredCards.map((item) => (
                <Card 
                  key={item.id} 
                  className="group hover:shadow-md transition-all duration-200 cursor-pointer"
                  onClick={() => handleCardClick(item)}
                >
                  <CardContent className="p-3">
                    <div className="flex items-center gap-3">
                      {/* Selection Checkbox */}
                      {isSelectionMode && (
                        <div 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleSelection(item.id);
                          }}
                        >
                          <Checkbox 
                            checked={selectedItems.has(item.id)}
                            className="border-2"
                          />
                        </div>
                      )}

                      {/* Card Thumbnail */}
                      <div className="w-14 h-20 bg-gray-100 rounded overflow-hidden flex-shrink-0">
                        {('card' in item ? item.card.frontImageUrl : item.frontImageUrl) ? (
                          <img
                            src={('card' in item ? item.card.frontImageUrl : item.frontImageUrl) ?? ''}
                            alt={'card' in item ? formatCardName(item.card.name) : formatCardName(item.name)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-red-100 to-red-200 flex items-center justify-center">
                            <span className="text-red-600 font-bold text-xs text-center px-1">
                              {formatCardName(('card' in item ? item.card.name : item.name)).substring(0, 8)}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Card Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between">
                          <div className="flex-1 min-w-0 pr-2">
                            <h3 className="font-semibold text-gray-900 text-sm leading-tight mb-1">
                              {formatCardName('card' in item ? item.card.name : item.name)}
                            </h3>
                            <p className="text-xs text-gray-500 mb-1">
                              {'card' in item ? item.card.set.year + ' ' + formatSetName(item.card.set.name) : item.set.year + ' ' + formatSetName(item.set.name)}
                            </p>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-medium text-gray-600">
                                #{'card' in item ? item.card.cardNumber : item.cardNumber}
                              </span>
                              {('card' in item ? item.card.isInsert : item.isInsert) && (
                                <div className="bg-purple-600 text-white rounded-full w-4 h-4 flex items-center justify-center">
                                  <span className="text-[10px]">💎</span>
                                </div>
                              )}
                              {'card' in item && item.quantity > 1 && (
                                <Badge className="bg-orange-100 text-orange-800 text-[10px] px-1 py-0">
                                  x{item.quantity}
                                </Badge>
                              )}
                            </div>
                          </div>

                          {/* Card Value and Status */}
                          <div className="flex flex-col items-end gap-1">
                            <div className="text-sm font-medium">
                              <CardValue 
                                cardId={'card' in item ? item.card.id : item.id} 
                                estimatedValue={getEstimatedValue(item)}
                                currentPrice={getCurrentPrice(item)}
                                showRefresh={false}
                              />
                            </div>
                            
                            <div className="flex items-center gap-2">
                              {'card' in item ? (
                                <div className="p-1 rounded-full bg-green-500 text-white">
                                  <Check className="w-3 h-3" />
                                </div>
                              ) : (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const cardId = 'card' in item ? item.card.id : item.id;
                                    addToCollectionMutation.mutate(cardId);
                                  }}
                                  className="p-1 rounded-full bg-green-100 text-green-600 hover:bg-green-200 hover:text-green-700"
                                  title="Add to Collection"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              )}
                              
                              {'card' in item && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleFavorite(item);
                                  }}
                                  type="button"
                                  aria-pressed={item.isFavorite}
                                  aria-label={item.isFavorite ? "Remove card from favorites" : "Add card to favorites"}
                                  className={`p-1 rounded-full transition-colors ${
                                    item.isFavorite 
                                      ? 'bg-yellow-500 text-white' 
                                      : 'bg-gray-200 text-gray-400 hover:text-yellow-500'
                                  }`}
                                >
                                  <Star className={`w-3 h-3 ${item.isFavorite ? 'fill-current' : ''}`} />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          </>
        ) : (
          // Sets View
          <>
          {isSearchingSetsView && (
            <div className="mb-4 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex border border-gray-300 rounded-lg overflow-hidden">
                <Button
                  variant={searchResultMode === "cards" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setSearchResultMode("cards")}
                  className={`rounded-none px-3 ${searchResultMode === "cards" ? "text-white" : "text-gray-900"}`}
                >
                  Cards ({searchMatches.length})
                </Button>
                <Button
                  variant={searchResultMode === "sets" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setSearchResultMode("sets")}
                  className={`rounded-none px-3 ${searchResultMode === "sets" ? "text-white" : "text-gray-900"}`}
                >
                  Sets ({matchingSetIds.size})
                </Button>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <Button
                  size="sm"
                  onClick={handleCreateSearchBinder}
                  disabled={
                    createSearchBinderMutation.isPending ||
                    deferredSearchQuery.trim().length < 2 ||
                    searchQuery.trim().toLowerCase() !== activeSearch
                  }
                  className="bg-[#f73f32] hover:bg-red-700 text-white max-w-full truncate"
                  data-testid="button-create-search-binder"
                >
                  {createSearchBinderMutation.isPending
                    ? "Building binder..."
                    : `Create "${deferredSearchQuery.trim().slice(0, 20)}${deferredSearchQuery.trim().length > 20 ? '…' : ''}" Binder`}
                </Button>
                <button
                  onClick={() => setSearchQuery("")}
                  className="text-sm text-gray-500 hover:text-gray-800 underline"
                >
                  Clear search
                </button>
              </div>
            </div>
          )}
          {isSearchingSetsView && searchResultMode === "cards" ? (
            searchMatches.length === 0 && showFavoritesOnly ? (
              <FavoritesEmptyState
                level="sets"
                search={deferredSearchQuery.trim()}
                hasFavorites={favoriteSetCount > 0}
                onShowAll={() => setShowFavoritesOnly(false)}
                onClearSearch={() => setSearchQuery("")}
              />
            ) : searchMatches.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-gray-600">No cards in your collection match "{searchQuery}".</p>
                <p className="text-sm text-gray-500 mt-1">Search checks card name, set name, card number, and rarity.</p>
              </div>
            ) : viewMode === "grid" ? (
              <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {cappedSearchMatches.map((item) => (
                  <Card
                    key={item.id}
                    className="group hover:shadow-lg transition-all duration-200 cursor-pointer"
                    onClick={() => handleCardClick(item)}
                  >
                    <CardContent className="p-0">
                      <div className="relative aspect-[2.5/3.5] bg-gray-100 rounded-t-lg overflow-hidden">
                        {item.card?.frontImageUrl ? (
                          <img
                            src={item.card.frontImageUrl}
                            alt={item.card?.name || ''}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-red-100 to-red-200 flex items-center justify-center">
                            <span className="text-red-600 font-bold text-xs text-center px-2">{item.card?.name}</span>
                          </div>
                        )}
                        {(item.quantity || 1) > 1 && (
                          <Badge className="absolute top-2 right-2 bg-gray-900/80 text-white">x{item.quantity}</Badge>
                        )}
                      </div>
                      <div className="p-3 space-y-1">
                        <h3 className="font-semibold text-gray-900 text-sm line-clamp-2 leading-tight">{item.card?.name}</h3>
                        <p className="text-xs text-gray-600 line-clamp-1">{formatSetName(item.card?.set?.name || '')}</p>
                        <p className="text-xs text-gray-500">#{item.card?.cardNumber}</p>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
              {searchMatches.length > SEARCH_RESULTS_CAP && (
                <p className="mt-4 text-center text-sm text-gray-500">
                  Showing first {SEARCH_RESULTS_CAP} of {searchMatches.length} matches — refine your search to narrow results.
                </p>
              )}
              </>
            ) : (
              <>
              <div className="space-y-3">
                {cappedSearchMatches.map((item) => (
                  <Card
                    key={item.id}
                    className="group hover:shadow-md transition-all duration-200 cursor-pointer"
                    onClick={() => handleCardClick(item)}
                  >
                    <CardContent className="p-3 sm:p-4">
                      <div className="flex items-center gap-3 sm:gap-4">
                        <div className="w-12 h-16 bg-gray-100 rounded overflow-hidden flex-shrink-0">
                          {item.card?.frontImageUrl ? (
                            <img src={item.card.frontImageUrl} alt={item.card?.name || ''} loading="lazy" className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full bg-gradient-to-br from-red-100 to-red-200" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-semibold text-gray-900 truncate">{item.card?.name}</h3>
                          <p className="text-sm text-gray-600 truncate">{formatSetName(cardSetLabel(item.card?.set?.name))} • #{item.card?.cardNumber}</p>
                        </div>
                        {(item.quantity || 1) > 1 && (
                          <Badge className="bg-gray-900/80 text-white flex-shrink-0">x{item.quantity}</Badge>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
              {searchMatches.length > SEARCH_RESULTS_CAP && (
                <p className="mt-4 text-center text-sm text-gray-500">
                  Showing first {SEARCH_RESULTS_CAP} of {searchMatches.length} matches — refine your search to narrow results.
                </p>
              )}
              </>
            )
          ) : showFavoritesOnly && visibleSets.length === 0 ? (
            <FavoritesEmptyState
              level="sets"
              search={isSearchingSetsView ? deferredSearchQuery.trim() : ""}
              hasFavorites={favoriteSetCount > 0}
              onShowAll={() => setShowFavoritesOnly(false)}
              onClearSearch={() => setSearchQuery("")}
            />
          ) : isSearchingSetsView && searchResultMode === "sets" && matchingSetIds.size === 0 ? (
            <div className="text-center py-12">
              <p className="text-gray-600">None of your sets contain cards matching "{searchQuery}".</p>
            </div>
          ) : (
          <>
          {!isSearchingSetsView && collectionSets.length > 0 && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              <Share2 className="h-4 w-4 shrink-0 text-red-600" />
              <span>
                Show off a binder! Open any set below and tap{" "}
                <span className="font-semibold">Share Binder</span> to share it — and earn XP.
              </span>
            </div>
          )}
          {viewMode === "grid" ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {visibleSets.map((set) => (
              <Card 
                key={set.id} 
                className="group hover:shadow-lg transition-all duration-200 cursor-pointer"
                onClick={() => {
                  setCollectionView("cards");
                  setSelectedSet(set.id.toString());
                }}
              >
                <CardContent className="p-0">
                  {/* Set Image */}
                  <div className="relative aspect-[3/4] bg-gray-100 rounded-t-lg overflow-hidden">
                    {set.firstCardImage ? (
                      <img
                        src={set.firstCardImage}
                        alt={formatSetName(set.name)}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-red-100 to-red-200 flex items-center justify-center">
                        <span className="text-red-600 font-bold text-sm text-center px-4">
                          {formatSetName(set.name)}
                        </span>
                      </div>
                    )}
                    
                    {/* Favorite Button */}
                    <button
                      type="button"
                      aria-pressed={set.isFavorite}
                      aria-label={set.isFavorite ? `Remove ${formatSetName(set.name)} from favorite subsets` : `Add ${formatSetName(set.name)} to favorite subsets`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleFavoriteSet(set.id);
                      }}
                      className={`absolute top-2 left-2 p-1.5 rounded-full transition-colors ${
                        set.isFavorite 
                          ? 'bg-yellow-500 text-white' 
                          : 'bg-white/80 text-gray-400 hover:text-yellow-500'
                      }`}
                    >
                      <Star className={`w-4 h-4 ${set.isFavorite ? 'fill-current' : ''}`} />
                    </button>
                    
                    {/* Completion Badge */}
                    <div className="absolute top-2 right-2">
                      <Badge 
                        className={`text-white font-bold ${
                          set.completionPercentage === 100 
                            ? 'bg-green-600' 
                            : set.completionPercentage >= 75 
                            ? 'bg-blue-600' 
                            : set.completionPercentage >= 50 
                            ? 'bg-yellow-600' 
                            : 'bg-gray-600'
                        }`}
                      >
                        {set.completionPercentage}%
                      </Badge>
                    </div>
                  </div>

                  {/* Set Info */}
                  <div className="p-4 space-y-3">
                    <div>
                      <h3 className="font-semibold text-gray-900 leading-tight">
                        {formatSetName(set.name)}
                      </h3>
                      <p className="text-sm text-gray-600">{set.year}</p>
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap justify-between items-center gap-x-2 text-sm">
                        <span className="text-gray-600">Progress</span>
                        <span className="font-medium text-gray-900">
                          {set.ownedCards} of {set.totalCards}
                        </span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-2">
                        <div 
                          className={`h-2 rounded-full transition-all duration-300 ${
                            set.completionPercentage === 100 
                              ? 'bg-green-600' 
                              : set.completionPercentage >= 75 
                              ? 'bg-blue-600' 
                              : set.completionPercentage >= 50 
                              ? 'bg-yellow-600' 
                              : 'bg-gray-600'
                          }`}
                          style={{ width: `${set.completionPercentage}%` }}
                        />
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex gap-2 pt-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 min-w-0 px-1 text-xs text-white bg-green-600 border-green-600 hover:bg-green-700 hover:text-white"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollectionView("cards");
                          setSelectedSet(set.id.toString());
                          setCardsViewMode("owned");
                        }}
                      >
                        Owned
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 min-w-0 px-1 text-xs text-white bg-[#f73f32] border-[#f73f32] hover:bg-red-700 hover:text-white"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollectionView("cards");
                          setSelectedSet(set.id.toString());
                          setCardsViewMode("missing");
                          setShowFavoritesOnly(false);
                        }}
                      >
                        Missing
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
              ))}
            </div>
          ) : (
            // Sets List View
            <div className="space-y-6">
              {visibleSets.map((set) => (
                <Card 
                  key={set.id} 
                  className="group hover:shadow-md transition-all duration-200 cursor-pointer"
                  onClick={() => {
                    setCollectionView("cards");
                    setSelectedSet(set.id.toString());
                  }}
                >
                  <CardContent className="p-4 md:p-6">
                    <div className="flex items-center gap-4 md:gap-6">
                      {/* Set Thumbnail */}
                      <div className="w-20 h-28 md:w-16 md:h-22 bg-gray-100 rounded overflow-hidden flex-shrink-0">
                        {set.firstCardImage ? (
                          <img
                            src={set.firstCardImage}
                            alt={formatSetName(set.name)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-red-100 to-red-200 flex items-center justify-center">
                            <span className="text-red-600 font-bold text-xs text-center px-1">
                              {formatSetName(set.name).substring(0, 10)}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Set Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <h3 className="font-semibold text-gray-900 text-lg md:text-base">{formatSetName(set.name)}</h3>
                            <p className="text-sm text-gray-600 mt-1">{set.year}</p>
                            
                            {/* Progress Bar */}
                            <div className="space-y-2 mt-3">
                              <div className="flex flex-wrap justify-between items-center gap-x-2 text-sm">
                                <span className="text-gray-600">Progress</span>
                                <span className="font-medium text-gray-900">
                                  {set.ownedCards} of {set.totalCards} ({set.completionPercentage}%)
                                </span>
                              </div>
                              <div className="w-full bg-gray-200 rounded-full h-2.5">
                                <div 
                                  className={`h-2.5 rounded-full transition-all duration-300 ${
                                    set.completionPercentage === 100 
                                      ? 'bg-green-600' 
                                      : set.completionPercentage >= 75 
                                      ? 'bg-blue-600' 
                                      : set.completionPercentage >= 50 
                                      ? 'bg-yellow-600' 
                                      : 'bg-gray-600'
                                  }`}
                                  style={{ width: `${set.completionPercentage}%` }}
                                />
                              </div>
                            </div>
                          </div>

                          {/* Actions */}
                          <div className="flex items-center gap-2 w-full md:w-auto md:ml-4">
                            <div className="flex rounded-lg overflow-hidden w-full">
                              <Button
                                variant="default"
                                size="sm"
                                className="rounded-none bg-green-600 text-white hover:bg-green-700 text-sm md:text-xs px-4 md:px-3 flex-1 md:flex-none"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCollectionView("cards");
                                  setSelectedSet(set.id.toString());
                                  setCardsViewMode("owned");
                                }}
                              >
                                Owned
                              </Button>
                              <Button
                                variant="default"
                                size="sm"
                                className="rounded-none bg-[#f73f32] text-white hover:bg-red-700 text-sm md:text-xs px-4 md:px-3 flex-1 md:flex-none"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCollectionView("cards");
                                  setSelectedSet(set.id.toString());
                                  setCardsViewMode("missing");
                                  setShowFavoritesOnly(false);
                          setShowFavoritesOnly(false);
                                }}
                              >
                                Missing
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          </>
          )}
          </>
        )}
      </div>

      <CardDetailModal
        card={selectedCard}
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setSelectedCard(null);
        }}
        isInCollection={selectedCard ? !!collection?.find(item => item.card.id === selectedCard.id) : false}
        collectionItemId={selectedCard ? collection?.find(item => item.card.id === selectedCard.id)?.id : undefined}
        collectionQuantity={selectedCard ? collection?.find(item => item.card.id === selectedCard.id)?.quantity : undefined}
        onAddToCollection={() => {
          if (selectedCard) {
            addToCollectionMutation.mutate(selectedCard.id);
          }
        }}
        onRemoveFromCollection={() => {
          if (selectedCard) {
            const collectionItem = collection?.find(item => item.card.id === selectedCard.id);
            if (collectionItem) {
              handleRemoveFromCollection(collectionItem.id);
              setIsModalOpen(false);
              setSelectedCard(null);
            }
          }
        }}
        onCardUpdate={(updatedCard) => setSelectedCard(updatedCard)}
      />

      {selectedSet !== "all" && (
        <ShareBinderModal
          isOpen={showShareModal}
          onClose={() => setShowShareModal(false)}
          cardSetId={parseInt(selectedSet)}
          setName={cardSets?.find(s => s.id.toString() === selectedSet)?.name || ""}
          mainSetName={(() => {
            const cs = cardSets?.find(s => s.id.toString() === selectedSet);
            if (!cs?.mainSetId || !mainSetsData) return undefined;
            return mainSetsData.find(ms => ms.id === cs.mainSetId)?.name;
          })()}
        />
      )}

      <UpgradeModal
        isOpen={showUpgradeModal}
        onClose={() => setShowUpgradeModal(false)}
        currentPlan={currentUser?.plan || 'SIDE_KICK'}
        trigger="limit_reached"
      />
    </div>
  );
}