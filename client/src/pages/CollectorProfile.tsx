import { CardThumbnail } from "@/components/cards/card-thumbnail";
import { useEffect, useState } from "react";
import { useParams, useLocation, useSearch } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/contexts/AuthContext";
import {
  ArrowLeft, UserX, ShieldOff, Star, Award, Image, ShoppingBag, Heart, LayoutGrid,
  TrendingUp, CheckCircle, Clock, EyeOff, Repeat2, Lock, Sparkles, UserCircle, Plus,
} from "lucide-react";
import type { XpProgress } from "@shared/xp";
import { XP_PER_APPROVED_IMAGE, XP_FIRST_APPROVED_IMAGE_BONUS } from "@shared/xp";
import BadgeIcon from "@/components/profile/BadgeIcon";
import { avatarUrl } from "@/lib/collectorAvatars";
import { UpgradeModal } from "@/components/subscription/upgrade-modal";
import { VaultCoverGallery } from "@/components/profile/VaultCoverGallery";
import { VAULT_COVERS_QUERY_KEY, type VaultCoverStateDto } from "@/lib/vaultCovers";
import { CollectionValueList } from "@/components/collection/collection-value-list";
import { EntranceContext, useEntranceDecision } from "@/components/command-center/entrance";
import { CollectorProgress } from "@/components/command-center/collector-progress";
import { accentStyle, type CcAccent } from "@/components/command-center/primitives";
import { ProfileHero } from "@/components/profile/showroom/ProfileHero";
import { ProfileSnapshot, formatCount, formatUsdCompact, type SnapshotTile } from "@/components/profile/showroom/ProfileSnapshot";
import { ProfileNav, type ProfileNavItem } from "@/components/profile/showroom/ProfileNav";
import { TopCardsPreview } from "@/components/profile/showroom/TopCardsPreview";
import { SuperPowersPreview, SuperPowersAll } from "@/components/profile/showroom/SuperPowers";
import { CardPreviewRow } from "@/components/profile/showroom/CardPreviewRow";
import { ShowcaseCard } from "@/components/profile/showroom/ShowcaseCard";
import { ShowroomEmpty, ShowroomSection, ShowroomSpinner } from "@/components/profile/showroom/Section";
import "@/styles/command-center.css";
import "@/styles/collector-profile.css";
import { cardSetLabel } from "@/lib/setDisplayName";

interface CollectorUser {
  id: number;
  username: string;
  displayName: string;
  photoURL?: string;
  bio?: string;
  location?: string;
  website?: string;
  instagramUrl?: string;
  whatnotUrl?: string;
  isAdmin: boolean;
  plan: string;
  createdAt: string;
  sellerRating?: string;
  collectorAvatarKey?: string | null;
  vaultCoverId?: string | null;
  collectorFocus?: string | null;
}

interface CollectorStats {
  totalCards: number;
  totalValue: number | null;
  wishlistItems: number;
  friendsCount: number;
  badgesCount: number;
}

interface CollectorProfile {
  user: CollectorUser;
  stats: CollectorStats;
  xp: XpProgress;
  isOwnProfile: boolean;
  canViewCollection: boolean;
  canViewTopCards: boolean;
  canViewWishlist: boolean;
  friendStatus: string;
  friendRequestId: number | null;
  approvedContributions: number;
}

interface WishlistCard {
  id: number;
  cardId: number;
  priority: string;
  maxPrice?: number;
  cardName: string;
  cardNumber: string;
  setName: string;
  rarity: string;
  frontImageUrl?: string;
  estimatedValue?: number;
}

interface EarnedBadge {
  id: number;
  badgeId: number;
  earnedAt: string;
  badge?: {
    id: number;
    name: string;
    description: string;
    iconUrl?: string;
    category: string;
    rarity: string;
    points: number;
  };
  name?: string;
  description?: string;
  category?: string;
  rarity?: string;
  points?: number;
  iconUrl?: string;
}

interface PcBinderSummary {
  id: number;
  name: string;
  description?: string | null;
  category?: string | null;
  createdAt: string;
  totalCards: number;
  coverImageUrl?: string | null;
}

