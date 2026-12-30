import { CardCrop } from "@/components/CardCrop";
import { scanFileError } from "@/lib/scanRecovery";
import { availableIds, orderedIds, type Step } from "./card-sequence";
import { useCardNavigation } from "./card-navigation";
import { useState, useEffect, useLayoutEffect, useRef, useMemo } from "react";
import { evidenceLabel, priceBasisLabel } from "@/lib/pricingLabels";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Check, Heart, Star, RotateCcw, Edit, Trash2, Save, X, RefreshCw, ExternalLink, Image, Upload, Camera, ChevronDown, ChevronUp, Settings, MoreVertical, ShoppingCart, TrendingUp } from "lucide-react";
import { FEATURE_FLAGS } from "@/lib/featureFlags";
import { buildInputFromCard, openEbaySearch } from "@/lib/ebayAffiliate";
import { EpnDisclosure } from "@/components/EpnDisclosure";
import { useAppStore } from "@/lib/store";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { convertGoogleDriveUrl } from "@/lib/utils";
import { getCardAuraTier, type AuraTier } from "@/lib/cardAura";
import type { CardWithSet, MainSet } from "@shared/schema";
import { catalogQueryOptions } from "@/lib/catalogQueryOptions";
import { getCardSetIdentity } from "@/lib/setDisplayName";
import { useCardPricing, useRefreshCardPricing } from "@/hooks/useCardPricing";
import { auth } from "@/lib/firebase";
import noCardImagePlaceholder from "@assets/image_1784478496002.png";
import { formatCardName } from "@/lib/formatTitle";
import { CardDetailImage } from "./card-detail-image";
import { CardCollectionFooter } from "./card-collection-footer";
import { invalidateCollectionValues } from "@/lib/collectionValue";

interface CardDetailModalProps {
  sequence?: readonly Entry[];
  previewImage?: (id: number) => string | null | undefined;
  pagination?: { total?: number; load: (page: number) => Promise<{ rows: Entry[]; more: boolean; inList?: boolean }> };
  card: CardWithSet | null;
  isOpen: boolean;
  onClose: () => void;
  isInCollection?: boolean;
  isInWishlist?: boolean;
  collectionItemId?: number;
  collectionQuantity?: number;
  onAddToCollection?: () => void;
  onAddToWishlist?: () => void;
  onRemoveFromCollection?: () => void;
  onRemoveFromWishlist?: () => void;
  onCardUpdate?: (updatedCard: CardWithSet) => void;
}

export function CardDetailModal(props: CardDetailModalProps) {
  if (!props.isOpen || !props.card) return null;
  return <CardSession key={props.card.id} {...props} card={props.card} />;
}

