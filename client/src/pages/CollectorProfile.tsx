import { useEffect, useState } from "react";
import { useParams, useLocation, useSearch } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/contexts/AuthContext";
import {
  ArrowLeft, MapPin, Globe, Calendar, MessageCircle, UserPlus, UserCheck, UserX,
  ShieldOff, Flag, MoreVertical, Star, Award, Image, ShoppingBag, Heart,
  Package, Edit, Zap, TrendingUp, CheckCircle, Clock, EyeOff, Repeat2, Lock,
  Instagram, ExternalLink, Settings, Sparkles, UserCircle, Palette
} from "lucide-react";
import { ComicBolt } from "@/components/ui/comic-bolt";
import { normalizeExternalProfileUrl } from "@shared/externalProfileUrl";
import type { XpProgress } from "@shared/xp";
import { XP_PER_APPROVED_IMAGE, XP_FIRST_APPROVED_IMAGE_BONUS } from "@shared/xp";
import BadgeIcon from "@/components/profile/BadgeIcon";
import { avatarUrl } from "@/lib/collectorAvatars";
import { VaultCoverBanner } from "@/components/profile/VaultCoverBanner";
import { VaultCoverGallery } from "@/components/profile/VaultCoverGallery";
import { VAULT_COVERS_QUERY_KEY, type VaultCoverStateDto } from "@/lib/vaultCovers";
import { CollectionValueList } from "@/components/collection/collection-value-list";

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

function StatPill({ value, label, icon }: { value: string | number; label: string; icon?: JSX.Element }) {
  return (
    <div className="flex flex-col items-center px-4 py-2 bg-white/10 rounded-xl backdrop-blur-sm border border-white/20 min-w-[70px]">
      {icon && <div className="text-white/70 mb-1">{icon}</div>}
      <span className="text-white font-bold text-lg leading-none">{value}</span>
      <span className="text-white/70 text-xs mt-0.5 text-center leading-tight">{label}</span>
    </div>
  );
}

function EmptyState({ icon, title, subtitle }: { icon: JSX.Element; title: string; subtitle?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="text-gray-300 mb-4">{icon}</div>
      <p className="text-lg font-semibold text-gray-600 mb-1">{title}</p>
      {subtitle && <p className="text-sm text-gray-400 max-w-xs">{subtitle}</p>}
    </div>
  );
}