/** Plain dark state page (loading / not found / locked) inside the Command Center shell. */
function StateShell({ children }: { children: React.ReactNode }) {
  return <div className="cc-root min-h-screen flex items-center justify-center p-6" data-entrance="settled">{children}</div>;
}

const CARD_GRID = { gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))" } as const;

function ContributionStat({ accent, icon, value, label }: { accent: CcAccent; icon: React.ReactNode; value: string | number; label: string }) {
  return (
    <div className="cc-panel cc-panel--sm cc-stat cc-stat--stack cursor-default" style={accentStyle(accent)}>
      <span className="text-[var(--cc-accent)]" aria-hidden="true">{icon}</span>
      <span className="flex flex-col">
        <span className="cc-num cc-stat__value">{value}</span>
        <span className="cc-stat__label">{label}</span>
      </span>
    </div>
  );
}

export default function CollectorProfile() {
  const { username } = useParams<{ username: string }>();
  // Keyed by username: opening another collector is a fresh mount (entrance
  // plays, tab resets to Overview); everything else updates in place.
  return <CollectorProfileView key={username} username={username} />;
}

function CollectorProfileView({ username }: { username: string }) {
  const [, setLocation] = useLocation();
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState("overview");
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [selectedBadge, setSelectedBadge] = useState<EarnedBadge | null>(null);
  // Tab switches only change this state; nothing remounts above the panels,
  // so the entrance sequence never replays on a tab change or refetch.
  // Vault Covers: ?vaultCovers=open[&highlight=<id>] opens the gallery (announcement / notifications).
  const [coverUpgrade,setCoverUpgrade] = useState(false);
  const [coverGalleryOpen, setCoverGalleryOpen] = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("vaultCovers") === "open");
  const [coverHighlight, setCoverHighlight] = useState<string | null>(() =>
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("highlight") : null);

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    if (!currentUser) return {};
    const token = await currentUser.getIdToken();
    return { Authorization: `Bearer ${token}` };
  };

  const { data: profile, isLoading: profileLoading, error: profileError } = useQuery<CollectorProfile>({
    queryKey: ["/api/collectors", username, { viewerId: currentUser?.uid }],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/collectors/${username}`, { headers });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Failed to load profile");
      }
      return res.json();
    },
    enabled: !!username && !!currentUser,
  });

  // Own-profile Vault Cover state (NEW indicator); never fetched for visitors.
  const { data: coverState } = useQuery<VaultCoverStateDto>({
    queryKey: VAULT_COVERS_QUERY_KEY,
    enabled: !!profile?.isOwnProfile,
  });

  // Re-open the gallery when a notification links here while already on the page.
  const routeSearch = useSearch();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("vaultCovers") === "open") {
      setCoverGalleryOpen(true);
      setCoverHighlight(params.get("highlight"));
      // Drop the query so Back/refresh doesn't keep re-opening it.
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
  }, [routeSearch]);

  const { data: badgesData = [], isLoading: badgesLoading } = useQuery<EarnedBadge[]>({
    queryKey: ["/api/collectors", username, "badges"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/collectors/${username}/badges`, { headers });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: !!username && !!currentUser,
  });

  const { data: wishlistData, isLoading: wishlistLoading } = useQuery<{ cards: WishlistCard[]; private: boolean }>({
    queryKey: ["/api/collectors", username, "wishlist"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/collectors/${username}/wishlist`, { headers });
      if (!res.ok) return { cards: [], private: false };
      return res.json();
    },
    enabled: !!username && !!currentUser,
  });

  const { data: badgeUnlockStats } = useQuery<Record<number, { earnedCount: number; percent: number }>>({
    queryKey: ["/api/badges/unlock-stats"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/badges/unlock-stats`, { headers });
      if (!res.ok) return {};
      return res.json();
    },
    enabled: !!currentUser,
    staleTime: 5 * 60 * 1000,
  });

  const { data: bindersData, isLoading: bindersLoading } = useQuery<{ binders: PcBinderSummary[]; private: boolean }>({
    queryKey: ["/api/collectors", username, "pc-binders"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/collectors/${username}/pc-binders`, { headers });
      if (!res.ok) return { binders: [], private: false };
      return res.json();
    },
    enabled: !!username && !!currentUser,
  });

  const { data: tradeBlockData } = useQuery<{ cards: any[]; total: number }>({
    queryKey: ["/api/collectors", username, "trade-block"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/collectors/${username}/trade-block`, { headers });
      if (!res.ok) return { cards: [], total: 0 };
      return res.json();
    },
    enabled: !!username && !!currentUser,
  });

  const { data: contributions } = useQuery<{ approved: number; pending: number; xpEarned?: number; showAttribution?: boolean }>({
    queryKey: ["/api/collectors", username, "contributions"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/collectors/${username}/contributions`, { headers });
      if (!res.ok) return { approved: 0, pending: 0 };
      return res.json();
    },
    enabled: !!username && !!currentUser,
  });

  const { data: followInfo } = useQuery<{
    followerCount: number; followingCount: number; friendCount: number;
    isFollowing: boolean; followsYou: boolean; isFriend: boolean; canFollow: boolean;
  }>({
    queryKey: ["/api/collectors", username, "follow-info"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/collectors/${username}/follow-info`, { headers });
      if (!res.ok) throw new Error("Failed to load follow info");
      return res.json();
    },
    enabled: !!username && !!currentUser,
  });

  const followMutation = useMutation({
    mutationFn: async (unfollow: boolean) =>
      (await apiRequest(unfollow ? "DELETE" : "POST", `/api/collectors/${username}/follow`)).json(),
    onSuccess: (data) => {
      queryClient.setQueryData(["/api/collectors", username, "follow-info"], (old: any) => ({ ...old, ...data }));
    },
    onError: (err: any) => {
      toast({ title: "Could not update follow", description: String(err?.message || err), variant: "destructive" });
    },
  });

  const blockMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/social/block", { blockedUserId: profile?.user.id }),
    onSuccess: () => {
      toast({ title: "User blocked" });
      setShowBlockModal(false);
      setLocation("/social");
    },
    onError: (e: any) => toast({ title: "Failed to block user", description: e.message, variant: "destructive" }),
  });

  const reportMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/report", { contentType: "user", contentId: profile?.user.id, reason: reportReason }),
    onSuccess: () => {
      toast({ title: "Report submitted", description: "We review all reports within 24 hours." });
      setShowReportModal(false);
      setReportReason(null);
    },
    onError: (e: any) => toast({ title: "Failed to submit report", description: e.message, variant: "destructive" }),
  });

  const playEntrance = useEntranceDecision(!!profile, `profile:${username}`);

  if (profileLoading) {
    return (
      <div className="cc-root min-h-screen" data-entrance="settled" aria-busy="true" aria-label="Loading collector profile">
        <div className="h-44 sm:h-56 lg:h-64 bg-gradient-to-br from-red-900/60 to-[var(--cc-bg)] animate-pulse" />
        <div className="max-w-6xl mx-auto px-4 sm:px-6 -mt-14 sm:-mt-16 flex items-end gap-4">
          <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-white/10 animate-pulse ring-4 ring-[var(--cc-bg)]" />
          <div className="space-y-2 pb-2">
            <div className="h-7 w-44 bg-white/10 animate-pulse" />
            <div className="h-4 w-24 bg-white/10 animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (profileError || !profile) {
    const msg = (profileError as Error)?.message || "";
    const unavailable = msg.includes("not available");
    return (
      <StateShell>
        <div className="cc-panel cc-panel--quiet text-center max-w-md w-full p-8">
          {unavailable ? <ShieldOff className="w-14 h-14 mx-auto mb-4 text-white/30" /> : <UserX className="w-14 h-14 mx-auto mb-4 text-white/30" />}
          <h1 className="cc-title text-3xl text-white mb-2">{unavailable ? "Profile Not Available" : "Collector Not Found"}</h1>
          <p className="text-white/65 mb-6 break-words">
            {unavailable ? "You can't view this collector's profile." : `No collector found with username "${username}".`}
          </p>
          <button type="button" onClick={() => setLocation("/social")} className="cc-btn cc-btn--sm cc-focus mx-auto">
            <ArrowLeft aria-hidden="true" /><span>Back to Social Hub</span>
          </button>
        </div>
      </StateShell>
    );
  }

  // Limited locked card: private or friends-only profile the viewer can't see
  if ((profile as any).limited) {
    const lim = profile as any;
    const limUser = lim.user;
    const rel = lim.relationship;
    const limName = limUser.username || limUser.displayName;
    return (
      <StateShell>
        <div className="cc-panel cc-panel--quiet text-center max-w-sm w-full p-8">
          <div className="cc-avatar mx-auto mb-4 w-fit">
            <Avatar className="w-24 h-24 bg-[var(--cc-bg)]">
              <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(limUser.collectorAvatarKey) ?? limUser.photoURL ?? undefined} />
              <AvatarFallback className="bg-red-600 text-white text-2xl font-bold">{limName?.charAt(0)?.toUpperCase()}</AvatarFallback>
            </Avatar>
          </div>
          <h1 className="cc-name text-3xl break-words">@{limUser.username}</h1>
          <div className="flex items-center justify-center gap-2 text-white/80 mt-3 mb-1">
            <Lock className="w-4 h-4" aria-hidden="true" />
            <p className="font-medium">{lim.visibility === "private" ? "This profile is private" : "This profile is friends-only"}</p>
          </div>
          <p className="text-sm text-white/55 mb-6">
            {lim.visibility === "private"
              ? "This collector keeps their vault to themselves."
              : "Follow each other to become friends and see this profile."}
          </p>
          {rel && (
            <button
              type="button"
              onClick={() => followMutation.mutate(rel.isFollowing)}
              disabled={followMutation.isPending}
              className={`cc-btn cc-btn--sm cc-focus mx-auto disabled:opacity-60${rel.isFollowing ? "" : " cc-btn--primary"}`}
              data-testid="button-follow-locked"
            >
              <span>{rel.isFollowing ? "Following" : rel.followsYou ? "Follow Back" : "Follow"}</span>
            </button>
          )}
          <button type="button" onClick={() => setLocation("/social")} className="cc-link mt-4 inline-flex items-center gap-1.5">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to Social Hub
          </button>
        </div>
      </StateShell>
    );
  }

  const { user, stats, xp, isOwnProfile, approvedContributions } = profile;
  // Fail closed for visitors; collection visibility alone also allows friends.
  const canViewTopCards = isOwnProfile || profile.canViewTopCards === true;
  // Usernames only on public-facing pages — never real names.
  const displayName = user.username || user.displayName;
  const wishlistCards = wishlistData?.cards ?? [];
  const wishlistPrivate = wishlistData?.private ?? false;
  const tradeCards = tradeBlockData?.cards ?? [];
  const earnedBadges = badgesData;
  const showValue = canViewTopCards && stats.totalValue !== null && stats.totalValue !== undefined;

  const handleMessageClick = () => {
    setLocation(`/social?message=${user.id}`);
  };

  const navItems: ProfileNavItem[] = [
    { value: "overview", label: "Overview", icon: LayoutGrid },
    ...(canViewTopCards ? [{ value: "top-cards", label: "Top Cards", icon: TrendingUp }] : []),
    { value: "trade-block", label: "Trade Block", icon: Repeat2 },
    { value: "wishlist", label: "Wishlist", icon: Heart },
    { value: "collections", label: "Collections", icon: ShoppingBag },
    { value: "badges", label: "Badges", icon: Award },
    { value: "contributions", label: "Images", icon: Image },
    { value: "ratings", label: "Ratings", icon: Star },
  ];
  const tab = navItems.some((t) => t.value === activeTab) ? activeTab : "overview";

  // One snapshot replaces the old red pill strip AND the duplicate Collector
  // Stats card. Same sources and calculations as before; each tile opens the
  // matching section (Value → Top Cards, as before).
  const snapshot: SnapshotTile[] = [
    { key: "cards", label: "Cards", value: formatCount(stats.totalCards), aria: stats.totalCards.toLocaleString(), tooltip: "Total cards in this collection",
      onClick: canViewTopCards ? () => setActiveTab("top-cards") : undefined },
    ...(showValue ? [{ key: "value" as const, label: "Value", value: formatUsdCompact(Number(stats.totalValue)),
      aria: `$${Number(stats.totalValue).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} US dollars`,
      tooltip: "Cached market value of all priced copies, in US dollars", onClick: () => setActiveTab("top-cards") }] : []),
    { key: "wishlist", label: "Wishlist", value: formatCount(stats.wishlistItems ?? 0), aria: String(stats.wishlistItems ?? 0), tooltip: "Cards on the wishlist", onClick: () => setActiveTab("wishlist") },
    { key: "trade", label: "For Trade", value: formatCount(tradeCards.length), aria: String(tradeCards.length), tooltip: "Cards available for trade", onClick: () => setActiveTab("trade-block") },
    { key: "powers", label: "Super Powers", value: formatCount(earnedBadges.length), aria: String(earnedBadges.length), tooltip: "Badges and achievements earned", onClick: () => setActiveTab("badges") },
    { key: "images", label: "Images", value: formatCount(approvedContributions), aria: String(approvedContributions), tooltip: "Approved card image contributions", onClick: () => setActiveTab("contributions") },
  ];

  const panel = (value: string, children: React.ReactNode) => (
    <div role="tabpanel" id={`profile-panel-${value}`} aria-labelledby={`profile-tab-${value}`} tabIndex={0} className="focus:outline-none space-y-6 sm:space-y-8 min-w-0">
      {children}
    </div>
  );

  return (
    <EntranceContext.Provider value={playEntrance}>
    <div className="cc-root min-h-screen overflow-x-clip pb-12" data-entrance={playEntrance ? "play" : "settled"} data-testid="collector-profile">
      <ProfileHero
        user={user}
        level={xp.level}
        isOwnProfile={isOwnProfile}
        followInfo={followInfo}
        coverNew={coverState?.galleryNew}
        onEditCover={() => setCoverGalleryOpen(true)}
        onEditProfile={() => setLocation("/profile")}
        onFollow={() => followInfo && followMutation.mutate(followInfo.isFollowing)}
        followPending={followMutation.isPending}
        onMessage={handleMessageClick}
        onBlock={() => setShowBlockModal(true)}
        onReport={() => setShowReportModal(true)}
      />
      {isOwnProfile && (
        <VaultCoverGallery
          open={coverGalleryOpen}
          onOpenChange={(o) => { setCoverGalleryOpen(o); if (!o) setCoverHighlight(null); }}
          highlightId={coverHighlight}
          onUpgrade={()=>{setCoverGalleryOpen(false); setCoverUpgrade(true)}}
        />
      )}

      {isOwnProfile && coverUpgrade && <UpgradeModal isOpen currentPlan={user.plan} trigger="vault_covers"
        title="Unlock the SUPER_HERO Cover Pack" description="Choose from 13 exclusive Vault Covers while you're a SUPER_HERO."
        onClose={()=>{setCoverUpgrade(false);setCoverGalleryOpen(true)}}/>}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 mt-6 space-y-6">
        <ProfileSnapshot tiles={snapshot} />

        {/* Profile XP is the server's computeUserXp snapshot; no level-up
            effect here, so visiting a collector can never celebrate. */}
        <CollectorProgress xp={xp} testId="profile-xp-progress" base="420ms" />

        <ProfileNav items={navItems} value={tab} onChange={setActiveTab} />

        {tab === "overview" && panel("overview", <>
          {canViewTopCards && <TopCardsPreview username={username} onSeeAll={() => setActiveTab("top-cards")} />}

          {earnedBadges.length > 0 && (
            <SuperPowersPreview badges={earnedBadges} onSelect={setSelectedBadge} onViewAll={() => setActiveTab("badges")} />
          )}

          <ShowroomSection title="Trade Block" onViewAll={() => setActiveTab("trade-block")} testId="section-trade-preview">
            {tradeCards.length === 0 ? (
              <p className="cc-panel cc-panel--quiet cc-panel--sm cc-empty-note" data-testid="trade-preview-empty"><Repeat2 aria-hidden="true" /> No cards listed for trade yet.</p>
            ) : (
              <CardPreviewRow testId="trade-preview" cards={tradeCards.map((c: any) => ({ key: c.id, imageUrl: c.frontImageUrl, name: c.cardName ?? "Card" }))} />
            )}
          </ShowroomSection>

          <ShowroomSection title="Wishlist" onViewAll={() => setActiveTab("wishlist")} testId="section-wishlist-preview">
            {wishlistPrivate ? (
              <p className="cc-panel cc-panel--quiet cc-panel--sm cc-empty-note"><EyeOff aria-hidden="true" /> Wishlist is private</p>
            ) : wishlistCards.length === 0 ? (
              <p className="cc-panel cc-panel--quiet cc-panel--sm cc-empty-note"><Heart aria-hidden="true" /> No wishlist cards yet.</p>
            ) : (
              <CardPreviewRow testId="wishlist-preview" cards={wishlistCards.map((c) => ({ key: c.id, imageUrl: c.frontImageUrl, name: c.cardName, sub: c.setName }))} />
            )}
          </ShowroomSection>
        </>)}

        {tab === "top-cards" && canViewTopCards && panel("top-cards",
          <CollectionValueList key={username} username={username} title="Top Cards" showSummary variant="command" />
        )}

        {tab === "trade-block" && panel("trade-block",
          <ShowroomSection title="Trade Block" sub={tradeCards.length ? `${tradeCards.length} cards` : undefined}>
            {tradeCards.length === 0 ? (
              <div className="cc-panel cc-panel--quiet">
                <ShowroomEmpty
                  compact
                  icon={<Repeat2 className="w-9 h-9" />}
                  title="No cards listed for trade yet."
                  sub={isOwnProfile ? undefined : `${displayName} hasn't listed any cards for trade.`}
                />
              </div>
            ) : (
              <div className="grid gap-2.5" style={CARD_GRID}>
                {tradeCards.map((c: any) => <ShowcaseCard key={c.id} imageUrl={c.frontImageUrl} name={c.cardName ?? "Card"} accent="gold" />)}
              </div>
            )}
          </ShowroomSection>
        )}

        {tab === "wishlist" && panel("wishlist",
          <ShowroomSection title="Wishlist" sub={!wishlistPrivate && !wishlistLoading ? `${wishlistCards.length} cards` : undefined}>
            {wishlistPrivate ? (
              <div className="cc-panel cc-panel--quiet"><ShowroomEmpty icon={<EyeOff className="w-12 h-12" />} title="Wishlist is private" sub={`${displayName} has their wishlist set to private.`} /></div>
            ) : wishlistLoading ? (
              <ShowroomSpinner />
            ) : wishlistCards.length === 0 ? (
              <div className="cc-panel cc-panel--quiet"><ShowroomEmpty icon={<Heart className="w-12 h-12" />} title="No wishlist cards yet."
                sub={isOwnProfile ? "Add cards to your wishlist from any card detail page." : `${displayName} hasn't added any wishlist cards yet.`} /></div>
            ) : (
              <div className="grid gap-2.5" style={CARD_GRID} data-testid="wishlist-grid">
                {wishlistCards.map((c) => (
                  <ShowcaseCard
                    key={c.id}
                    accent="pink"
                    imageUrl={c.frontImageUrl}
                    name={c.cardName}
                    sub={`#${c.cardNumber} · ${cardSetLabel(c.setName)}`}
                    price={c.estimatedValue ? `$${Number(c.estimatedValue).toFixed(2)}` : undefined}
                    corner={c.priority === "high" ? <span className="cc-tag cc-tag--red !text-[0.6rem]">High</span> : undefined}
                    testId={`wishlist-card-${c.id}`}
                  />
                ))}
              </div>
            )}
          </ShowroomSection>
        )}

        {tab === "collections" && panel("collections",
          <ShowroomSection title="Personal Collections">
            {bindersLoading ? (
              <ShowroomSpinner />
            ) : bindersData?.private ? (
              <div className="cc-panel cc-panel--quiet"><ShowroomEmpty icon={<EyeOff className="w-12 h-12" />} title="Personal Collections are private." sub={`${displayName} has chosen to keep their collections private.`} /></div>
            ) : !bindersData?.binders?.length ? (
              <div className="cc-panel cc-panel--quiet">
                <ShowroomEmpty icon={<ShoppingBag className="w-12 h-12" />} title="No Personal Collections yet."
                  sub={isOwnProfile ? "Create a Personal Collection to organize your favorite cards." : `${displayName} hasn't created any Personal Collections yet.`}>
                  {isOwnProfile && (
                    <button type="button" onClick={() => setLocation("/pc-binders")} className="cc-btn cc-btn--sm cc-btn--primary cc-focus mt-4">
                      <Plus aria-hidden="true" /><span>Open Personal Collections</span>
                    </button>
                  )}
                </ShowroomEmpty>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {bindersData.binders.map((binder) => (
                  <button
                    key={binder.id}
                    type="button"
                    onClick={() => setLocation(isOwnProfile ? `/pc-binders/${binder.id}` : `/collectors/${username}/binders/${binder.id}`)}
                    className="cc-panel cc-panel--quiet cc-panel--sm cc-showcase cc-focus"
                    style={accentStyle("violet")}
                    data-testid={`binder-card-${binder.id}`}
                  >
                    <div className="h-36 flex items-center justify-center overflow-hidden p-2">
                      {binder.coverImageUrl ? (
                        <CardThumbnail size="grid" src={binder.coverImageUrl} alt={binder.name} className="max-h-full max-w-full object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.6)]" />
                      ) : (
                        <ShoppingBag className="w-10 h-10 text-[var(--cc-violet)] opacity-60" aria-hidden="true" />
                      )}
                    </div>
                    <div className="cc-showcase__meta">
                      <div className="flex items-center justify-between gap-2">
                        <p className="cc-showcase__name">{binder.name}</p>
                        <span className="text-xs text-white/55 whitespace-nowrap cc-num">{binder.totalCards} cards</span>
                      </div>
                      {binder.category && <p className="text-xs text-[var(--cc-violet)] mt-0.5 capitalize">{binder.category}</p>}
                      {binder.description && <p className="text-xs text-white/55 mt-1 break-words">{binder.description}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </ShowroomSection>
        )}

        {tab === "badges" && panel("badges",
          <ShowroomSection title="Super Powers" sub={`${earnedBadges.length} earned`}>
            <SuperPowersAll
              badges={earnedBadges}
              loading={badgesLoading}
              onSelect={setSelectedBadge}
              emptySub={isOwnProfile ? "Keep collecting and engaging with the community to earn badges." : `${displayName} hasn't earned any badges yet.`}
            />
          </ShowroomSection>
        )}

        {tab === "contributions" && panel("contributions",
          <ShowroomSection title="Image Contributions">
            {(contributions?.approved ?? 0) === 0 && (contributions?.pending ?? 0) === 0 ? (
              <div className="cc-panel cc-panel--quiet">
                <ShowroomEmpty icon={<Image className="w-12 h-12" />} title="No image contributions yet."
                  sub={isOwnProfile ? "Submit card images from any card detail page to help build the community's card library — you'll earn XP for every approved image." : `${displayName} hasn't contributed any card images yet.`} />
              </div>
            ) : (
              <div className="space-y-5">
                <div className={`grid gap-2.5 ${isOwnProfile ? "grid-cols-3" : "grid-cols-2"} max-w-xl`}>
                  <ContributionStat accent="green" icon={<CheckCircle className="w-6 h-6" />} value={(contributions?.approved ?? 0).toLocaleString()} label="Approved" />
                  {isOwnProfile && <ContributionStat accent="gold" icon={<Clock className="w-6 h-6" />} value={(contributions?.pending ?? 0).toLocaleString()} label="Pending" />}
                  <ContributionStat accent="red" icon={<Sparkles className="w-6 h-6" />} value={(contributions?.xpEarned ?? 0).toLocaleString()} label="XP Earned" />
                </div>
                <p className="flex items-center gap-2 text-sm">
                  {contributions?.showAttribution === false ? (
                    <span className="inline-flex items-center gap-1.5 text-white/60"><EyeOff className="w-4 h-4" aria-hidden="true" /> Contributions shown anonymously</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[var(--cc-green)]"><UserCircle className="w-4 h-4" aria-hidden="true" /> Credited on contributed images</span>
                  )}
                </p>
                {isOwnProfile && (
                  <p className="text-xs text-white/50 max-w-xl">
                    You earn {XP_PER_APPROVED_IMAGE} XP per approved image, plus a one-time {XP_FIRST_APPROVED_IMAGE_BONUS} XP bonus for your first contribution.
                    Manage whether your name appears on images in the Settings tab.
                  </p>
                )}
              </div>
            )}
          </ShowroomSection>
        )}

        {tab === "ratings" && panel("ratings",
          <ShowroomSection title="Trade Ratings">
            <div className="cc-panel cc-panel--quiet">
              <ShowroomEmpty icon={<Star className="w-12 h-12" />} title="No completed trade ratings yet." sub="Trade ratings will appear here once trades are completed." />
            </div>
          </ShowroomSection>
        )}
      </div>

      {/* Block Confirmation Modal */}
      <Dialog open={showBlockModal} onOpenChange={setShowBlockModal}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-orange-600">Block {displayName}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-600">
            They won't be able to see your profile, message you, or interact with you. This will also remove any existing friendship.
          </p>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowBlockModal(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => blockMutation.mutate()} disabled={blockMutation.isPending}>
              {blockMutation.isPending ? "Blocking..." : "Block User"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Badge Detail Modal */}
      <Dialog open={!!selectedBadge} onOpenChange={(open) => !open && setSelectedBadge(null)}>
        <DialogContent className="max-w-md mx-auto" data-testid="badge-detail-modal">
          {selectedBadge && (() => {
            const badgeName = selectedBadge.badge?.name ?? selectedBadge.name ?? "Badge";
            const description = selectedBadge.badge?.description ?? selectedBadge.description ?? "";
            const rarity = selectedBadge.badge?.rarity ?? selectedBadge.rarity ?? "bronze";
            const iconUrl = selectedBadge.badge?.iconUrl ?? selectedBadge.iconUrl;
            const category = selectedBadge.badge?.category ?? selectedBadge.category ?? "Achievement";
            return (
              <div className="text-center">
                <div className="flex justify-center mb-6">
                  <BadgeIcon name={badgeName} iconUrl={iconUrl} rarity={rarity} size="lg" glow />
                </div>
                <DialogHeader className="mb-4">
                  <DialogTitle className="text-2xl font-bold text-gray-900 text-center">{badgeName}</DialogTitle>
                </DialogHeader>
                <div className="flex justify-center gap-2 mb-4">
                  <span className="text-sm px-3 py-1 rounded-full bg-purple-100 text-purple-700">{category}</span>
                  <span className="text-sm px-3 py-1 rounded-full bg-gray-100 text-gray-700 capitalize">{rarity}</span>
                </div>
                {description && (
                  <div className="bg-gray-50 rounded-xl p-4 mb-4">
                    <p className="text-gray-700 text-base leading-relaxed">{description}</p>
                  </div>
                )}
                {(() => {
                  const badgeId = selectedBadge.badge?.id ?? selectedBadge.badgeId;
                  const stat = badgeUnlockStats?.[badgeId];
                  return stat ? (
                    <div className="mb-4 text-sm text-gray-500" data-testid="badge-unlock-percent">
                      Unlocked by {stat.percent}% of collectors
                    </div>
                  ) : null;
                })()}
                <div className="bg-green-50 rounded-xl p-4 border border-green-200">
                  <div className="flex items-center justify-center gap-2 text-green-600">
                    <Award className="w-5 h-5" />
                    <span className="font-medium">
                      Earned on {selectedBadge.earnedAt
                        ? new Date(selectedBadge.earnedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
                        : 'Unknown'}
                    </span>
                  </div>
                </div>
                <Button variant="outline" className="mt-6 w-full" onClick={() => setSelectedBadge(null)} data-testid="button-close-badge-modal">
                  Close
                </Button>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      <Dialog open={showReportModal} onOpenChange={setShowReportModal}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Report {displayName}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-gray-600">Why are you reporting this user?</p>
            <Select value={reportReason ?? ""} onValueChange={setReportReason}>
              <SelectTrigger className="bg-white">
                <SelectValue placeholder="Select a reason..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="spam">Spam or fake account</SelectItem>
                <SelectItem value="harassment">Harassment or bullying</SelectItem>
                <SelectItem value="inappropriate">Inappropriate content</SelectItem>
                <SelectItem value="scam">Scam or fraud</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowReportModal(false)}>Cancel</Button>
            <Button
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={() => reportMutation.mutate()}
              disabled={!reportReason || reportMutation.isPending}
            >
              {reportMutation.isPending ? "Submitting..." : "Submit Report"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </EntranceContext.Provider>
  );
}