type Entry = CardWithSet | number;
const entryId = (entry: Entry) => typeof entry === 'number' ? entry : entry.id;
function CardSession(props: CardDetailModalProps & { card: CardWithSet }) {
  const { card: first, sequence = [], pagination, onClose } = props;
  const [order, setOrder] = useState(() => orderedIds(sequence.map(entryId), first.id));
  const [current, setCurrent] = useState(first.id);
  const [direction, setDirection] = useState<Step | 0>(0);
  const [edited, setEdited] = useState(new Map<number, CardWithSet>());
  const [locked, setLocked] = useState(false);
  const [footerLocked, setFooterLocked] = useState(false);
  const [extra, setExtra] = useState<Entry[]>([]);
  const [page, setPage] = useState(1);
  const [finished, setFinished] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const fetching = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const entries = useMemo(() => new Map([...sequence, ...extra].map(row => [entryId(row), row])), [sequence, extra]);
  const visible = useMemo(() => availableIds(order, current, new Set(entries.keys())), [order, current, entries]);
  const index = visible.indexOf(current);
  const more = !!pagination && !finished && order.length > 0;
  // Keep a removed card available until the collector moves away from it.
  const last = useRef<Entry>(first);
  const entry = entries.get(current);
  const row = edited.get(current) ?? (current === first.id && (!entry || typeof entry === 'number') ? first : entry)
    ?? (entryId(last.current) === current ? last.current : current);
  useLayoutEffect(() => { last.current = row; }, [row]);
  const detail = useQuery<CardWithSet>({
    queryKey: ['/api/cards', current], enabled: typeof row === 'number', staleTime: 60_000, retry: false,
    queryFn: async ({signal}) => {
      const result = await (await apiRequest('GET', `/api/cards/${current}`, undefined, signal)).json();
      if (result.id !== current) throw new Error('Unexpected card');
      return result;
    },
  });
  const card = typeof row === 'number' ? detail.data : row;
  async function move(step: Step) {
    if (fetching.current) return;
    setError(false);
    let next = visible[index + step];
    if (next === undefined && step === 1 && more && pagination) {
      fetching.current = true;
      setLoading(true);
      try {
        const result = await pagination.load(page + 1);
        const ids = [...new Set([...order, ...result.rows.map(entryId)])];
        next = ids[order.length];
        if (next === undefined && result.more) throw new Error('Page contained no new cards');
        setOrder(ids);
        // Infinite lists already retain the new page. Only standalone searches
        // need to keep their additional rows locally.
        if (!result.inList) setExtra(old => old.concat(result.rows.filter(item => !entries.has(entryId(item)))));
        setFinished(!result.more);
        setPage(page + 1);
      } catch { setError(true); return; }
      finally { fetching.current = false; setLoading(false); }
    }
    if (next === undefined) return;
    setDirection(step);
    setCurrent(next);
    if (!document.activeElement?.closest('nav')) root.current?.focus({preventScroll:true});
  }
  const nav = useCardNavigation(index, visible.length, move, locked || footerLocked || loading, more,
    more && visible.length === order.length ? pagination?.total : undefined);
  function update(updated: CardWithSet) {
    if (updated.id !== current) return;
    setEdited(old => new Map(old).set(current, updated));
    client.setQueryData(['/api/cards', current], updated);
    if (current === first.id) props.onCardUpdate?.(updated);
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent ref={root} {...nav.handlers}
      style={{ maxHeight: 'min(95dvh, calc(100dvh - 2 * max(var(--safe-area-top, 0px), var(--safe-area-bottom, 0px))))' }}
      className="max-w-lg w-[95vw] sm:w-full max-h-[95vh] max-h-[95dvh] p-0 gap-0 overflow-hidden flex flex-col [&>button.absolute]:hidden">
      <DialogTitle className="sr-only">{card?.name} card details</DialogTitle>
      <DialogDescription className="sr-only">View card details and manage copies in your collection or wishlist.</DialogDescription>
      {nav.bar}
      {error && <p className="text-center text-sm p-2" role="alert">Couldn't load more cards. Try moving forward again.</p>}
      {loading || !card || card.id !== current ? <>
        <div className="order-first grid grid-cols-[40px_1fr_40px] items-center bg-gray-900 px-3 py-2 sm:px-4">
          <Button aria-label="Close card details" onClick={onClose} className="h-10 w-10 p-0 rounded-full bg-red-600 hover:bg-red-700 text-white"><X /></Button>
          <div className="text-center">{nav.position}</div>
        </div>
        <div className="h-[84dvh] min-h-0 grid place-items-center text-center">
        {!loading && detail.isError ? <div role="alert">Couldn't load this card. <Button onClick={() => void detail.refetch()}>Retry</Button></div> : <p role="status">Loading card…</p>}
        </div>
      </> : <CardBody key={current} card={card} isOpen onClose={onClose} onCardUpdate={update}
        isInCollection={current === first.id && props.isInCollection} isInWishlist={current === first.id && props.isInWishlist}
        position={nav.position} instruction={nav.instruction}
        peeks={nav.previews(step => {
          const id = visible[index + step];
          if (id == null) return null;
          const neighbor = edited.get(id) ?? entries.get(id);
          return typeof neighbor === 'number' ? (client.getQueryData<CardWithSet>(['/api/cards', id])?.frontImageUrl ?? props.previewImage?.(id)) : neighbor?.frontImageUrl;
        })}
        direction={direction} setLocked={setLocked} setFooterLocked={setFooterLocked} />}
    </DialogContent>
  </Dialog>;
}

function usePhotoPreview(file: File | null) {
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    const url = file ? URL.createObjectURL(file) : undefined;
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [file]);
  return preview;
}

function CardBody({
  direction, setLocked, setFooterLocked, position, peeks, instruction,
  card,
  isOpen,
  onClose,
  isInCollection: initialInCollection = false,
  isInWishlist: initialInWishlist = false,
  onCardUpdate,
}: CardDetailModalProps & { card: CardWithSet; position: React.ReactNode; peeks: React.ReactNode; instruction: React.ReactNode; direction: Step | 0; setLocked: (v: boolean) => void; setFooterLocked: (v: boolean) => void }) {
  const [showBack, setShowBack] = useState(false);
  const [salePrice, setSalePrice] = useState("");
  const [isForSale, setIsForSale] = useState(false);
  const [condition, setCondition] = useState("Near Mint");
  const [dirty, setDirty] = useState(false);
  const [notes, setNotes] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [isImageEditing, setIsImageEditing] = useState(false);
  const [editedCard, setEditedCard] = useState<Partial<CardWithSet>>({});
  const [editedImageUrls, setEditedImageUrls] = useState({ frontImageUrl: "", backImageUrl: "" });
  const [frontImageFile, setFrontImageFile] = useState<File | null>(null);
  const [backImageFile, setBackImageFile] = useState<File | null>(null);
  const [cropInput, setCropInput] = useState<{file: File; side: "front" | "back"} | null>(null);
  const frontPreview = usePhotoPreview(frontImageFile);
  const backPreview = usePhotoPreview(backImageFile);
  const [showUploadSection, setShowUploadSection] = useState(false);
  const [showPricing, setShowPricing] = useState(true);
  const [showMarketplace, setShowMarketplace] = useState(false);
  const [showAdminTools, setShowAdminTools] = useState(false);
  
  const { isAdminMode, currentUser } = useAppStore();
  const isFullAdmin = Boolean(currentUser?.isAdmin && isAdminMode);
  const canEditCardImages = Boolean(currentUser?.imageAdmin || isFullAdmin);
  const queryClient = useQueryClient();
  const { data: mainSets } = useQuery<MainSet[]>({
    queryKey: ["/api/main-sets"],
    ...catalogQueryOptions,
    enabled: isOpen && !!card,
  });
  const { toast } = useToast();
  useEffect(() => {
    setIsImageEditing(false);
    setEditedImageUrls({
      frontImageUrl: card?.frontImageUrl || "",
      backImageUrl: card?.backImageUrl || "",
    });
  }, [card?.id, isOpen]);

  // Shared live data is authoritative; caller snapshots are only initial hints.
  const { data: ownCollection } = useQuery<any[]>({
    queryKey: ['/api/collection'],
    enabled: !!currentUser && isOpen,
  });
  const ownedItem = card
    ? ownCollection?.find((item: any) => (item.card?.id ?? item.cardId) === card.id)
    : undefined;
  const { data: ownWishlist } = useQuery<any[]>({
    queryKey: ["/api/wishlist"], enabled: !!currentUser && isOpen,
  });
  const isInCollection = ownCollection !== undefined ? !!ownedItem : initialInCollection;
  const isInWishlist = ownWishlist !== undefined
    ? ownWishlist.some(item => (item.card?.id ?? item.cardId) === card?.id)
    : initialInWishlist;
  
  // eBay pricing hooks - enable autoFetch to display cached pricing data
  const { data: pricing, isLoading: isPricingLoading } = useCardPricing(card?.id || 0, true);
  const refreshPricing = useRefreshCardPricing();
  const [isCheckingValue, setIsCheckingValue] = useState(false);

  // Admin mutations
  const updateCardMutation = useMutation({
    mutationFn: async (updatedCard: Partial<CardWithSet>) => {
      if (!card) throw new Error('No card selected');
      return apiRequest('PATCH', `/api/cards/${card.id}`, updatedCard);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cards'] });
      queryClient.invalidateQueries({ queryKey: ['/api/cards/search'] });
      if (card) onCardUpdate?.({ ...card, ...editedCard });
      toast({ title: "Card updated successfully" });
      setIsEditing(false);
    },
    onError: () => {
      toast({ title: "Failed to update card", variant: "destructive" });
    }
  });

  const updateCardImagesMutation = useMutation({
    mutationFn: async (updates: { frontImageUrl?: string; backImageUrl?: string }) => {
      if (!card) throw new Error('No card selected');
      const response = await apiRequest('PATCH', `/api/cards/${card.id}/images`, updates);
      return response.json();
    },
    onSuccess: (updatedCard: CardWithSet) => {
      queryClient.invalidateQueries({ queryKey: ['/api/cards'] });
      queryClient.invalidateQueries({ queryKey: ['/api/cards/search'] });
      queryClient.invalidateQueries({ queryKey: ['/api/admin/image-admins'] });
      onCardUpdate?.({ ...card!, ...updatedCard });
      setIsImageEditing(false);
      setShowAdminTools(false);
      toast({ title: "Card images saved to Cloudinary" });
    },
    onError: (error: Error) => {
      toast({
        title: "Image update failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const deleteCardMutation = useMutation({
    mutationFn: async () => {
      if (!card) throw new Error('No card selected');
      return apiRequest('DELETE', `/api/cards/${card.id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/cards'] });
      queryClient.invalidateQueries({ queryKey: ['/api/cards/search'] });
      toast({ title: "Card deleted successfully" });
      onClose();
    },
    onError: () => {
      toast({ title: "Failed to delete card", variant: "destructive" });
    }
  });

  // Admin image update mutation
  const updateImageMutation = useMutation({
    mutationFn: async (cardId: number) => {
      return apiRequest('POST', `/api/admin/find-card-image/${cardId}`).then(res => res.json());
    },
    onSuccess: async (data: { success: boolean; message: string; result?: any }) => {
      toast({
        title: data.success ? "Image Updated" : "No Image Found",
        description: data.message,
        variant: data.success ? "default" : "destructive",
      });
      if (data.success && card?.id) {
        queryClient.invalidateQueries({ queryKey: ['/api/cards'] });
        queryClient.invalidateQueries({ queryKey: ['/api/cards/search'] });
        
        try {
          const updatedCard = await apiRequest('GET', `/api/cards/${card.id}`).then(res => res.json());
          if (onCardUpdate) {
            onCardUpdate(updatedCard);
          }
        } catch (error) {
          console.error('Failed to fetch updated card data:', error);
        }
      }
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update card image",
        variant: "destructive",
      });
    }
  });

  // User image upload mutation
  const uploadImageMutation = useMutation({
    mutationFn: async ({ cardId, formData }: { cardId: number; formData: FormData }) => {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('You must be logged in to upload images');
      }
      const token = await user.getIdToken();
      const response = await fetch(`/api/cards/${cardId}/upload`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
        body: formData,
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || error.error || 'Upload failed');
      }
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Image uploaded successfully!",
        description: data.autoApproved ? "Your photo is live. Thank you for contributing!" : "Your submission is pending admin approval. Thank you for contributing!",
      });
      setFrontImageFile(null);
      setBackImageFile(null);

      setShowUploadSection(false);
      queryClient.invalidateQueries({ queryKey: ['/api/cards'] });
    },
    onError: (error: Error) => {
      toast({
        title: "Upload failed",
        description: error.message,
        variant: "destructive",
      });
    }
  });

  // Marketplace settings mutation - fetches collection item ID by card ID first
  const saveMarketplaceSettingsMutation = useMutation({
    mutationFn: async (data: { cardId: number; isForSale: boolean; salePrice: string; condition: string; notes: string }) => {
      // First, fetch the collection item by card ID to get the real collection item ID
      const collectionResponse = await apiRequest('GET', '/api/collection');
      const collection = await collectionResponse.json();
      const collectionItem = collection.find((item: any) => item.cardId === data.cardId);
      
      if (!collectionItem) {
        throw new Error('Collection item not found. Please ensure the card is in your collection.');
      }
      
      return apiRequest('PATCH', `/api/collection/${collectionItem.id}`, {
        isForSale: data.isForSale,
        salePrice: data.salePrice,
        condition: data.condition,
        notes: data.notes,
      });
    },
    onSuccess: () => {
      setDirty(false);
      toast({ title: "Marketplace settings saved" });
      queryClient.invalidateQueries({ queryKey: ['/api/collection'] });
      queryClient.invalidateQueries({ queryKey: ['/api/marketplace'] });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to save settings", description: error.message, variant: "destructive" });
    }
  });

  const handleSaveMarketplaceSettings = () => {
    if (!card) {
      toast({ title: "Error", description: "No card selected", variant: "destructive" });
      return;
    }
    saveMarketplaceSettingsMutation.mutate({
      cardId: card.id,
      isForSale,
      salePrice,
      condition,
      notes,
    });
  };

  const handleSaveEdit = () => {
    updateCardMutation.mutate(editedCard);
  };

  const startImageEditing = () => {
    setEditedImageUrls({
      frontImageUrl: card.frontImageUrl || "",
      backImageUrl: card.backImageUrl || "",
    });
    setIsImageEditing(true);
    setIsEditing(false);
  };

  const handleSaveImages = () => {
    const updates: { frontImageUrl?: string; backImageUrl?: string } = {};
    const front = editedImageUrls.frontImageUrl.trim();
    const back = editedImageUrls.backImageUrl.trim();
    if (front && front !== (card.frontImageUrl || "")) updates.frontImageUrl = front;
    if (back && back !== (card.backImageUrl || "")) updates.backImageUrl = back;
    if (!updates.frontImageUrl && !updates.backImageUrl) {
      toast({ title: "Paste a new front or back image URL", variant: "destructive" });
      return;
    }
    updateCardImagesMutation.mutate(updates);
  };

  const handleDelete = () => {
    if (confirm('Are you sure you want to delete this card? This action cannot be undone.')) {
      deleteCardMutation.mutate();
    }
  };

  const handleFileSelect = (file: File | null, side: 'front' | 'back') => {
    if (!file) {
      (side === 'front' ? setFrontImageFile : setBackImageFile)(null);
      return;
    }
    const error = scanFileError(file);
    if (error) return toast({ title: "Check your photo", description: error, variant: "destructive" });
    setCropInput({ file, side });
  };

  const handleUploadSubmit = () => {
    if (!card) return;
    if (!frontImageFile && !backImageFile) {
      toast({
        title: "No images selected",
        description: "Please select at least one image to upload",
        variant: "destructive",
      });
      return;
    }

    const formData = new FormData();
    if (frontImageFile) {
      formData.append('frontImage', frontImageFile);
    }
    if (backImageFile) {
      formData.append('backImage', backImageFile);
    }

    uploadImageMutation.mutate({ cardId: card.id, formData });
  };

  const busy = !!cropInput || isEditing || isImageEditing || !!frontImageFile || !!backImageFile || dirty || isCheckingValue ||
    [updateCardMutation, updateCardImagesMutation, deleteCardMutation, updateImageMutation, uploadImageMutation, saveMarketplaceSettingsMutation].some(m => m.isPending);
  useLayoutEffect(() => { setLocked(busy); }, [busy, setLocked]);
  const setIdentity = getCardSetIdentity(
    card.set?.name || (card as any).setName || "Unknown Set",
    mainSets?.find(set => set.id === card.set?.mainSetId)?.name,
  );
  const normalizeDetail = (value?: string | null) => value?.trim().replace(/\s+/g, " ").toLocaleLowerCase() || "";
  const subsetText = normalizeDetail(setIdentity.subsetName);
  const distinctVariation = card.variation && normalizeDetail(card.variation) !== subsetText
    ? card.variation
    : null;
  const distinctDescription = card.description && normalizeDetail(card.description) !== subsetText
    ? card.description
    : null;

  const startEditing = () => {
    setIsEditing(true);
    setEditedCard({
      name: card.name,
      cardNumber: card.cardNumber,
      rarity: card.rarity,
      estimatedValue: card.estimatedValue,
      isInsert: card.isInsert,
      description: card.description,
    });
  };

  return (
    <>
        {/* Sticky Header - Mobile Optimized */}
        <div className="order-first shrink-0 z-10 bg-gray-900 border-b border-gray-700 flex items-center justify-between px-3 py-2 sm:px-4">
          {/* Large Close Button on Left */}
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="h-10 w-10 p-0 rounded-full bg-red-600 hover:bg-red-700 text-white"
            aria-label="Close card details" data-testid="button-close-modal"
          >
            <X className="h-6 w-6 text-white" />
          </Button>
          
          {/* Card Title - Centered */}
          <div className="flex-1 text-center px-2 min-w-0">
            <h2 className="text-base sm:text-lg font-bebas tracking-wide break-words text-white">
              {isEditing ? 'Edit Card' : isImageEditing ? 'Edit Card Images' : formatCardName(card.name)}
            </h2>
            <p className="text-xs text-gray-400">#{card.cardNumber}{position && <> · {position}</>}</p>
          </div>
          
          {/* Admin Tools Toggle or Empty Space */}
          {canEditCardImages && !isEditing && !isImageEditing ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowAdminTools(!showAdminTools)}
              className="h-10 w-10 p-0 rounded-full bg-gray-700 hover:bg-gray-600 text-white"
              data-testid="button-admin-menu"
            >
              <MoreVertical className="h-5 w-5 text-white" />
            </Button>
          ) : (
            <div className="w-10" /> 
          )}
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-card-step={direction} data-testid="card-detail-scroll">
          <div className="p-3 sm:p-4 space-y-3">
            
            {/* Admin Tools Dropdown - Only visible when toggled */}
            {canEditCardImages && showAdminTools && !isEditing && !isImageEditing && (
              <div className="rounded-xl border border-slate-700/70 bg-slate-900/85 p-3 shadow-lg shadow-black/20 space-y-3 animate-in slide-in-from-top-2">
                <div className="flex items-center gap-2 px-1">
                  <Settings className="h-3.5 w-3.5 text-slate-400" />
                  <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-[0.14em]">
                    {isFullAdmin ? 'Card Management' : 'Image Management'}
                  </p>
                </div>
                <div className={isFullAdmin ? "grid grid-cols-2 gap-2" : "grid grid-cols-1 gap-2"}>
                  <Button
                    onClick={startImageEditing}
                    size="sm"
                    className="h-10 justify-start rounded-lg border border-blue-400/30 bg-blue-500/15 px-3 text-blue-100 shadow-none hover:bg-blue-500/25 hover:text-white"
                    data-testid="button-edit-card-images"
                  >
                    <Image className="w-4 h-4 mr-2 text-blue-300" />
                    Edit Images
                  </Button>
                  {isFullAdmin && (
                    <>
                      <Button
                        onClick={() => updateImageMutation.mutate(card.id)}
                        disabled={updateImageMutation.isPending}
                        size="sm"
                        className="h-10 justify-start rounded-lg border border-slate-700 bg-slate-800/80 px-3 text-slate-200 shadow-none hover:bg-slate-700 hover:text-white"
                        data-testid="button-update-image"
                      >
                        <RefreshCw className={`w-4 h-4 mr-2 text-slate-400 ${updateImageMutation.isPending ? 'animate-spin' : ''}`} />
                        {updateImageMutation.isPending ? 'Updating...' : 'Find Image'}
                      </Button>
                      <Button
                        onClick={startEditing}
                        size="sm"
                        className="h-10 justify-start rounded-lg border border-slate-700 bg-slate-800/80 px-3 text-slate-200 shadow-none hover:bg-slate-700 hover:text-white"
                        data-testid="button-edit-card"
                      >
                        <Edit className="w-4 h-4 mr-2 text-slate-400" />
                        Edit Details
                      </Button>
                      <Button
                        onClick={handleDelete}
                        disabled={deleteCardMutation.isPending}
                        size="sm"
                        className="h-10 justify-start rounded-lg border border-red-400/25 bg-red-500/10 px-3 text-red-300 shadow-none hover:bg-red-500/20 hover:text-red-200"
                        data-testid="button-delete-card"
                      >
                        <Trash2 className="w-4 h-4 mr-2" />
                        Delete
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )}

            {isImageEditing && (
              <div className="bg-gray-100 dark:bg-gray-800 rounded-lg p-4 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-gray-900 dark:text-gray-100">Edit Images</p>
                    <p className="text-xs text-gray-500">New URLs are copied to Cloudinary before this card changes.</p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      onClick={handleSaveImages}
                      disabled={updateCardImagesMutation.isPending}
                      size="sm"
                      className="bg-green-600 hover:bg-green-700"
                    >
                      <Save className="w-4 h-4 mr-1" />
                      {updateCardImagesMutation.isPending ? 'Uploading...' : 'Save'}
                    </Button>
                    <Button onClick={() => setIsImageEditing(false)} variant="outline" size="sm">
                      Cancel
                    </Button>
                  </div>
                </div>
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="imageAdminFrontUrl" className="text-xs text-gray-700 dark:text-gray-300">Front Image URL</Label>
                    <Input
                      id="imageAdminFrontUrl"
                      type="url"
                      value={editedImageUrls.frontImageUrl}
                      onChange={(e) => setEditedImageUrls((value) => ({ ...value, frontImageUrl: e.target.value }))}
                      placeholder="https://..."
                      className="bg-white text-gray-900 border-gray-300 mt-1"
                    />
                    {editedImageUrls.frontImageUrl && (
                      <img src={editedImageUrls.frontImageUrl} alt="Front preview" className="mt-2 max-h-44 rounded border object-contain" />
                    )}
                  </div>
                  <div>
                    <Label htmlFor="imageAdminBackUrl" className="text-xs text-gray-700 dark:text-gray-300">Back Image URL</Label>
                    <Input
                      id="imageAdminBackUrl"
                      type="url"
                      value={editedImageUrls.backImageUrl}
                      onChange={(e) => setEditedImageUrls((value) => ({ ...value, backImageUrl: e.target.value }))}
                      placeholder="https://..."
                      className="bg-white text-gray-900 border-gray-300 mt-1"
                    />
                    {editedImageUrls.backImageUrl && (
                      <img src={editedImageUrls.backImageUrl} alt="Back preview" className="mt-2 max-h-44 rounded border object-contain" />
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Admin Edit Mode */}
            {isEditing && (
              <div className="bg-gray-100 dark:bg-gray-800 rounded-lg p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <p className="font-medium text-gray-900 dark:text-gray-100">Editing Card</p>
                  <div className="flex gap-2">
                    <Button
                      onClick={handleSaveEdit}
                      disabled={updateCardMutation.isPending}
                      size="sm"
                      className="bg-green-600 hover:bg-green-700"
                    >
                      <Save className="w-4 h-4 mr-1" />
                      Save
                    </Button>
                    <Button
                      onClick={() => setIsEditing(false)}
                      variant="outline"
                      size="sm"
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
                
                <div className="space-y-3">
                  <div>
                    <Label htmlFor="cardName" className="text-xs text-gray-700 dark:text-gray-300">Card Name</Label>
                    <Input
                      id="cardName"
                      value={editedCard.name || ''}
                      onChange={(e) => setEditedCard({ ...editedCard, name: e.target.value })}
                      className="bg-white text-gray-900 border-gray-300 mt-1"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="cardNumber" className="text-xs text-gray-700 dark:text-gray-300">Card Number</Label>
                      <Input
                        id="cardNumber"
                        value={editedCard.cardNumber || ''}
                        onChange={(e) => setEditedCard({ ...editedCard, cardNumber: e.target.value })}
                        className="bg-white text-gray-900 border-gray-300 mt-1"
                      />
                    </div>
                    <div>
                      <Label htmlFor="rarity" className="text-xs text-gray-700 dark:text-gray-300">Rarity</Label>
                      <Input
                        id="rarity"
                        value={editedCard.rarity || ''}
                        onChange={(e) => setEditedCard({ ...editedCard, rarity: e.target.value })}
                        className="bg-white text-gray-900 border-gray-300 mt-1"
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="estimatedValue" className="text-xs text-gray-700 dark:text-gray-300">Estimated Value</Label>
                    <Input
                      id="estimatedValue"
                      type="number"
                      step="0.01"
                      value={editedCard.estimatedValue || ''}
                      onChange={(e) => setEditedCard({ ...editedCard, estimatedValue: e.target.value })}
                      className="bg-white text-gray-900 border-gray-300 mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="description" className="text-xs text-gray-700 dark:text-gray-300">Description</Label>
                    <Textarea
                      id="description"
                      value={editedCard.description || ''}
                      onChange={(e) => setEditedCard({ ...editedCard, description: e.target.value })}
                      className="bg-white text-gray-900 border-gray-300 mt-1"
                      rows={2}
                    />
                  </div>
                  <div className="flex items-center space-x-2">
                    <Switch
                      id="isInsert"
                      checked={editedCard.isInsert || false}
                      onCheckedChange={(checked) => setEditedCard({ ...editedCard, isInsert: checked })}
                    />
                    <Label htmlFor="isInsert" className="text-sm text-gray-700 dark:text-gray-300">Insert Card</Label>
                  </div>
                </div>
              </div>
            )}

            {/* Compact identity above the card; wrap long names rather than hiding them. */}
            {!isEditing && (
              <div
                className="relative overflow-hidden rounded-lg border border-red-500/40 bg-gradient-to-b from-red-950/60 to-gray-950 px-3 py-2 text-center"
                data-testid="card-detail-set-identity"
              >
                <div aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-marvel-red" />
                <dl className="flex flex-col items-center gap-1 break-words">
                  {setIdentity.masterName && (
                    <div className="min-w-0">
                      <dt className="sr-only">Master Set</dt>
                      <dd className="font-bebas text-base leading-5 tracking-wide text-white">{setIdentity.masterName}</dd>
                    </div>
                  )}
                  <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5">
                    <dt className="sr-only">Subset</dt>
                    <dd className="rounded-full bg-marvel-red px-2.5 py-0.5 text-[11px] font-semibold uppercase leading-4 tracking-wide text-white whitespace-normal">
                      {setIdentity.subsetName}
                    </dd>
                    {distinctVariation && (
                      <dd className="rounded-full border border-gray-500 bg-gray-800 px-2 py-0.5 text-[11px] leading-4 text-gray-200 whitespace-normal">{distinctVariation}</dd>
                    )}
                    {card.isInsert && (
                      <dd className="rounded-full bg-yellow-400 px-2 py-0.5 text-[11px] font-semibold uppercase leading-4 tracking-wide text-black">Insert</dd>
                    )}
                  </div>
                </dl>
              </div>
            )}

            {/* Card Image - Optimized for Mobile with Value-Based Aura */}
            {!isEditing && !isImageEditing && (() => {
              // Calculate aura tier based on eBay pricing (if available) or card's estimated value
              // Priority: manual override > eBay avg price > card.estimatedValue
              const priceForTier = pricing?.avgPrice && pricing.avgPrice > 0 
                ? pricing.avgPrice 
                : (card.estimatedValue ? parseFloat(String(card.estimatedValue)) : null);
              
              const auraTier = getCardAuraTier(
                priceForTier,
                (card as any).auraTierOverride as AuraTier | undefined
              );
              
              return (
                <div className="py-3">
                  <div className="card-art-stage flex justify-center">
                  {peeks}
                  {/* Card Container with Aura */}
                  <CardDetailImage
                    src={(showBack ? convertGoogleDriveUrl(card.backImageUrl || '') : convertGoogleDriveUrl(card.frontImageUrl || '')) || noCardImagePlaceholder}
                    alt={showBack ? `${card.name} back` : card.name}
                    fallback={noCardImagePlaceholder}
                    auraTier={auraTier}
                  >
                      
                      {/* Status Badges */}
                      <div className="absolute top-2 right-2 flex flex-col gap-1.5">
                        {isInCollection && (
                          <div className="bg-green-500 rounded-full p-1.5 shadow-lg">
                            <Check className="w-3 h-3 text-white" />
                          </div>
                        )}
                        {isInWishlist && (
                          <div className="bg-pink-500 rounded-full p-1.5 shadow-lg">
                            <Heart className="w-3 h-3 text-white fill-white" />
                          </div>
                        )}
                        {card.isInsert && (
                          <div className="bg-purple-600 text-white rounded-full w-6 h-6 flex items-center justify-center shadow-lg text-xs">
                            <Star className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>
                      
                      {/* Flip Button */}
                      {card.backImageUrl && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setShowBack(!showBack)}
                          className="absolute bottom-2 left-1/2 transform -translate-x-1/2 bg-orange-500 text-white border-orange-500 hover:bg-orange-600 hover:text-white text-xs px-3 py-1 h-8"
                          data-testid="button-flip-card"
                        >
                          <RotateCcw className="w-3 h-3 mr-1" />
                          FLIP
                        </Button>
                      )}
                  </CardDetailImage>
                  </div>
                  {instruction}
                </div>
              );
            })()}

            {/* Keep only genuinely additional description below the image. */}
            {!isEditing && distinctDescription && (
              <p className="text-xs leading-relaxed text-gray-400 text-center px-2 break-words">{distinctDescription}</p>
            )}

            {/* Market Price - Collapsible */}
            {!isEditing && (
              <Collapsible open={showPricing} onOpenChange={setShowPricing}>
                <CollapsibleTrigger asChild>
                  <button className="w-full flex items-center justify-between p-3 rounded-lg bg-gray-900 border border-gray-700 text-left">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-green-400" />
                      <span className="text-white text-sm font-medium">Market Price</span>
                      {pricing && pricing.avgPrice != null && pricing.avgPrice > 0 && (
                        <span className="text-green-400 font-bold">${pricing.avgPrice.toFixed(2)}</span>
                      )}
                    </div>
                    {showPricing ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="p-3 bg-gray-900 border border-t-0 border-gray-700 rounded-b-lg space-y-3">
                    <div className="flex justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          if (!card || isCheckingValue) return;
                          setIsCheckingValue(true);
                          const fetchingToast = toast({ title: "Fetching pricing...", description: "This may take a moment" });
                          try {
                            const result = await refreshPricing(card.id);
                            // The shared API handler opens the upgrade modal. Do
                            // not refetch or report a completed update for gating.
                            if (result?.upgradeRequired) {
                              fetchingToast.dismiss();
                              return;
                            }
                            if (result?.refreshing) {
                              toast({
                                title: "Refresh In Progress",
                                description: "This card's price is already being refreshed. Please try again shortly."
                              });
                              return;
                            }
                            invalidateCollectionValues(queryClient);
                            await queryClient.invalidateQueries({ queryKey: ["/api/card-pricing", card.id] });
                            await queryClient.refetchQueries({ queryKey: ["/api/card-pricing", card.id] });
                            
                            if (result && result.avgPrice === -1) {
                              toast({ title: "Pricing rate limit reached", description: "Try again later.", variant: "destructive" });
                            } else if (!result || result.avgPrice == null || result.avgPrice <= 0 || result.confidence === "unavailable") {
                              toast({ title: "No value available", description: "We couldn't find enough matching data for this card yet." });
                            } else {
                              const evidence = evidenceLabel(result);
                              toast({ title: result.stale ? "No newer data found" : "Pricing updated",
                                description: `$${result.avgPrice.toFixed(2)} USD — ${priceBasisLabel(result)}${evidence ? ` (${evidence})` : ""}` });
                            }
                          } catch (error: any) {
                            toast({ title: "Failed to update", description: error.message || "Unknown error", variant: "destructive" });
                          } finally {
                            setIsCheckingValue(false);
                          }
                        }}
                        disabled={isPricingLoading || isCheckingValue}
                        className="text-xs bg-gradient-to-r from-blue-500 via-purple-500 to-pink-500 text-white border-none"
                        data-testid="button-refresh-pricing"
                      >
                        <RefreshCw className={`w-3 h-3 mr-1 ${isPricingLoading || isCheckingValue ? 'animate-spin' : ''}`} />
                        {isPricingLoading || isCheckingValue ? 'Checking…' : 'Check Value'}
                      </Button>
                    </div>
                    
                    {isPricingLoading ? (
                      <div className="flex items-center gap-2 text-gray-300 text-sm">
                        <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
                        Fetching latest prices...
                      </div>
                    ) : pricing ? (
                      pricing.avgPrice == null || pricing.confidence === "unavailable" ? (
                        <p className="text-sm text-gray-400">Unavailable — not enough matching data yet.</p>
                      ) : pricing.avgPrice === -1 ? (
                        <div className="text-sm text-red-400">Pricing unavailable (rate limit)</div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-2xl font-bold text-green-400">${pricing.avgPrice.toFixed(2)} <span className="text-xs font-medium text-gray-400">USD</span></span>
                            {evidenceLabel(pricing) && (
                              <span className="text-xs text-gray-400 bg-gray-800 px-2 py-1 rounded-full">
                                {evidenceLabel(pricing)}
                              </span>
                            )}
                          </div>
                          <p className={`text-xs ${/^Limited/.test(priceBasisLabel(pricing)) ? "text-amber-400" : "text-gray-400"}`} data-testid="text-price-basis">
                            {priceBasisLabel(pricing)}
                            {priceBasisLabel(pricing) === "Limited sold data" && ` — based on only ${pricing.salesCount} usable sold comp${pricing.salesCount === 1 ? "" : "s"}.`}
                            {priceBasisLabel(pricing) === "Limited listing data" && " — few matching listings or a wide price range."}
                          </p>
                          {pricing.stale && <p className="text-xs text-gray-400">Cached value — may be out of date.</p>}
                          <p className="text-xs text-gray-400">
                            Updated: {new Date(pricing.lastFetched).toLocaleDateString()}
                          </p>
                        </div>
                      )
                    ) : (
                      <p className="text-sm text-gray-400">No pricing data yet. Tap Check Value to look it up.</p>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}

            {/* Buy on eBay Button */}
            {!isEditing && (
              <div>
                <button
                  onClick={() => openEbaySearch(buildInputFromCard(card))}
                  className="w-full py-2 px-4 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white font-semibold text-sm shadow-lg rounded-md flex items-center justify-center gap-2"
                  data-testid="button-buy-on-ebay"
                >
                  <ShoppingCart className="w-4 h-4" />
                  Buy on eBay
                  <ExternalLink className="w-3 h-3 opacity-70" />
                </button>
                <EpnDisclosure tone="dark" className="mt-1.5 text-center" />
              </div>
            )}

            {/* Image Upload Section - Available for all users */}
            {!isEditing && (
              <Collapsible open={showUploadSection} onOpenChange={setShowUploadSection}>
                <CollapsibleTrigger asChild>
                  <button className="w-full flex items-center justify-between p-3 rounded-lg bg-gray-900 border border-gray-700 text-left">
                    <div className="flex items-center gap-2">
                      <Camera className="w-4 h-4 text-purple-400" />
                      <span className="text-sm font-medium text-white">Upload Card Image</span>
                    </div>
                    {showUploadSection ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="p-3 bg-gray-900 border border-t-0 border-gray-700 rounded-b-lg space-y-3">
                    <p className="text-xs text-gray-400">Photograph one card straight on. You can crop each side before submitting.</p>
                    
                    {cropInput && (
                      <Dialog open onOpenChange={open => { if (!open) setCropInput(null); }}>
                        <DialogContent className="dark w-[calc(100vw-1.5rem)] max-w-md max-h-[90dvh] overflow-y-auto bg-zinc-950 border-zinc-800 text-white p-4" aria-describedby={undefined}>
                          <DialogTitle className="sr-only">Frame the card {cropInput.side}</DialogTitle>
                          <CardCrop file={cropInput.file} side={cropInput.side} format="visual-v1" uploadGuide
                            onCancel={() => setCropInput(null)}
                            onConfirm={(file, url) => {
                              URL.revokeObjectURL(url);
                              if (file.size > 5 * 1024 * 1024) {
                                toast({ title: "Crop exceeds 5 MB", description: "Use a smaller frame or choose another image.", variant: "destructive" });
                                return;
                              }
                              (cropInput.side === 'front' ? setFrontImageFile : setBackImageFile)(file);
                              setCropInput(null);
                            }} />
                        </DialogContent>
                      </Dialog>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <input
                          id="frontImage"
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) handleFileSelect(file, "front");
                          }}
                          className="hidden"
                        />
                        <label htmlFor="frontImage" className="flex items-center justify-center gap-1 w-full px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-md cursor-pointer text-sm">
                          <Upload className="w-3 h-3" />
                          Front
                        </label>
                        {frontPreview && (
                          <div className="relative aspect-[2.5/3.5] mt-2 rounded border overflow-hidden">
                            <img src={frontPreview} alt="Front" className="w-full h-full object-contain" />
                            <Button
                              variant="destructive"
                              size="sm"
                              className="absolute top-1 right-1 h-6 w-6 p-0"
                              onClick={() => handleFileSelect(null, 'front')}
                            >
                              <X className="w-3 h-3" />
                            </Button>
                          </div>
                        )}
                      </div>
                      
                      <div>
                        <input
                          id="backImage"
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) handleFileSelect(file, "back");
                          }}
                          className="hidden"
                        />
                        <label htmlFor="backImage" className="flex items-center justify-center gap-1 w-full px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-md cursor-pointer text-sm">
                          <Upload className="w-3 h-3" />
                          Back
                        </label>
                        {backPreview && (
                          <div className="relative aspect-[2.5/3.5] mt-2 rounded border overflow-hidden">
                            <img src={backPreview} alt="Back" className="w-full h-full object-contain" />
                            <Button
                              variant="destructive"
                              size="sm"
                              className="absolute top-1 right-1 h-6 w-6 p-0"
                              onClick={() => handleFileSelect(null, 'back')}
                            >
                              <X className="w-3 h-3" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                    
                    <Button
                      onClick={handleUploadSubmit}
                      disabled={uploadImageMutation.isPending || (!frontImageFile && !backImageFile)}
                      className="w-full bg-marvel-red hover:bg-red-700 text-sm h-10"
                    >
                      {uploadImageMutation.isPending ? (
                        <><RefreshCw className="w-3 h-3 mr-1 animate-spin" /> Uploading...</>
                      ) : (
                        <><Upload className="w-3 h-3 mr-1" /> Submit for Review</>
                      )}
                    </Button>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}

            {/* Marketplace Settings - Collapsible (only if in collection and marketplace enabled) */}
            {FEATURE_FLAGS.MARKETPLACE_ENABLED && isInCollection && !isEditing && (
              <Collapsible open={showMarketplace} onOpenChange={setShowMarketplace}>
                <CollapsibleTrigger asChild>
                  <button className="w-full flex items-center justify-between p-3 rounded-lg bg-gray-900 border border-gray-700 text-left">
                    <div className="flex items-center gap-2">
                      <Settings className="w-4 h-4 text-gray-400" />
                      <span className="text-sm font-medium text-white">Marketplace Settings</span>
                    </div>
                    {showMarketplace ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="p-3 bg-gray-900 border border-t-0 border-gray-700 rounded-b-lg space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="condition" className="text-xs text-white">Condition</Label>
                        <select 
                          id="condition"
                          value={condition}
                          onChange={(e) => { setDirty(true); setCondition(e.target.value); }}
                          className="w-full mt-1 px-2 py-2 text-sm border border-gray-600 rounded-md bg-white text-gray-900"
                        >
                          <option value="Mint">Mint</option>
                          <option value="Near Mint">Near Mint</option>
                          <option value="Excellent">Excellent</option>
                          <option value="Very Good">Very Good</option>
                          <option value="Good">Good</option>
                          <option value="Fair">Fair</option>
                          <option value="Poor">Poor</option>
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="salePrice" className="text-xs text-white">Sale Price</Label>
                        <Input
                          id="salePrice"
                          type="number"
                          step="0.01"
                          placeholder="0.00"
                          value={salePrice}
                          onChange={(e) => { setDirty(true); setSalePrice(e.target.value); }}
                          className="mt-1 text-sm h-9 bg-white text-gray-900 border-gray-600"
                        />
                      </div>
                    </div>

                    <div className="flex items-center space-x-2">
                      <Switch
                        id="forSale"
                        checked={isForSale}
                        onCheckedChange={value => { setDirty(true); setIsForSale(value); }}
                      />
                      <Label htmlFor="forSale" className="text-sm text-white">List for sale</Label>
                    </div>

                    <div>
                      <Label htmlFor="notes" className="text-xs text-white">Notes</Label>
                      <Textarea
                        id="notes"
                        placeholder="Personal notes about this card..."
                        value={notes}
                        onChange={(e) => { setDirty(true); setNotes(e.target.value); }}
                        className="mt-1 text-sm bg-white text-gray-900 border-gray-600"
                        rows={2}
                      />
                    </div>

                    <Button 
                      className="w-full bg-marvel-red hover:bg-red-700 text-sm h-10"
                      onClick={handleSaveMarketplaceSettings}
                      disabled={saveMarketplaceSettingsMutation.isPending}
                    >
                      {saveMarketplaceSettingsMutation.isPending ? "Saving..." : "Save Settings"}
                    </Button>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}
            
            {/* Bottom padding for scroll */}
            <div className="h-4" />
          </div>
        </div>

        {/* Outside the scroll region so collection actions never scroll away. */}
        {!isEditing && (
          <CardCollectionFooter setNavigationLocked={setFooterLocked} cardId={card.id} cardName={card.name} isOpen={isOpen} />
        )}
    </>
  );
}