export default function CollectorProfile() {
  const { username } = useParams<{ username: string }>();
  const [, setLocation] = useLocation();
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState("overview");
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  const [selectedBadge, setSelectedBadge] = useState<EarnedBadge | null>(null);
  // Vault Covers: ?vaultCovers=open[&highlight=<id>] opens the gallery (announcement / notifications).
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

  if (profileLoading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="h-48 bg-gradient-to-r from-red-700 to-red-500 animate-pulse" />
        <div className="max-w-4xl mx-auto px-4 -mt-16">
          <div className="w-32 h-32 rounded-full bg-gray-300 animate-pulse border-4 border-white mb-4" />
          <div className="h-6 bg-gray-200 rounded w-48 mb-2 animate-pulse" />
          <div className="h-4 bg-gray-200 rounded w-32 animate-pulse" />
        </div>
      </div>
    );
  }

  if (profileError || !profile) {
    const msg = (profileError as Error)?.message || "";
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="text-center max-w-md">
          {msg.includes("not available") ? (
            <ShieldOff className="w-16 h-16 mx-auto mb-4 text-gray-300" />
          ) : (
            <UserX className="w-16 h-16 mx-auto mb-4 text-gray-300" />
          )}
          <h1 className="text-2xl font-bold text-gray-800 mb-2">
            {msg.includes("not available") ? "Profile Not Available" : "Collector Not Found"}
          </h1>
          <p className="text-gray-500 mb-6">
            {msg.includes("not available")
              ? "You can't view this collector's profile."
              : `No collector found with username "${username}".`}
          </p>
          <Button onClick={() => setLocation("/social")} variant="outline">
            <ArrowLeft className="w-4 h-4 mr-2" /> Back to Social Hub
          </Button>
        </div>
      </div>
    );
  }

  // Limited locked card: private or friends-only profile the viewer can't see
  if ((profile as any).limited) {
    const lim = profile as any;
    const limUser = lim.user;
    const rel = lim.relationship;
    const limName = limUser.username || limUser.displayName;
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8 text-center max-w-sm w-full">
          <Avatar className="w-24 h-24 mx-auto mb-4 ring-4 ring-gray-100">
            <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(limUser.collectorAvatarKey) ?? limUser.photoURL ?? undefined} />
            <AvatarFallback className="bg-red-600 text-white text-2xl font-bold">
              {limName?.charAt(0)?.toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <h1 className="text-xl font-bold text-gray-900">@{limUser.username}</h1>
          <div className="flex items-center justify-center gap-2 text-gray-500 mt-3 mb-1">
            <Lock className="w-4 h-4" />
            <p className="font-medium">
              {lim.visibility === "private" ? "This profile is private" : "This profile is friends-only"}
            </p>
          </div>
          <p className="text-sm text-gray-400 mb-6">
            {lim.visibility === "private"
              ? "This collector keeps their vault to themselves."
              : "Follow each other to become friends and see this profile."}
          </p>
          {rel && (
            <Button
              onClick={() => followMutation.mutate(rel.isFollowing)}
              disabled={followMutation.isPending}
              variant={rel.isFollowing ? "outline" : "default"}
              className={rel.isFollowing ? "rounded-full" : "rounded-full bg-red-600 hover:bg-red-700 text-white"}
              data-testid="button-follow-locked"
            >
              {rel.isFollowing ? "Following" : rel.followsYou ? "Follow Back" : "Follow"}
            </Button>
          )}
          <div className="mt-4">
            <Button onClick={() => setLocation("/social")} variant="ghost" size="sm" className="text-gray-500">
              <ArrowLeft className="w-4 h-4 mr-2" /> Back to Social Hub
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const { user, stats, xp, isOwnProfile, canViewWishlist, friendStatus, approvedContributions } = profile;
  // Fail closed for visitors; collection visibility alone also allows friends.
  const canViewTopCards = isOwnProfile || profile.canViewTopCards === true;
  const isSuperHero = user.plan === "SUPER_HERO";
  // Usernames only on public-facing pages — never real names.
  const displayName = user.username || user.displayName;
  const wishlistCards = wishlistData?.cards ?? [];
  const wishlistPrivate = wishlistData?.private ?? false;
  const tradeCards = tradeBlockData?.cards ?? [];
  const earnedBadges = badgesData;

  const handleMessageClick = () => {
    setLocation(`/social?message=${user.id}`);
  };

  return (
    <div className="min-h-screen bg-gray-50 overflow-x-clip">
      {/* Hero Banner (Vault Cover; original red when none selected) */}
      <VaultCoverBanner coverId={user.vaultCoverId} className="h-44 md:h-56">
        <div className="absolute top-4 left-4">
          <Button
            size="sm"
            onClick={() => window.history.back()}
            className="bg-white/95 text-gray-900 hover:bg-white shadow-md font-semibold rounded-full px-4"
          >
            <ArrowLeft className="w-4 h-4 mr-1" /> Back
          </Button>
        </div>
        {isOwnProfile && (
          <div className="absolute top-4 right-4">
            <Button
              size="sm"
              onClick={() => setCoverGalleryOpen(true)}
              data-testid="button-edit-cover"
              className="relative bg-black/60 hover:bg-black/75 text-white border border-white/40 backdrop-blur-sm shadow-md font-semibold rounded-full px-3"
            >
              <Palette className="w-4 h-4 mr-1.5" /> Edit Cover
              {coverState?.galleryNew && (
                <span className="absolute -top-2 -right-2 bg-yellow-400 text-yellow-950 text-[10px] font-black px-1.5 py-0.5 rounded-full shadow" data-testid="badge-cover-new">
                  NEW
                </span>
              )}
            </Button>
          </div>
        )}
      </VaultCoverBanner>
      {isOwnProfile && (
        <VaultCoverGallery
          open={coverGalleryOpen}
          onOpenChange={(o) => { setCoverGalleryOpen(o); if (!o) setCoverHighlight(null); }}
          highlightId={coverHighlight}
        />
      )}

      <div className="max-w-4xl mx-auto px-4">
        {/* Avatar + Identity row */}
        <div className="flex flex-wrap items-end justify-between gap-y-2 -mt-16 md:-mt-20 mb-4">
          <div className="relative">
            <Avatar className={`w-28 h-28 md:w-36 md:h-36 border-4 shadow-xl ${isSuperHero ? "border-yellow-400" : "border-white"}`}>
              <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(user.collectorAvatarKey) ?? user.photoURL} alt={displayName} />
              <AvatarFallback className="bg-red-600 text-white text-4xl font-bold">
                {displayName.charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            {isSuperHero && (
              <div className="absolute -bottom-1 -right-1 bg-yellow-400 rounded-full p-1 shadow-md">
                <Star className="w-4 h-4 text-yellow-900 fill-yellow-900" />
              </div>
            )}
          </div>

          {/* CTA Buttons (desktop) */}
          <div className="flex flex-wrap items-center gap-2 mb-2">
            {isOwnProfile ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setLocation("/profile")}
                className="bg-white border-gray-300 text-gray-700 hover:bg-gray-50"
              >
                <Settings className="w-4 h-4 mr-1.5" /> Settings
              </Button>
            ) : (
              <>
                {followInfo && (followInfo.canFollow || followInfo.isFollowing) && (
                  <Button
                    size="sm"
                    onClick={() => followMutation.mutate(followInfo.isFollowing)}
                    disabled={followMutation.isPending}
                    data-testid="button-follow"
                    className={followInfo.isFriend
                      ? "bg-zinc-900 hover:bg-zinc-800 text-amber-300 border border-amber-500/50"
                      : followInfo.isFollowing
                        ? "bg-white border border-gray-300 text-gray-700 hover:bg-gray-50"
                        : "bg-red-600 hover:bg-red-700 text-white font-bold"}
                  >
                    {followInfo.isFriend ? (
                      <><UserCheck className="w-4 h-4 mr-1.5" /> Friends</>
                    ) : followInfo.isFollowing ? (
                      <><UserCheck className="w-4 h-4 mr-1.5" /> Following</>
                    ) : (
                      <><UserPlus className="w-4 h-4 mr-1.5" /> Follow</>
                    )}
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={handleMessageClick}
                  className="bg-red-600 hover:bg-red-700 text-white"
                >
                  <MessageCircle className="w-4 h-4 mr-1.5" /> Message
                </Button>
                {/* Legacy "Add Friend" button removed: friendship is now earned
                    through mutual follows — the Follow button above handles the
                    whole ladder (Follow → Following → Friends). */}
                <div className="relative">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowOverflowMenu(v => !v)}
                    className="text-gray-500 hover:text-gray-700 px-2"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </Button>
                  {showOverflowMenu && (
                    <div className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-50 min-w-[140px]">
                      <button
                        className="w-full text-left px-4 py-2.5 text-sm text-orange-600 hover:bg-orange-50 flex items-center gap-2"
                        onClick={() => { setShowBlockModal(true); setShowOverflowMenu(false); }}
                      >
                        <ShieldOff className="w-4 h-4" /> Block User
                      </button>
                      <button
                        className="w-full text-left px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                        onClick={() => { setShowReportModal(true); setShowOverflowMenu(false); }}
                      >
                        <Flag className="w-4 h-4" /> Report User
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Name + badges */}
        <div className="mb-4">
          <div className="flex items-center flex-wrap gap-2 mb-1">
            <h1 className="text-2xl font-bold text-gray-900 break-words min-w-0 max-w-full">{displayName}</h1>
            <span className="inline-flex items-center gap-1 bg-gradient-to-r from-red-600 to-red-500 text-white px-2 py-0.5 rounded-full text-xs font-bold shadow-sm">
              <ComicBolt className="w-3 h-3 text-yellow-300" /> LVL {xp.level}
            </span>
            {isSuperHero && (
              <span className="inline-flex items-center gap-1 bg-yellow-100 text-yellow-800 border border-yellow-300 px-2 py-0.5 rounded-full text-xs font-bold">
                <Star className="w-3 h-3 fill-yellow-600 text-yellow-600" /> SUPER HERO
              </span>
            )}
            {user.isAdmin && (
              <span className="inline-flex items-center gap-1 bg-red-100 text-red-800 border border-red-300 px-2 py-0.5 rounded-full text-xs font-bold">
                <Zap className="w-3 h-3" /> Admin
              </span>
            )}
          </div>
          <p className="text-gray-500 text-sm mb-2">@{user.username}</p>
          {followInfo && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600 mb-2" data-testid="text-follow-counts">
              <span><span className="font-bold text-gray-900">{followInfo.followerCount}</span> Followers</span>
              <span><span className="font-bold text-gray-900">{followInfo.followingCount}</span> Following</span>
              <span><span className="font-bold text-gray-900">{followInfo.friendCount}</span> Friends</span>
              {followInfo.followsYou && !followInfo.isFriend && (
                <span className="text-xs bg-gray-100 border border-gray-200 rounded-full px-2 py-0.5">Follows you</span>
              )}
            </div>
          )}
          {user.bio && <p className="text-gray-700 text-sm mb-3 max-w-xl break-words">{user.bio}</p>}
          {user.collectorFocus && (
            <p className="text-sm mb-3 max-w-xl text-red-700 font-medium break-words">
              Collecting focus: <span className="text-gray-700 font-normal">{user.collectorFocus}</span>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-4 text-sm text-gray-500">
            {user.location && (
              <span className="flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" /> {user.location}
              </span>
            )}
            {normalizeExternalProfileUrl(user.website) && (
              <a href={normalizeExternalProfileUrl(user.website) ?? undefined} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-red-600 hover:underline min-w-0 max-w-full">
                <Globe className="w-3.5 h-3.5 shrink-0" /> <span className="break-all">{user.website}</span>
              </a>
            )}
            {normalizeExternalProfileUrl(user.instagramUrl, ["instagram.com"]) && (
              <a href={normalizeExternalProfileUrl(user.instagramUrl, ["instagram.com"]) ?? undefined} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-pink-600 hover:underline">
                <Instagram className="w-3.5 h-3.5" /> Instagram
              </a>
            )}
            {normalizeExternalProfileUrl(user.whatnotUrl, ["whatnot.com"]) && (
              <a href={normalizeExternalProfileUrl(user.whatnotUrl, ["whatnot.com"]) ?? undefined} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-purple-600 hover:underline">
                <ExternalLink className="w-3.5 h-3.5" /> Whatnot
              </a>
            )}
            <span className="flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" /> Joined {new Date(user.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })}
            </span>
          </div>
        </div>

        {/* Stats pills */}
        <div className="bg-gradient-to-r from-red-700 to-red-500 rounded-2xl p-4 mb-6 shadow-md">
          <div className="flex flex-wrap gap-3 justify-around">
            <StatPill value={stats.totalCards.toLocaleString()} label="Cards" icon={<Package className="w-4 h-4" />} />
            <StatPill value={stats.wishlistItems} label="Wishlist" icon={<Heart className="w-4 h-4" />} />
            <StatPill value={tradeCards.length} label="For Trade" icon={<Repeat2 className="w-4 h-4" />} />
            <StatPill value={stats.friendsCount} label="Friends" icon={<UserCheck className="w-4 h-4" />} />
            <StatPill value={earnedBadges.length} label="Badges" icon={<Award className="w-4 h-4" />} />
            <StatPill value={approvedContributions} label="Images" icon={<Image className="w-4 h-4" />} />
          </div>

          {/* Hero XP / Level progress bar */}
          <div className="mt-4 bg-white/10 rounded-xl p-3 backdrop-blur-sm border border-white/20">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-white font-bold text-sm flex items-center gap-1.5">
                <ComicBolt className="w-4 h-4 text-yellow-300" /> Level {xp.level}
                <span className="text-white/60 font-normal">/ {50}</span>
              </span>
              <span className="text-white/90 text-xs font-medium">
                {xp.isMaxLevel ? "MAX LEVEL" : `${xp.xpIntoLevel.toLocaleString()} / ${xp.xpForNextLevel.toLocaleString()} XP`}
              </span>
            </div>
            <div className="h-3 bg-black/25 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-yellow-300 via-amber-400 to-yellow-500 rounded-full transition-all duration-500"
                style={{ width: `${xp.progressPct}%` }}
              />
            </div>
            <div className="text-white/70 text-[11px] mt-1.5">
              {xp.totalXp.toLocaleString()} total XP
              {!xp.isMaxLevel && ` · ${(xp.xpForNextLevel - xp.xpIntoLevel).toLocaleString()} XP to Level ${xp.level + 1}`}
            </div>
          </div>
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="pb-10">
          <TabsList className="flex w-full overflow-x-auto justify-start gap-1 bg-white border border-gray-200 rounded-xl p-1 mb-6 shadow-sm no-scrollbar">
            {[
              { value: "overview", label: "Overview" },
              ...(canViewTopCards ? [{ value: "top-cards", label: "Top Cards" }] : []),
              { value: "trade-block", label: "Trade Block" },
              { value: "wishlist", label: "Wishlist" },
              { value: "collections", label: "Collections" },
              { value: "badges", label: "Badges" },
              { value: "contributions", label: "Images" },
              { value: "ratings", label: "Ratings" },
            ].map(tab => (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className="shrink-0 px-3 py-1.5 text-sm whitespace-nowrap data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-lg"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {/* ── Overview ── */}
          {canViewTopCards && <TabsContent value="top-cards">
            <CollectionValueList key={username} username={username} title="Top Cards" showSummary />
          </TabsContent>}
          <TabsContent value="overview" className="space-y-6">
            {canViewTopCards && <Card className="border border-gray-200 shadow-sm">
              <CardContent className="p-4">
                <CollectionValueList username={username} title="Top Cards" preview onSeeAll={() => setActiveTab("top-cards")} />
              </CardContent>
            </Card>}
            {/* Collector Stats card */}
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="pb-3 border-b border-gray-100">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <TrendingUp className="w-5 h-5 text-red-500" /> Collector Stats
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  {[
                    { label: "Cards Collected", value: stats.totalCards.toLocaleString(), color: "text-red-600" },
                    ...(canViewTopCards && stats.totalValue !== null ? [{ label: "Collection Value", value: `$${Number(stats.totalValue).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, color: "text-green-600" }] : []),
                    { label: "Wishlist Items", value: stats.wishlistItems, color: "text-purple-600" },
                    { label: "Friends", value: stats.friendsCount, color: "text-pink-600" },
                    { label: "Badges Earned", value: earnedBadges.length, color: "text-yellow-600" },
                    { label: "Collector Level", value: `Lvl ${xp.level}`, color: "text-blue-600" },
                  ].map(({ label, value, color }) => (
                    <div key={label} className="bg-gray-50 rounded-xl p-4 text-center">
                      {label === "Collection Value" ? <button onClick={() => setActiveTab("top-cards")} className="w-full hover:underline">
                        <div className={`text-2xl font-bold ${color} mb-1`}>{value}</div>
                        <div className="text-xs text-gray-500">{label} →</div>
                      </button> : <>
                      <div className={`text-2xl font-bold ${color} mb-1`}>{value}</div>
                      <div className="text-xs text-gray-500">{label}</div>
                      </>}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Recent badges preview */}
            {earnedBadges.length > 0 && (
              <Card className="border border-gray-200 shadow-sm">
                <CardHeader className="pb-3 border-b border-gray-100 flex flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                    <Award className="w-5 h-5 text-yellow-500" /> Recent Super Powers
                  </CardTitle>
                  <button onClick={() => setActiveTab("badges")} className="text-xs text-red-600 hover:underline">
                    View all →
                  </button>
                </CardHeader>
                <CardContent className="p-4">
                  <div className="flex flex-wrap gap-4">
                    {earnedBadges.slice(0, 6).map((b) => {
                      const badgeName = b.badge?.name ?? b.name ?? "Badge";
                      const rarity = b.badge?.rarity ?? b.rarity ?? "bronze";
                      const iconUrl = b.badge?.iconUrl ?? b.iconUrl;
                      return (
                        <div key={b.id} className="flex flex-col items-center gap-1.5 w-16 text-center">
                          <BadgeIcon name={badgeName} iconUrl={iconUrl} rarity={rarity} size="md" />
                          <span className="text-[11px] font-medium text-gray-600 leading-tight line-clamp-2">{badgeName}</span>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Trade block preview */}
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="pb-3 border-b border-gray-100 flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <Repeat2 className="w-5 h-5 text-blue-500" /> Trade Block Preview
                </CardTitle>
                <button onClick={() => setActiveTab("trade-block")} className="text-xs text-red-600 hover:underline">
                  View all →
                </button>
              </CardHeader>
              <CardContent className="p-4">
                {tradeCards.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-4">No cards available for trade yet.</p>
                ) : (
                  <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                    {tradeCards.slice(0, 6).map((c: any) => (
                      <div key={c.id} className="aspect-[2/3] bg-gray-100 rounded-lg overflow-hidden">
                        {c.frontImageUrl && <img src={c.frontImageUrl} alt={c.cardName} className="w-full h-full object-cover" />}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Wishlist preview */}
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="pb-3 border-b border-gray-100 flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <Heart className="w-5 h-5 text-red-500" /> Wishlist Preview
                </CardTitle>
                <button onClick={() => setActiveTab("wishlist")} className="text-xs text-red-600 hover:underline">
                  View all →
                </button>
              </CardHeader>
              <CardContent className="p-4">
                {wishlistPrivate ? (
                  <div className="flex items-center gap-2 text-sm text-gray-400 py-4 justify-center">
                    <EyeOff className="w-4 h-4" /> Wishlist is private
                  </div>
                ) : wishlistCards.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-4">No wishlist cards yet.</p>
                ) : (
                  <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                    {wishlistCards.slice(0, 6).map((c) => (
                      <div key={c.id} className="aspect-[2/3] bg-gray-100 rounded-lg overflow-hidden">
                        {c.frontImageUrl
                          ? <img src={c.frontImageUrl} alt={c.cardName} className="w-full h-full object-cover" />
                          : <div className="w-full h-full flex items-center justify-center text-gray-300 text-xs text-center p-1">{c.cardName}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Trade Block ── */}
          <TabsContent value="trade-block">
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="border-b border-gray-100">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <Repeat2 className="w-5 h-5 text-blue-500" /> Trade Block
                </CardTitle>
              </CardHeader>
              <CardContent>
                {tradeCards.length === 0 ? (
                  <EmptyState
                    icon={<Repeat2 className="w-14 h-14" />}
                    title="No cards available for trade yet."
                    subtitle={isOwnProfile ? "Mark cards in your collection as available for trade to show them here." : `${displayName} hasn't added any trade cards yet.`}
                  />
                ) : (
                  <div className="grid grid-cols-3 md:grid-cols-5 gap-3 p-4">
                    {tradeCards.map((c: any) => (
                      <div key={c.id} className="aspect-[2/3] bg-gray-100 rounded-xl overflow-hidden shadow-sm">
                        {c.frontImageUrl && <img src={c.frontImageUrl} alt={c.cardName} className="w-full h-full object-cover" />}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Wishlist ── */}
          <TabsContent value="wishlist">
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="border-b border-gray-100">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <Heart className="w-5 h-5 text-red-500" /> Wishlist
                  {!wishlistPrivate && <span className="text-sm font-normal text-gray-400">({wishlistCards.length} cards)</span>}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {wishlistPrivate ? (
                  <EmptyState
                    icon={<EyeOff className="w-14 h-14" />}
                    title="Wishlist is private"
                    subtitle={`${displayName} has their wishlist set to private.`}
                  />
                ) : wishlistLoading ? (
                  <div className="flex justify-center py-16">
                    <div className="w-8 h-8 border-4 border-red-500 border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : wishlistCards.length === 0 ? (
                  <EmptyState
                    icon={<Heart className="w-14 h-14" />}
                    title="No wishlist cards yet."
                    subtitle={isOwnProfile ? "Add cards to your wishlist from any card detail page." : `${displayName} hasn't added any wishlist cards yet.`}
                  />
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 p-4">
                    {wishlistCards.map((c) => (
                      <div key={c.id} className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-shadow">
                        <div className="aspect-[2/3] bg-gray-100 relative">
                          {c.frontImageUrl
                            ? <img src={c.frontImageUrl} alt={c.cardName} className="w-full h-full object-cover" />
                            : <div className="w-full h-full flex items-center justify-center text-gray-300 text-sm text-center p-2">{c.cardName}</div>}
                          {c.priority === "high" && (
                            <span className="absolute top-2 right-2 bg-red-500 text-white text-xs px-1.5 py-0.5 rounded-full">High</span>
                          )}
                        </div>
                        <div className="p-2">
                          <p className="font-semibold text-gray-800 text-sm leading-tight truncate">{c.cardName}</p>
                          <p className="text-xs text-gray-400 truncate">{c.setName}</p>
                          <div className="flex items-center justify-between mt-1">
                            <span className="text-xs text-gray-400">#{c.cardNumber}</span>
                            {c.estimatedValue && (
                              <span className="text-xs font-medium text-green-600">${Number(c.estimatedValue).toFixed(2)}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Personal Collections ── */}
          <TabsContent value="collections">
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="border-b border-gray-100">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <ShoppingBag className="w-5 h-5 text-purple-500" /> Personal Collections
                </CardTitle>
              </CardHeader>
              <CardContent>
                {bindersLoading ? (
                  <div className="flex justify-center py-16">
                    <div className="w-8 h-8 border-4 border-red-500 border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : bindersData?.private ? (
                  <EmptyState
                    icon={<EyeOff className="w-14 h-14" />}
                    title="Personal Collections are private."
                    subtitle={`${displayName} has chosen to keep their collections private.`}
                  />
                ) : !bindersData?.binders?.length ? (
                  <EmptyState
                    icon={<ShoppingBag className="w-14 h-14" />}
                    title="No Personal Collections yet."
                    subtitle={isOwnProfile
                      ? "Create a Personal Collection to organize your favorite cards."
                      : `${displayName} hasn't created any Personal Collections yet.`}
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
                    {bindersData.binders.map((binder) => (
                      <div
                        key={binder.id}
                        role="button"
                        onClick={() => setLocation(isOwnProfile ? `/pc-binders/${binder.id}` : `/collectors/${username}/binders/${binder.id}`)}
                        className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden cursor-pointer hover:shadow-md transition-shadow"
                        data-testid={`binder-card-${binder.id}`}
                      >
                        <div className="h-32 bg-gradient-to-br from-purple-100 to-red-100 flex items-center justify-center overflow-hidden">
                          {binder.coverImageUrl ? (
                            <img src={binder.coverImageUrl} alt={binder.name} className="w-full h-full object-cover" />
                          ) : (
                            <ShoppingBag className="w-10 h-10 text-purple-300" />
                          )}
                        </div>
                        <div className="p-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-sm text-gray-800 truncate">{binder.name}</p>
                            <span className="text-xs text-gray-400 whitespace-nowrap">{binder.totalCards} cards</span>
                          </div>
                          {binder.category && <p className="text-xs text-purple-500 mt-0.5 capitalize">{binder.category}</p>}
                          {binder.description && <p className="text-xs text-gray-500 mt-1 line-clamp-2">{binder.description}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Badges ── */}
          <TabsContent value="badges">
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="border-b border-gray-100">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <Award className="w-5 h-5 text-yellow-500" /> Super Powers
                  <span className="text-sm font-normal text-gray-400">({earnedBadges.length} earned)</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {badgesLoading ? (
                  <div className="flex justify-center py-16">
                    <div className="w-8 h-8 border-4 border-red-500 border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : earnedBadges.length === 0 ? (
                  <EmptyState
                    icon={<Award className="w-14 h-14" />}
                    title="No badges earned yet."
                    subtitle={isOwnProfile ? "Keep collecting and engaging with the community to earn badges." : `${displayName} hasn't earned any badges yet.`}
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4">
                    {earnedBadges.map((b) => {
                      const badgeName = b.badge?.name ?? b.name ?? "Badge";
                      const description = b.badge?.description ?? b.description ?? "";
                      const rarity = b.badge?.rarity ?? b.rarity ?? "bronze";
                      const iconUrl = b.badge?.iconUrl ?? b.iconUrl;
                      const points = b.badge?.points ?? b.points ?? 0;
                      return (
                        <div
                          key={b.id}
                          role="button"
                          onClick={() => setSelectedBadge(b)}
                          data-testid={`badge-item-${b.id}`}
                          className="flex items-center gap-3 p-3 rounded-xl border border-gray-200 bg-white shadow-sm cursor-pointer hover:shadow-md hover:border-yellow-300 transition-all"
                        >
                          <BadgeIcon name={badgeName} iconUrl={iconUrl} rarity={rarity} size="md" glow className="flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="font-semibold text-sm text-gray-800">{badgeName}</p>
                              <span className="text-xs text-gray-400 capitalize">{rarity}</span>
                            </div>
                            {description && <p className="text-xs text-gray-500 truncate">{description}</p>}
                            <p className="text-xs text-gray-400 mt-0.5">Earned {new Date(b.earnedAt).toLocaleDateString()}</p>
                          </div>
                          {points > 0 && (
                            <div className="text-xs font-bold text-red-500 flex items-center gap-0.5"><Sparkles className="w-3 h-3" />+{points}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Image Contributions ── */}
          <TabsContent value="contributions">
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="border-b border-gray-100">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <Image className="w-5 h-5 text-blue-500" /> Image Contributions
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                {(contributions?.approved ?? 0) === 0 && (contributions?.pending ?? 0) === 0 ? (
                  <EmptyState
                    icon={<Image className="w-14 h-14" />}
                    title="No image contributions yet."
                    subtitle={isOwnProfile ? "Submit card images from any card detail page to help build the community's card library — you'll earn XP for every approved image." : `${displayName} hasn't contributed any card images yet.`}
                  />
                ) : (
                  <div className="space-y-5">
                    <div className={`grid gap-4 ${isOwnProfile ? "grid-cols-3" : "grid-cols-2"} max-w-md mx-auto`}>
                      <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-center">
                        <CheckCircle className="w-7 h-7 text-green-500 mx-auto mb-1.5" />
                        <div className="text-2xl md:text-3xl font-bold text-green-700">{contributions?.approved ?? 0}</div>
                        <div className="text-xs md:text-sm text-green-600 mt-1">Approved</div>
                      </div>
                      {isOwnProfile && (
                        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-4 text-center">
                          <Clock className="w-7 h-7 text-yellow-500 mx-auto mb-1.5" />
                          <div className="text-2xl md:text-3xl font-bold text-yellow-700">{contributions?.pending ?? 0}</div>
                          <div className="text-xs md:text-sm text-yellow-600 mt-1">Pending</div>
                        </div>
                      )}
                      <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-center">
                        <Sparkles className="w-7 h-7 text-red-500 mx-auto mb-1.5" />
                        <div className="text-2xl md:text-3xl font-bold text-red-700">{(contributions?.xpEarned ?? 0).toLocaleString()}</div>
                        <div className="text-xs md:text-sm text-red-600 mt-1">XP Earned</div>
                      </div>
                    </div>

                    {/* Attribution status */}
                    <div className="flex items-center justify-center gap-2 text-sm">
                      {contributions?.showAttribution === false ? (
                        <span className="inline-flex items-center gap-1.5 text-gray-500 bg-gray-100 px-3 py-1.5 rounded-full">
                          <EyeOff className="w-4 h-4" /> Contributions shown anonymously
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-green-700 bg-green-50 px-3 py-1.5 rounded-full">
                          <UserCircle className="w-4 h-4" /> Credited on contributed images
                        </span>
                      )}
                    </div>

                    {isOwnProfile && (
                      <p className="text-center text-xs text-gray-400 max-w-sm mx-auto">
                        You earn {XP_PER_APPROVED_IMAGE} XP per approved image, plus a one-time {XP_FIRST_APPROVED_IMAGE_BONUS} XP bonus for your first contribution.
                        Manage whether your name appears on images in the Settings tab.
                      </p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Trade Ratings ── */}
          <TabsContent value="ratings">
            <Card className="border border-gray-200 shadow-sm">
              <CardHeader className="border-b border-gray-100">
                <CardTitle className="flex items-center gap-2 text-base text-gray-800">
                  <Star className="w-5 h-5 text-yellow-500" /> Trade Ratings
                </CardTitle>
              </CardHeader>
              <CardContent>
                <EmptyState
                  icon={<Star className="w-14 h-14" />}
                  title="No completed trade ratings yet."
                  subtitle="Trade ratings will appear here once trades are completed."
                />
              </CardContent>
            </Card>
          </TabsContent>

        </Tabs>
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

      {/* Report Modal */}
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

      {/* Click outside to close overflow menu */}
      {showOverflowMenu && (
        <div className="fixed inset-0 z-40" onClick={() => setShowOverflowMenu(false)} />
      )}
    </div>
  );
}
