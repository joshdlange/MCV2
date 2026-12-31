import { CardThumbnail } from "@/components/cards/card-thumbnail";
import { PicturePerfect } from "@/components/badges/PicturePerfect";
import { getRarityStyle as ring, getRarityGlow as glow } from "@/components/profile/BadgeIcon";
import { avatarUrl } from "@/lib/collectorAvatars";
import { ConversationControls, MessageQueryState } from "@/components/message-navigation";
import { filterMessageThreads, resolveMessageUser, type ConversationFilter, type MessageThread, type MessageUser } from "@/lib/messageNavigation";
import { useState, useEffect, useLayoutEffect, useRef, type TouchEvent } from "react";
import { useLocation, useSearch, Link } from "wouter";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { MessageComposer } from "@/components/message-composer";
import { createMessageDraft } from "@/lib/messageDraft";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { ChevronLeft, Image as ImageIcon, Users, MessageCircle, Award, User, Lock, Clock, Check, X, Search, UserPlus, Plus, Grid, List, Trophy, Star, Calendar, Info, ShieldOff, ShieldAlert, Flag, RefreshCw } from "lucide-react";
import { DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { apiRequest } from "@/lib/queryClient";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import { BadgeImage } from "@/components/badges/BadgeImage";
import { useAuth } from "@/contexts/AuthContext";
import { useAppStore } from "@/lib/store";
import { CollectorPerks } from "@/components/CollectorPerks";
import whatnotLogo from "@/assets/whatnot-logo.png";
import BadgeIcon from "@/components/profile/BadgeIcon";
import { BadgeTile } from "@/components/profile/showroom/SuperPowers";
import { CcHeading, CcHex, accentStyle, type CcAccent } from "@/components/command-center/primitives";
import { useHardwareBackHandler } from "@/hooks/useBackButton";
import "@/styles/command-center.css";
import "@/styles/collector-profile.css";
import "@/styles/social-hub.css";

type SocialTab = "friends" | "messages" | "badges" | "profile";

/**
 * The URL is the source of truth for the section and open conversation, so the
 * header Messages shortcut works while already on /social, refresh keeps the
 * section, and browser/Android back steps out of a conversation.
 *   ?tab=friends|messages|badges (superpowers → badges)
 *   ?tab=messages&user=ID   open conversation
 *   ?message=ID             legacy collector-profile link → same as above
 */
function parseSocialSearch(search: string): { tab: SocialTab; userId: number | null; legacy: boolean } {
  const params = new URLSearchParams(search);
  const id = (raw: string | null) => {
    const n = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const legacyId = id(params.get("message"));
  if (legacyId) return { tab: "messages", userId: legacyId, legacy: true };
  const requested = params.get("tab");
  const tab: SocialTab = requested === "friends" || requested === "messages" ? requested : "badges";
  return { tab, userId: tab === "messages" ? id(params.get("user")) : null, legacy: false };
}

interface Friend {
  id: number;
  status: string;
  requester: {
    id: number;
    username: string;
    displayName: string;
    photoURL?: string;
    collectorAvatarKey?: string | null;
  };
  recipient: {
    id: number;
    username: string;
    displayName: string;
    photoURL?: string;
    collectorAvatarKey?: string | null;
  };
}

interface Message {
  id: number;
  senderId: number;
  recipientId: number;
  content: string;
  imageUrl?: string | null;
  isRead: boolean;
  createdAt: string;
  sender: {
    id: number;
    username: string;
    displayName: string;
    photoURL?: string;
    collectorAvatarKey?: string | null;
  };
}

interface UserBadge {
  id: number;
  earnedAt: string;
  badge: {
    id: number;
    name: string;
    description: string;
    iconUrl?: string;
    category: string;
    rarity?: string;
    unlockHint?: string;
  };
}

interface ProfileStats {
  totalCards: number;
  totalValue: number;
  wishlistItems: number;
  friendsCount: number;
  badgesCount: number;
  completedSets: number;
  loginStreak: number;
}

interface SearchUser {
  id: number;
  username: string;
  displayName: string;
  photoURL?: string;
    collectorAvatarKey?: string | null;
  email: string;
}

export default function Social() {
  const [selectedFriendId, setSelectedFriendId] = useState<number | null>(null);
  const [selectedMessageUser, setSelectedMessageUser] = useState<MessageUser | null>(null);
  const [conversationSearch, setConversationSearch] = useState("");
  const [conversationFilter, setConversationFilter] = useState<ConversationFilter>("all");
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [messageUserSearch, setMessageUserSearch] = useState("");
  const [debouncedMessageUserSearch, setDebouncedMessageUserSearch] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedMessageUserSearch(messageUserSearch.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [messageUserSearch]);
  const openNewChat = () => {
    setMessageUserSearch("");
    setDebouncedMessageUserSearch("");
    setNewChatOpen(true);
  };
  const search = useSearch();
  const [, navigate] = useLocation();
  const initialRoute = parseSocialSearch(search);
  const [activeTab, setActiveTab] = useState<string>(initialRoute.tab);
  // True when we pushed a history entry for the open conversation (phones), so
  // closing it can step back instead of stacking another entry.
  const pushedConversation = useRef(false);
  useEffect(() => {
    const route = parseSocialSearch(search);
    if (route.legacy) {
      navigate(`/social?tab=messages&user=${route.userId}`, { replace: true });
      return;
    }
    setActiveTab(route.tab);
    if (route.tab === "messages") setSelectedFriendId(route.userId);
    if (!route.userId) pushedConversation.current = false;
  }, [search]);
  const selectTab = (tab: SocialTab) => {
    if (tab === activeTab) return;
    navigate(`/social?tab=${tab}`, { replace: true });
  };
  const openConversation = (recipient: MessageUser) => {
    setSelectedMessageUser(recipient);
    setSelectedFriendId(recipient.id);
    setNewChatOpen(false);
    setActiveTab("messages");
    const phone = !window.matchMedia("(min-width: 768px)").matches;
    if (phone) pushedConversation.current = true;
    navigate(`/social?tab=messages&user=${recipient.id}`, { replace: !phone });
  };
  const closeConversation = () => {
    if (pushedConversation.current) {
      pushedConversation.current = false;
      window.history.back();
    } else {
      navigate("/social?tab=messages", { replace: true });
    }
  };
  const [messageDraft] = useState(createMessageDraft);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchUser[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedFriendProfile, setSelectedFriendProfile] = useState<any>(null);
  const [viewingProfile, setViewingProfile] = useState(false);
  
  // Collection enhancement state
  const [collectionSearchQuery, setCollectionSearchQuery] = useState("");
  const [selectedCollectionSet, setSelectedCollectionSet] = useState("all");
  const [collectionViewMode, setCollectionViewMode] = useState<"grid" | "list">("grid");
  const [showCardDetail, setShowCardDetail] = useState(false);
  const [cardSequence, setCardSequence] = useState<number[]>([]);
  const [selectedCard, setSelectedCard] = useState<any>(null);
  
  // Block state
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [isBlocking, setIsBlocking] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);

  // Report state
  const [showReportModal, setShowReportModal] = useState(false);
  const [isReporting, setIsReporting] = useState(false);
  const [reportReason, setReportReason] = useState("");

  // Badge detail modal state
  const [selectedBadge, setSelectedBadge] = useState<{ badge: any; earnedAt?: string; isLocked?: boolean } | null>(null);

  // Per-badge unlock stats (% of users who earned each badge)
  const { data: badgeUnlockStats } = useQuery<Record<number, { earnedCount: number; percent: number }>>({
    queryKey: ["/api/badges/unlock-stats"],
    staleTime: 5 * 60 * 1000,
    enabled: activeTab === "badges",
  });
  
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { currentUser } = useAppStore();

  const formatMessageDate = (dateStr: string) => {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return '';
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today.getTime() - 86400000);
    const messageDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (messageDay.getTime() === today.getTime()) {
      return `Today ${time}`;
    } else if (messageDay.getTime() === yesterday.getTime()) {
      return `Yesterday ${time}`;
    } else {
      return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
    }
  };

  // Legacy in-page events: route through the URL like every other entry point.
  useEffect(() => {
    const handleSwitchToMessages = (event: CustomEvent) => {
      const id = Number(event.detail?.friendId);
      navigate(Number.isFinite(id) && id > 0 ? `/social?tab=messages&user=${id}` : "/social?tab=messages", { replace: true });
    };
    const handleSwitchToMessagesTab = () => navigate("/social?tab=messages", { replace: true });
    window.addEventListener('switchToMessages', handleSwitchToMessages as EventListener);
    window.addEventListener('switchToMessagesTab', handleSwitchToMessagesTab as EventListener);
    return () => {
      window.removeEventListener('switchToMessages', handleSwitchToMessages as EventListener);
      window.removeEventListener('switchToMessagesTab', handleSwitchToMessagesTab as EventListener);
    };
  }, []);

  // Phones: the open conversation covers the page, so lock the page behind it
  // and let Android back return to the list.
  const mobileChatOpen = activeTab === "messages" && !!selectedFriendId;
  useEffect(() => {
    if (!mobileChatOpen || window.matchMedia("(min-width: 768px)").matches) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [mobileChatOpen]);
  useHardwareBackHandler(() => {
    if (!mobileChatOpen || window.matchMedia("(min-width: 768px)").matches) return false;
    if (document.querySelector('[role="dialog"][data-state="open"]')) return false;
    closeConversation();
    return true;
  });

  // Helper function to get auth headers
  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    if (!user) return {};
    const token = await user.getIdToken();
    return {
      Authorization: `Bearer ${token}`,
    };
  };

  // Unified follow model: followers / following / friends (friends = mutual)
  interface RelationshipUser {
    id: number;
    username: string;
    displayName: string | null;
    photoURL: string | null;
    collectorAvatarKey: string | null;
    isFollowing: boolean;
    followsYou: boolean;
    isFriend: boolean;
  }
  const { data: relationships, isLoading: friendsLoading, isError: friendsError, refetch: refetchRelationships } = useQuery<{
    followers: RelationshipUser[];
    following: RelationshipUser[];
    friends: RelationshipUser[];
  }>({
    queryKey: ["social/relationships"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/social/relationships", { headers });
      if (!response.ok) throw new Error("Failed to fetch relationships");
      return response.json();
    },
    enabled: !!user,
  });
  const followers = relationships?.followers ?? [];
  const following = relationships?.following ?? [];
  const friendUsers = relationships?.friends ?? [];
  const [peopleTab, setPeopleTab] = useState<"friends" | "followers" | "following">("friends");

  const { data: messageUsers = [], isLoading: messageUsersLoading, isFetching: messageUsersFetching, isError: messageUsersError, refetch: refetchMessageUsers } = useQuery<MessageUser[]>({
    queryKey: ["social/message-users", debouncedMessageUserSearch],
    queryFn: async ({ signal }) => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/message-users?q=${encodeURIComponent(debouncedMessageUserSearch)}`, {
        headers, signal, credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to look up collectors");
      return response.json();
    },
    enabled: !!user && activeTab === "messages" && newChatOpen,
  });
  const messageLookupPending = messageUserSearch.trim() !== debouncedMessageUserSearch ||
    messageUsersLoading || messageUsersFetching;

  // Fetch message threads, preserving server order.
  const { data: messageThreads = [], refetch: refetchThreads, isLoading: threadsLoading, isError: threadsError } = useQuery<MessageThread[]>({
    queryKey: ["social/message-threads"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/social/message-threads", { headers, credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch message threads");
      return response.json();
    },
    enabled: !!user && activeTab === "messages",
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: activeTab === "messages" ? 10_000 : false,
  });
  const filteredThreads = filterMessageThreads(messageThreads, conversationSearch, conversationFilter,
    new Set(friendUsers.map(friend => friend.id)));
  const conversationControls = <ConversationControls search={conversationSearch} onSearch={setConversationSearch}
    filter={conversationFilter} onFilter={setConversationFilter} />;
  const threadListLoading = threadsLoading || (conversationFilter === "friends" && friendsLoading);
  const threadListError = threadsError || (conversationFilter === "friends" && friendsError);
  const threadQueryState = <MessageQueryState loading={threadListLoading} error={threadListError}
    label="conversations" onRetry={() => {
      void refetchThreads();
      if (conversationFilter === "friends") void refetchRelationships();
    }} />;

  // Fetch user badges
  const { data: userBadges = [] } = useQuery({
    queryKey: ["social/user-badges"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/social/user-badges", { headers });
      if (!response.ok) throw new Error("Failed to fetch user badges");
      return response.json();
    },
    // Always loaded: the Powers panel shows the earned count on every section.
    enabled: !!user,
  });

  // Fetch friend profile data
  const { data: friendProfile, isLoading: friendProfileLoading } = useQuery({
    queryKey: ["social/friend-profile", selectedFriendProfile?.id],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/friends/${selectedFriendProfile.id}/profile`, { headers });
      if (!response.ok) throw new Error("Failed to fetch friend profile");
      return response.json();
    },
    enabled: !!user && !!selectedFriendProfile,
  });

  // Fetch friend collection
  const { data: friendCollection = [], isLoading: friendCollectionLoading } = useQuery({
    queryKey: ["social/friend-collection", selectedFriendProfile?.id],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/friends/${selectedFriendProfile.id}/collection`, { headers });
      if (!response.ok) throw new Error("Failed to fetch friend collection");
      return response.json();
    },
    enabled: !!user && !!selectedFriendProfile,
  });

  // Fetch friend badges
  const { data: friendBadges = [], isLoading: friendBadgesLoading } = useQuery({
    queryKey: ["social/friend-badges", selectedFriendProfile?.id],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/friends/${selectedFriendProfile.id}/badges`, { headers });
      if (!response.ok) throw new Error("Failed to fetch friend badges");
      return response.json();
    },
    enabled: !!user && !!selectedFriendProfile,
  });

  // Fetch block status for selected friend profile
  const { data: blockStatus } = useQuery<{ iBlockedThem: boolean; theyBlockedMe: boolean }>({
    queryKey: ["social/block-status", selectedFriendProfile?.id],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/block-status/${selectedFriendProfile.id}`, { headers });
      if (!response.ok) throw new Error("Failed to fetch block status");
      const data = await response.json();
      setIsBlocked(data.iBlockedThem);
      return data;
    },
    enabled: !!user && !!selectedFriendProfile,
  });

  const handleBlockUser = async () => {
    if (!selectedFriendProfile) return;
    setIsBlocking(true);
    try {
      await apiRequest("POST", "/api/social/block", { blockedUserId: selectedFriendProfile.id });
      toast({
        title: "User blocked",
        description: `${selectedFriendProfile.displayName || selectedFriendProfile.username} has been blocked.`,
      });
      setShowBlockModal(false);
      setIsBlocked(true);
      queryClient.invalidateQueries({ queryKey: ["social/block-status", selectedFriendProfile.id] });
      queryClient.invalidateQueries({ queryKey: ["social/relationships"] });
      queryClient.invalidateQueries({ queryKey: ["social/friend-profile", selectedFriendProfile.id] });
      queryClient.invalidateQueries({ queryKey: ["social/friend-collection", selectedFriendProfile.id] });
      queryClient.invalidateQueries({ queryKey: ["social/friend-badges", selectedFriendProfile.id] });
      setSelectedFriendProfile(null);
      setViewingProfile(false);
      setActiveTab('friends');
    } catch (err: any) {
      toast({
        title: "Failed to block user",
        description: err.message || "Please try again later.",
        variant: "destructive",
      });
    } finally {
      setIsBlocking(false);
    }
  };

  const handleUnblockUser = async () => {
    if (!selectedFriendProfile) return;
    setIsBlocking(true);
    try {
      await apiRequest("DELETE", `/api/social/block/${selectedFriendProfile.id}`);
      setIsBlocked(false);
      queryClient.invalidateQueries({ queryKey: ["social/block-status", selectedFriendProfile.id] });
      queryClient.invalidateQueries({ queryKey: ["social/relationships"] });
      toast({
        title: "User unblocked",
        description: `${selectedFriendProfile.displayName || selectedFriendProfile.username} has been unblocked.`,
      });
    } catch (err: any) {
      toast({
        title: "Failed to unblock user",
        description: err.message || "Please try again later.",
        variant: "destructive",
      });
    } finally {
      setIsBlocking(false);
    }
  };

  const handleReportUser = async () => {
    if (!selectedFriendProfile || !reportReason) return;
    setIsReporting(true);
    try {
      await apiRequest("POST", "/api/report", {
        contentType: "user",
        contentId: selectedFriendProfile.id,
        reason: reportReason,
      });
      setShowReportModal(false);
      setReportReason("");
      toast({ title: "Thanks, we'll review this shortly." });
    } catch (err: any) {
      toast({ title: "Failed to submit report", description: err.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsReporting(false);
    }
  };

  // Fetch all badges to show locked ones
  const { data: allBadges = [] } = useQuery({
    queryKey: ["badges"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/badges", { headers });
      if (!response.ok) throw new Error("Failed to fetch badges");
      return response.json();
    },
    enabled: !!user && activeTab === "badges",
  });

  // Fetch messages for selected friend
  const { data: messages = [], refetch: refetchMessages, isLoading: messagesLoading, isError: messagesError } = useQuery<Message[]>({
    queryKey: ["social/messages", selectedFriendId],
    queryFn: async () => {
      if (!selectedFriendId) return [];
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/messages/${selectedFriendId}`, { headers, credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch messages");
      return response.json();
    },
    enabled: !!selectedFriendId && !!user && activeTab === "messages",
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: activeTab === "messages" ? 10_000 : false,
  });
  const selectedConversationUser = resolveMessageUser(selectedFriendId, messageThreads, selectedMessageUser,
    friendUsers, messages.map(message => message.sender));
  const messageQueryState = <MessageQueryState loading={messagesLoading} error={messagesError}
    label="messages" onRetry={() => { void refetchMessages(); }} />;

  const { data: unreadData, refetch: refetchUnread } = useQuery<{ count: number }>({
    queryKey: ["/api/social/unread-count"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/social/unread-count", { headers });
      if (!response.ok) throw new Error("Could not update unread count");
      return response.json();
    },
    // Shared with the header badge; polled quickly only while Messages is open.
    enabled: !!user,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: activeTab === "messages" ? 10_000 : false,
  });
  const refreshLock = useRef(false);
  const [refreshingMessages, setRefreshingMessages] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const pullGesture = useRef<{ x: number; y: number; target: HTMLElement | null; distance: number } | null>(null);
  const refreshInbox = async () => {
    if (refreshLock.current || !user || activeTab !== "messages") return;
    refreshLock.current = true;
    setRefreshingMessages(true);
    setPullDistance(0);
    try {
      const results = await Promise.allSettled([
        refetchThreads({ throwOnError: true, cancelRefetch: false }),
        ...(selectedFriendId ? [refetchMessages({ throwOnError: true, cancelRefetch: false })] : []),
        refetchUnread({ throwOnError: true, cancelRefetch: false }),
      ]);
      const failure = results.find(result => result.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    } catch (error) {
      toast({
        title: "Could not refresh messages",
        description: `${error instanceof Error ? error.message : "Please check your connection"}. Tap Refresh to retry.`,
        variant: "destructive",
      });
    } finally {
      refreshLock.current = false;
      setRefreshingMessages(false);
    }
  };
  const cancelPull = () => {
    pullGesture.current = null;
    setPullDistance(0);
  };
  const startPull = (event: TouchEvent<HTMLDivElement>) => {
    cancelPull();
    if (event.touches.length !== 1 || refreshLock.current) return;
    let target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest("input, textarea, button, a")) return;
    while (target && target !== event.currentTarget) {
      if (/auto|scroll/.test(getComputedStyle(target).overflowY)) break;
      target = target.parentElement;
    }
    const scrollTarget = target === event.currentTarget ? null : target;
    if ((scrollTarget?.scrollTop ?? window.scrollY) > 1) return;
    pullGesture.current = {
      x: event.touches[0].clientX, y: event.touches[0].clientY,
      target: scrollTarget, distance: 0,
    };
  };
  const movePull = (event: TouchEvent<HTMLDivElement>) => {
    const gesture = pullGesture.current;
    if (!gesture) return;
    if (event.touches.length !== 1 || (gesture.target?.scrollTop ?? window.scrollY) > 1) {
      cancelPull();
      return;
    }
    const dy = event.touches[0].clientY - gesture.y;
    const dx = Math.abs(event.touches[0].clientX - gesture.x);
    if (dy < -6 || dx > Math.max(20, dy)) {
      cancelPull();
      return;
    }
    gesture.distance = Math.max(0, dy);
    setPullDistance(Math.min(gesture.distance * 0.4, 60));
  };
  const finishPull = () => {
    const distance = pullGesture.current?.distance ?? 0;
    cancelPull();
    if (distance >= 80) void refreshInbox();
  };
  useEffect(() => { cancelPull(); }, [activeTab, selectedFriendId]);

  // Preserve the reader's position on refresh/poll. Initial opening, own sends,
  // and updates while already near the bottom follow the newest message.
  const desktopMessagesRef = useRef<HTMLDivElement>(null);
  const mobileMessagesRef = useRef<HTMLDivElement>(null);
  const scrollSession = useRef("");
  const stickToBottom = useRef(true);
  const sentConversation = useRef<number | null>(null);
  const trackMessageScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    if (!element.getClientRects().length) return;
    stickToBottom.current = element.scrollHeight - element.clientHeight - element.scrollTop <= 80;
  };
  useLayoutEffect(() => {
    if (activeTab !== "messages") {
      scrollSession.current = "";
      return;
    }
    const session = `${activeTab}:${selectedFriendId}`;
    if (scrollSession.current !== session || sentConversation.current === selectedFriendId) {
      stickToBottom.current = true;
      scrollSession.current = session;
      sentConversation.current = null;
    }
    let frame = 0;
    const scroll = () => {
      if (!stickToBottom.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!stickToBottom.current) return;
        for (const ref of [desktopMessagesRef, mobileMessagesRef]) {
          if (ref.current?.getClientRects().length) ref.current.scrollTop = ref.current.scrollHeight;
        }
      });
    };
    const observer = new ResizeObserver(scroll);
    for (const ref of [desktopMessagesRef, mobileMessagesRef]) {
      if (ref.current) {
        observer.observe(ref.current);
        for (const child of Array.from(ref.current.children)) observer.observe(child);
        ref.current.addEventListener("load", scroll, true);
      }
    }
    scroll();
    const elements = [desktopMessagesRef.current, mobileMessagesRef.current];
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      elements.forEach(el => el?.removeEventListener("load", scroll, true));
    };
  }, [messages, selectedFriendId, activeTab, messagesLoading, messagesError]);

  // Follow / unfollow (unified model — no requests, no approval)
  const followMutation = useMutation({
    mutationFn: async ({ userId }: { userId: number }) => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/follow/${userId}`, {
        method: "POST",
        headers,
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || "Failed to follow");
      }
      return response.json();
    },
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["social/relationships"] });
      // Update search results in place so the button flips immediately
      setSearchResults(prev => prev.map((u: any) =>
        u.id === userId ? { ...u, isFollowing: true, isFriend: u.followsYou } : u));
    },
    onError: (error: Error) => {
      toast({ title: "Couldn't follow", description: error.message, variant: "destructive" });
    },
  });

  const unfollowMutation = useMutation({
    mutationFn: async ({ userId }: { userId: number }) => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/follow/${userId}`, {
        method: "DELETE",
        headers,
      });
      if (!response.ok) throw new Error("Failed to unfollow");
      return response.json();
    },
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["social/relationships"] });
      setSearchResults(prev => prev.map((u: any) =>
        u.id === userId ? { ...u, isFollowing: false, isFriend: false } : u));
    },
    onError: () => {
      toast({ title: "Couldn't unfollow", description: "Please try again.", variant: "destructive" });
    },
  });

  // Send message
  const sendMessage = useMutation({
    mutationFn: async ({ recipientId, content }: { recipientId: number; content: string }) => {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/social/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify({ recipientId, content }),
      });
      if (!response.ok) throw new Error("Failed to send message");
      return response.json();
    },
    onSuccess: (_data, variables) => {
      sentConversation.current = variables.recipientId;
      queryClient.invalidateQueries({ queryKey: ["social/messages", variables.recipientId] });
      queryClient.invalidateQueries({ queryKey: ["social/message-threads"] });
      queryClient.invalidateQueries({ queryKey: ["/api/social/unread-count"] });
      messageDraft.clearIfSent(variables.content);
      toast({
        title: "Success",
        description: "Message sent successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to send message",
        variant: "destructive",
      });
    },
  });

  // Check for new badges
  const checkBadges = useMutation({
    mutationFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/social/check-badges", {
        method: "POST",
        headers,
      });
      if (!response.ok) throw new Error("Failed to check badges");
      return response.json();
    },
    onSuccess: (data) => {
      if (data.newBadges.length > 0) {
        toast({
          title: "New Badges Earned!",
          description: `You earned ${data.newBadges.length} new badge(s)!`,
        });
      }
      queryClient.invalidateQueries({ queryKey: ["social/user-badges"] });
    },
  });

  // Search for users
  const searchUsers = async (query: string) => {
    if (query.trim().length < 2) {
      setSearchResults([]);
      return;
    }

    setIsSearching(true);
    try {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/search-users?q=${encodeURIComponent(query)}`, { headers });
      if (!response.ok) throw new Error("Failed to search users");
      const users = await response.json();
      setSearchResults(users);
    } catch (error) {
      console.error("Search error:", error);
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  // Handle search input
  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);
    searchUsers(value);
  };

  const handleSendMessage = () => {
    const newMessage = messageDraft.getSnapshot();
    if (selectedFriendId && newMessage.trim() && !sendMessage.isPending) {
      sendMessage.mutate({ recipientId: selectedFriendId, content: newMessage.trim() });
    }
  };

  const getBadgeColor = (category: string) => {
    switch (category) {
      case "Collection":
        return "bg-blue-500 text-white";
      case "Social":
        return "bg-green-500 text-white";
      case "Achievement":
        return "bg-purple-500 text-white";
      case "Event":
        return "bg-yellow-500 text-black";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const getRarityStyle = (rarity: string) => {
    if (rarity === "special") return ring(rarity);
    switch (rarity) {
      case "bronze":
        return "bg-gradient-to-br from-amber-600 to-amber-800 border-amber-500";
      case "silver":
        return "bg-gradient-to-br from-gray-400 to-gray-600 border-gray-400";
      case "gold":
        return "bg-gradient-to-br from-yellow-400 to-yellow-600 border-yellow-400";
      case "platinum":
        return "bg-gradient-to-br from-purple-400 to-purple-600 border-purple-400";
      default:
        return "bg-gradient-to-br from-gray-400 to-gray-600 border-gray-400";
    }
  };

  const getRarityGlow = (rarity: string) => {
    if (rarity === "special") return glow(rarity);
    switch (rarity) {
      case "bronze":
        return "shadow-lg shadow-amber-500/50";
      case "silver":
        return "shadow-lg shadow-gray-400/50";
      case "gold":
        return "shadow-lg shadow-yellow-400/50";
      case "platinum":
        return "shadow-lg shadow-purple-400/50";
      default:
        return "shadow-lg shadow-gray-400/50";
    }
  };

  const getRarityEmoji = (rarity: string) => {
    switch (rarity) {
      case "bronze":
        return "🥉";
      case "silver":
        return "🥈";
      case "gold":
        return "🥇";
      case "platinum":
        return "💎";
      default:
        return "🏅";
    }
  };

  const unreadMessages = unreadData?.count ?? 0;
  const isPhone = () => typeof window !== "undefined" && !window.matchMedia("(min-width: 768px)").matches;
  const displayName = (u?: { displayName?: string | null; username?: string } | null) => u?.displayName || u?.username || "Collector";
  const initial = (u?: { displayName?: string | null; username?: string } | null) => (u?.displayName || u?.username || "C").charAt(0).toUpperCase();

  const attachImage = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file || !selectedFriendId) return;
      try {
        const formData = new FormData();
        formData.append("image", file);
        formData.append("recipientId", selectedFriendId.toString());
        const response = await fetch("/api/social/messages/image", {
          method: "POST",
          headers: { ...(await getAuthHeaders()) },
          body: formData,
        });
        if (!response.ok) throw new Error("Failed");
        sentConversation.current = selectedFriendId;
        refetchMessages();
        toast({ title: "Image sent!", description: "Your image has been shared." });
      } catch {
        toast({ title: "Upload failed", description: "Could not send image.", variant: "destructive" });
      }
    };
    input.click();
  };

  const emptyNote = (icon: React.ReactNode, title: string, sub?: string, action?: React.ReactNode) => (
    <div className="flex flex-col items-center justify-center text-center px-6 py-10 h-full">
      <div className="text-white/25 mb-3">{icon}</div>
      <p className="font-semibold text-white/85">{title}</p>
      {sub && <p className="text-sm text-white/55 mt-1 max-w-xs">{sub}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );

  const threadList = (
    <>
      {conversationControls}
      {threadListError && messageThreads.length > 0 && threadQueryState}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        {threadListLoading || (threadListError && messageThreads.length === 0) ? threadQueryState : filteredThreads.length === 0 ? (
          emptyNote(<MessageCircle className="w-14 h-14" />,
            messageThreads.length ? "No matching conversations" : "No conversations yet",
            messageThreads.length ? "Try another search or filter." : "Choose a collector to start chatting.",
            <button type="button" className="cc-act cc-act--primary" onClick={openNewChat} data-testid="button-view-friends"><Users /> New chat</button>)
        ) : (
          <div role="list" aria-label="Conversations">
            {filteredThreads.map((thread) => {
              const u = thread.user;
              const unread = thread.unreadCount || 0;
              const mine = thread.lastMessage.senderId === currentUser?.id;
              return (
                <button
                  key={u.id}
                  type="button"
                  role="listitem"
                  onClick={() => openConversation(u)}
                  aria-current={selectedFriendId === u.id ? "true" : undefined}
                  aria-label={`${displayName(u)}${unread ? `, ${unread} unread` : ""}`}
                  className={`cc-convo${unread ? " cc-convo--unread" : ""}`}
                  data-testid={`conversation-${u.id}`}
                >
                  <Avatar className="w-11 h-11 shrink-0">
                    <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(u.collectorAvatarKey) ?? u.photoURL ?? undefined} />
                    <AvatarFallback className="bg-[#26262f] text-white font-semibold">{initial(u)}</AvatarFallback>
                  </Avatar>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-start justify-between gap-2">
                      <span className="cc-convo__name">{displayName(u)}</span>
                      <span className="cc-convo__time">{formatMessageDate(thread.lastMessage.createdAt)}</span>
                    </span>
                    <span className="flex items-start justify-between gap-2 mt-0.5">
                      <span className="cc-convo__preview">{mine ? "You: " : ""}{thread.lastMessage.content}</span>
                      {unread > 0 && <span className="cc-unread-pill" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );

  const chatHeader = (withBack: boolean) => {
    const u = selectedConversationUser;
    return (
      <div className="cc-chat__head">
        {withBack && (
          <button type="button" onClick={closeConversation} className="cc-act cc-act--icon -ml-1" aria-label="Back to conversations" data-testid="button-back-to-chats">
            <ChevronLeft />
          </button>
        )}
        {(() => {
          const who = (
            <>
              <Avatar className="w-10 h-10 shrink-0">
                <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(u?.collectorAvatarKey) ?? u?.photoURL ?? undefined} />
                <AvatarFallback className="bg-[#26262f] text-white font-medium">{initial(u)}</AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <h3 className="cc-chat__name">{u ? displayName(u) : "Conversation"}</h3>
                {u?.username && <p className="cc-chat__user">@{u.username}</p>}
              </div>
            </>
          );
          // Tapping the person (avatar or name) opens their public profile.
          return u?.username ? (
            <Link href={`/collectors/${u.username}`} className="cc-chat__who" aria-label={`View ${displayName(u)}'s profile`} data-testid="link-chat-name">
              {who}
            </Link>
          ) : <div className="cc-chat__who">{who}</div>;
        })()}
        {u?.username && (
          <Link href={`/collectors/${u.username}`} className="cc-act cc-chat__profile" data-testid="link-chat-profile">
            <User /> Profile
          </Link>
        )}
      </div>
    );
  };

  const messageBody = (ref: React.RefObject<HTMLDivElement>) => (
    <>
      {messagesError && messages.length > 0 && messageQueryState}
      <div ref={ref} onScroll={trackMessageScroll} className="cc-chat__scroll" aria-live="polite">
        {messagesLoading || (messagesError && messages.length === 0) ? messageQueryState : messages.length === 0 ? (
          emptyNote(<MessageCircle className="w-12 h-12" />, "No messages yet", "Say hello!")
        ) : (
          <div className="space-y-2.5">
            {messages.map((message: Message) => {
              const mine = message.senderId === currentUser?.id;
              return (
                <div key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                  <div className={`cc-bubble ${mine ? "cc-bubble--out" : "cc-bubble--in"}`}>
                    {message.imageUrl && (
                      <img
                        src={message.imageUrl}
                        alt="Shared"
                        className="rounded-lg max-w-full max-h-80 h-auto object-contain mb-2"
                        onError={(e) => { e.currentTarget.outerHTML = '<p class="text-xs italic opacity-70 mb-1">Image no longer available</p>'; }}
                      />
                    )}
                    {!(message.imageUrl && /^\[Image:.*\]$/.test(message.content.trim())) && (
                      <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.content}</p>
                    )}
                    <p className="cc-bubble__time">{formatMessageDate(message.createdAt)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="cc-chat__composer">
        <div className="flex items-end gap-2">
          <button type="button" onClick={attachImage} className="cc-act cc-act--icon w-10 h-10 shrink-0" aria-label="Attach an image" data-testid="button-attach-image">
            <ImageIcon />
          </button>
          <MessageComposer draft={messageDraft} pending={sendMessage.isPending} onSend={handleSendMessage} />
        </div>
      </div>
    </>
  );

  const NAV: { value: SocialTab; label: string; unit: string; count: number; accent: CcAccent; icon: React.ReactNode; dot?: boolean }[] = [
    { value: "friends", label: "Friends", unit: friendUsers.length === 1 ? "mutual follow" : "mutual follows", count: friendUsers.length, accent: "cyan", icon: <Users className="w-[45%] h-[45%]" strokeWidth={2.25} /> },
    { value: "messages", label: "Messages", unit: "unread", count: unreadMessages, accent: "red", icon: <MessageCircle className="w-[45%] h-[45%]" strokeWidth={2.25} />, dot: unreadMessages > 0 },
    { value: "badges", label: "Powers", unit: "earned", count: userBadges.length, accent: "gold", icon: <Award className="w-[45%] h-[45%]" strokeWidth={2.25} /> },
  ];

  const peopleList = peopleTab === "friends" ? friendUsers : peopleTab === "followers" ? followers : following;
  const earnedIds = new Set(userBadges.map((ub: UserBadge) => ub.badge.id));
  const lockedBadges = (allBadges as any[]).filter((badge) => !earnedIds.has(badge.id));

  const followButton = (person: { id: number; isFriend?: boolean; isFollowing?: boolean; followsYou?: boolean }) =>
    person.isFriend ? (
      <button type="button" className="cc-act cc-act--friend" onClick={() => unfollowMutation.mutate({ userId: person.id })}
        disabled={unfollowMutation.isPending} aria-label="Friends. Unfollow" data-testid={`button-friends-${person.id}`}>
        <Check /> Friends
      </button>
    ) : person.isFollowing ? (
      <button type="button" className="cc-act" onClick={() => unfollowMutation.mutate({ userId: person.id })}
        disabled={unfollowMutation.isPending} aria-label="Following. Unfollow" data-testid={`button-following-${person.id}`}>
        Following
      </button>
    ) : (
      <button type="button" className="cc-act cc-act--primary" onClick={() => followMutation.mutate({ userId: person.id })}
        disabled={followMutation.isPending} data-testid={`button-follow-${person.id}`}>
        <UserPlus /> {person.followsYou ? "Follow Back" : "Follow"}
      </button>
    );

  const personRow = (person: any, accent: CcAccent, extra?: React.ReactNode) => (
    <div key={person.id} className="cc-panel cc-panel--quiet cc-panel--sm cc-person" style={accentStyle(accent)} data-testid={`person-${person.id}`}>
      <Link href={`/collectors/${person.username}`} className="cc-person__id">
        <Avatar className="w-11 h-11 shrink-0 cc-avatar-ring">
          <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(person.collectorAvatarKey) ?? person.photoURL ?? undefined} />
          <AvatarFallback className="bg-[#26262f] text-white font-semibold">{initial(person)}</AvatarFallback>
        </Avatar>
        <span className="min-w-0">
          <span className="cc-person__name block">{displayName(person)}</span>
          <span className="cc-person__meta block">
            @{person.username}
            {person.isFriend ? " · Friends" : person.followsYou && !person.isFollowing ? " · Follows you" : ""}
          </span>
        </span>
      </Link>
      <div className="cc-person__actions">
        {extra}
        {followButton(person)}
      </div>
    </div>
  );

  return (
    <div className="cc-root cc-social" style={{ minHeight: "calc(100dvh - 4rem - var(--safe-area-top))" }}>
      <div className="container mx-auto px-3 sm:px-6 py-4 sm:py-6 max-w-6xl space-y-4 sm:space-y-5">
        {/* Compact heading */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="cc-title cc-social__title">SOCIAL HUB</h1>
            <p className="cc-social__sub">Connect. Collect. Build your community.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Unobtrusive Whatnot referral link */}
            <a
              href="https://www.whatnot.com/invite/joshdlange045"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 shrink-0 px-3 py-1.5 rounded-full border border-gray-200 bg-white text-sm text-gray-600 hover:bg-gray-50 hover:text-gray-900 transition-colors"
              title="Join us on Whatnot — new users get $25 to spend after their first purchase"
            >
              <img src={whatnotLogo} alt="Whatnot" className="w-4 h-4 rounded-sm object-contain" />
              <span className="hidden sm:inline">Find us on Whatnot</span>
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700">$25 bonus</span>
            </a>
            <CollectorPerks />
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={(v) => selectTab(v as SocialTab)} className="w-full">
          {/* Three destination panels */}
          <TabsPrimitive.List aria-label="Social Hub sections" className="cc-stabs" data-testid="social-nav">
            {NAV.map((item) => (
              <TabsPrimitive.Trigger
                key={item.value}
                value={item.value}
                className="cc-stab"
                style={accentStyle(item.accent)}
                data-testid={`social-tab-${item.value}`}
                aria-label={`${item.label}, ${item.count.toLocaleString()} ${item.unit}`}
              >
                <CcHex accent={item.accent}>{item.icon}</CcHex>
                <span className="min-w-0">
                  <span className="cc-num cc-stab__value block">
                    {item.count.toLocaleString()}
                    {item.dot && <span className="cc-stab__dot" aria-hidden="true" />}
                  </span>
                  <span className="cc-stab__label block">
                    {item.label}
                    <span className="cc-stab__unit">{item.unit}</span>
                  </span>
                </span>
              </TabsPrimitive.Trigger>
            ))}
          </TabsPrimitive.List>

          {/* ── Friends ─────────────────────────────────────────── */}
          <TabsContent value="friends" className="mt-4 sm:mt-5 space-y-4 focus-visible:outline-none">
            <CcHeading as="h2" sub={`${friendUsers.length} friends · ${followers.length} followers`}>People</CcHeading>

            <div className="cc-panel cc-panel--quiet cc-sbox" style={accentStyle("cyan")}>
              <label htmlFor="social-search" className="sr-only">Search collectors</label>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                <Input
                  id="social-search"
                  placeholder="Search collectors..."
                  value={searchQuery}
                  onChange={handleSearchChange}
                  className="pl-9 bg-white text-gray-900 border-gray-300"
                />
              </div>
              {isSearching && (
                <p role="status" className="mt-3 text-sm text-white/60 flex items-center gap-2">
                  <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-white/30 border-t-white" /> Searching collectors…
                </p>
              )}
              {searchResults.length > 0 && (
                <div className="mt-3 grid gap-2">
                  {searchResults.map((searchUser: any) => personRow(searchUser, "cyan"))}
                </div>
              )}
            </div>

            <div className="cc-seg" role="tablist" aria-label="People" style={accentStyle("cyan")}>
              {([
                ["friends", "Friends", friendUsers.length],
                ["followers", "Followers", followers.length],
                ["following", "Following", following.length],
              ] as const).map(([key, label, n]) => (
                <button key={key} type="button" role="tab" aria-selected={peopleTab === key} onClick={() => setPeopleTab(key)}
                  className="cc-seg__btn" data-testid={`tab-${key}`}>
                  {label} ({n})
                </button>
              ))}
            </div>

            {friendsLoading ? (
              <div className="cc-people" aria-busy="true">
                {[0, 1, 2, 3].map((i) => <div key={i} className="cc-panel cc-panel--quiet cc-panel--sm h-[66px] animate-pulse" />)}
              </div>
            ) : peopleList.length === 0 ? (
              <div className="cc-panel cc-panel--quiet" style={accentStyle("cyan")}>
                {emptyNote(<Users className="w-10 h-10" />,
                  peopleTab === "friends" ? "No friends yet" : peopleTab === "followers" ? "No followers yet" : "Not following anyone yet",
                  peopleTab === "friends" ? "Friends are collectors who follow each other — search above to find people." : "Search above to find collectors.")}
              </div>
            ) : (
              <div className="cc-people">
                {peopleList.map((person) => personRow(person, person.isFriend ? "cyan" : "violet",
                  person.isFriend ? (
                    <button type="button" className="cc-act cc-act--icon" aria-label={`Message ${displayName(person)}`}
                      onClick={() => openConversation(person)} data-testid={`button-message-${person.id}`}>
                      <MessageCircle />
                    </button>
                  ) : undefined))}
              </div>
            )}
          </TabsContent>

          {/* ── Messages ────────────────────────────────────────── */}
          <TabsContent
            value="messages" className="mt-4 sm:mt-5 focus-visible:outline-none"
            onTouchStart={startPull} onTouchMove={movePull} onTouchEnd={finishPull} onTouchCancel={cancelPull}
          >
            <div className="cc-panel cc-panel--quiet" style={accentStyle("red")}>
              <div className="cc-inbox__bar">
                <h2 className="cc-inbox__title">MESSAGES</h2>
                <div className="flex items-center gap-2 min-w-0">
                  <span role="status" className="text-xs text-white/55 hidden sm:inline">
                    {refreshingMessages ? "Refreshing…" : pullDistance > 0 ? "Pull down to refresh" : ""}
                  </span>
                  <button type="button" className="cc-act" onClick={() => void refreshInbox()} disabled={refreshingMessages} data-testid="button-refresh-messages" aria-label="Refresh messages">
                    <RefreshCw className={refreshingMessages ? "animate-spin" : ""} /> <span className="hidden sm:inline">Refresh</span>
                  </button>
                  <button type="button" className="cc-act cc-act--primary" onClick={openNewChat} data-testid="button-new-chat">
                    <Plus /> New
                  </button>
                </div>
              </div>
              {(refreshingMessages || pullDistance > 0) && (
                <p className="sm:hidden px-4 pt-2 text-xs text-white/55">{refreshingMessages ? "Refreshing messages…" : "Pull down to refresh messages"}</p>
              )}

              {/* Phone: conversation list; the open conversation is a full-height layer. */}
              <div className="md:hidden flex flex-col h-[62dvh] min-h-[360px]">
                {threadList}
              </div>

              {/* Tablet / desktop: list beside conversation. */}
              <div className="hidden md:flex h-[min(72vh,760px)] min-h-[480px]">
                <div className="w-[min(340px,40%)] shrink-0 flex flex-col border-r border-white/10 min-h-0">
                  {threadList}
                </div>
                <div className="flex-1 min-w-0 min-h-0 flex flex-col">
                  {!selectedFriendId ? (
                    emptyNote(<MessageCircle className="w-14 h-14" />, "Select a conversation", "Choose a conversation on the left, or start a new chat.")
                  ) : (
                    <>
                      {chatHeader(false)}
                      {messageBody(desktopMessagesRef)}
                    </>
                  )}
                </div>
              </div>
            </div>
            {/* Outside the clipped panel: clip-path would otherwise cut off this fixed layer. */}
            {selectedFriendId && (
              <section className="cc-chat-mobile md:hidden" style={{ bottom: 0 }} aria-label={`Conversation with ${displayName(selectedConversationUser)}`} data-testid="mobile-chat">
                {chatHeader(true)}
                {messageBody(mobileMessagesRef)}
              </section>
            )}
          </TabsContent>

          {/* ── Powers ──────────────────────────────────────────── */}
          <TabsContent value="badges" className="mt-4 sm:mt-5 space-y-5 focus-visible:outline-none">
            <CcHeading as="h2" sub={`${userBadges.length} earned`}>Super Powers</CcHeading>
            {userBadges.length === 0 ? (
              <div className="cc-panel cc-panel--quiet" style={accentStyle("gold")}>
                {emptyNote(<Award className="w-14 h-14" />, "No powers yet", "Collect cards, make friends and stay active to earn powers.")}
              </div>
            ) : (
              <div className="cc-powers" data-testid="powers-earned">
                {userBadges.map((ub: UserBadge) => (
                  <BadgeTile key={ub.id} badge={ub as any} showDate onClick={() => setSelectedBadge({ badge: ub.badge, earnedAt: ub.earnedAt, isLocked: false })} />
                ))}
              </div>
            )}

            {lockedBadges.length > 0 && (
              <div className="space-y-3">
                <CcHeading as="h3" sub={`${lockedBadges.length} to unlock`}>Locked Powers</CcHeading>
                <div className="cc-locked">
                  {lockedBadges.map((badge: any) => (
                    <button key={badge.id} type="button" className="cc-locked__tile" onClick={() => setSelectedBadge({ badge, isLocked: true })}
                      aria-label={`${badge.name}, locked`} data-testid={`locked-badge-card-${badge.id}`}>
                      <span className="cc-locked__art relative">
                        <BadgeIcon name={badge.name} iconUrl={badge.iconUrl} rarity={(badge.rarity || "bronze").toLowerCase()} size="md" />
                      </span>
                      <span className="cc-locked__name flex items-center gap-1"><Lock className="w-3 h-3 shrink-0" aria-hidden="true" />{badge.name}</span>
                      {badge.unlockHint && <span className="cc-locked__hint">{badge.name === "Picture Perfect" ? "30 approved submissions + trusted uploader pledge" : badge.unlockHint}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </TabsContent>

        <TabsContent value="profile" className="space-y-6">
          {selectedFriendProfile && blockStatus?.theyBlockedMe ? (
            <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 text-center">
              <ShieldOff className="w-16 h-16 mx-auto mb-4 text-gray-400" />
              <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2">This profile is not available</h3>
              <p className="text-gray-600 dark:text-gray-400 mb-4">You cannot view this user's profile.</p>
              <Button variant="outline" onClick={() => { setSelectedFriendProfile(null); setViewingProfile(false); setActiveTab('friends'); }}>
                Back to Friends
              </Button>
            </div>
          ) : selectedFriendProfile && (
            <div className="space-y-6">
              {/* Profile Header - Minimal Style */}
              <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6">
                <div className="flex flex-col sm:flex-row gap-6">
                  <div className="flex-shrink-0">
                    <Avatar className="w-20 h-20 ring-4 ring-gray-200 dark:ring-gray-700">
                      <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(selectedFriendProfile.collectorAvatarKey) ?? selectedFriendProfile.photoURL} alt={selectedFriendProfile.displayName} />
                      <AvatarFallback className="bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300 text-xl font-medium">
                        {selectedFriendProfile.displayName?.charAt(0) || selectedFriendProfile.username?.charAt(0)}
                      </AvatarFallback>
                    </Avatar>
                  </div>
                  <div className="flex-1">
                    <div className="flex items-start justify-between">
                      <div>
                        <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-1">
                          {selectedFriendProfile.displayName || selectedFriendProfile.username}
                        </h3>
                        <p className="text-gray-500 dark:text-gray-400 mb-2">@{selectedFriendProfile.username}</p>
                        {selectedFriendProfile.username && (
                          <button
                            onClick={() => navigate(`/collectors/${selectedFriendProfile.username}`)}
                            className="text-xs text-red-600 hover:underline mb-2 flex items-center gap-1"
                          >
                            <Trophy className="w-3 h-3" />
                            View Collector Profile
                          </button>
                        )}
                      </div>
                      {isBlocked ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleUnblockUser}
                          disabled={isBlocking}
                          className="text-green-600 border-green-300 hover:bg-green-50"
                          title="Unblock user"
                        >
                          <ShieldOff className="w-4 h-4 mr-1" />
                          Unblock
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setShowBlockModal(true)}
                          className="text-red-500 border-red-200 hover:bg-red-50"
                          title="Block user"
                        >
                          <ShieldAlert className="w-4 h-4 mr-1" />
                          Block
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => { setReportReason(""); setShowReportModal(true); }}
                        className="text-orange-500 border-orange-200 hover:bg-orange-50"
                        title="Report user"
                      >
                        <Flag className="w-4 h-4 mr-1" />
                        Report
                      </Button>
                    </div>
                    {selectedFriendProfile.bio && (
                      <p className="text-gray-600 dark:text-gray-300 text-sm mb-4">{selectedFriendProfile.bio}</p>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          {friendProfile?.stats?.totalCards || 0}
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">Cards</div>
                      </div>
                      <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          ${friendProfile?.stats?.totalValue?.toFixed(0) || '0'}
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">Value</div>
                      </div>
                      <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          {friendProfile?.stats?.wishlistItems || 0}
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">Wishlist</div>
                      </div>
                      <div className="text-center p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          {friendProfile?.stats?.badgesCount || 0}
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">Powers</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Friend's Super Powers - Minimal Style */}
              <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
                <div className="p-4 border-b border-gray-100 dark:border-gray-800">
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                    <Award className="w-4 h-4 text-amber-500" />
                    {selectedFriendProfile.displayName || selectedFriendProfile.username}'s Powers
                  </h3>
                </div>
                <div className="p-4">
                  {friendBadgesLoading ? (
                    <div className="text-center py-8">
                      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-amber-500 mx-auto"></div>
                      <p className="text-gray-500 dark:text-gray-400 mt-3 text-sm">Loading...</p>
                    </div>
                  ) : friendBadges.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                      {friendBadges.map((userBadge: UserBadge) => (
                        <div key={userBadge.id} className="bg-gray-50 dark:bg-gray-800 rounded-lg p-3 text-center hover:shadow-sm transition-shadow">
                          <div className={`w-12 h-12 mx-auto mb-2 rounded-full flex items-center justify-center border-2 ${getRarityStyle(userBadge.badge.rarity || 'common')}`}>
                            {userBadge.badge.iconUrl ? (
                              <BadgeImage
                                iconUrl={userBadge.badge.iconUrl}
                                alt={userBadge.badge.name}
                                className="w-8 h-8 object-contain"
                                displaySize={32}
                              />
                            ) : (
                              <span className="text-lg">{getRarityEmoji(userBadge.badge.rarity || 'common')}</span>
                            )}
                          </div>
                          <h3 className="font-medium text-xs text-gray-900 dark:text-white mb-1">{userBadge.badge.name}</h3>
                          <span className={`text-xs px-2 py-0.5 rounded-full ${getBadgeColor(userBadge.badge.category)}`}>
                            {userBadge.badge.category}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-8">
                      <Award className="w-10 h-10 mx-auto mb-3 text-gray-300 dark:text-gray-600" />
                      <p className="text-sm text-gray-500 dark:text-gray-400">No powers earned yet</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Friend's Collection - Minimal Style */}
              <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700">
                <div className="p-4 border-b border-gray-100 dark:border-gray-800">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                      <User className="w-4 h-4 text-gray-500" />
                      {selectedFriendProfile.displayName || selectedFriendProfile.username}'s Collection
                    </h3>
                    {friendCollection.length > 0 && (
                      <span className="text-sm text-gray-500 dark:text-gray-400">
                        {(() => {
                          const filteredCount = friendCollection.filter((item: any) => {
                            const matchesSearch = collectionSearchQuery === "" || 
                              item.card.name.toLowerCase().includes(collectionSearchQuery.toLowerCase()) ||
                              item.card.cardNumber.toLowerCase().includes(collectionSearchQuery.toLowerCase()) ||
                              item.card.cardSet?.name.toLowerCase().includes(collectionSearchQuery.toLowerCase());
                            
                            const matchesSet = selectedCollectionSet === "all" || item.card.cardSet?.name === selectedCollectionSet;
                            
                            return matchesSearch && matchesSet;
                          }).length;
                          return filteredCount !== friendCollection.length 
                            ? `${filteredCount} of ${friendCollection.length} cards`
                            : `${friendCollection.length} cards`;
                        })()}
                      </span>
                    )}
                  </div>
                </div>
                <div className="p-4">
                  {friendCollectionLoading ? (
                    <div className="text-center py-16">
                      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-500 mx-auto"></div>
                      <p className="text-gray-600 mt-4">Loading collection...</p>
                    </div>
                  ) : friendCollection.length > 0 ? (
                    <>
                      {/* Search and Filter Controls */}
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="relative">
                            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                            <Input
                              placeholder="Search cards..."
                              value={collectionSearchQuery}
                              onChange={(e) => setCollectionSearchQuery(e.target.value)}
                              className="pl-10 w-64 bg-white text-gray-900 placeholder:text-gray-500"
                            />
                          </div>
                          
                          <Select value={selectedCollectionSet} onValueChange={setSelectedCollectionSet}>
                            <SelectTrigger className="w-48 bg-white text-gray-900">
                              <SelectValue placeholder="Filter by set" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Sets</SelectItem>
                              {(() => {
                                const uniqueSets = Array.from(new Set(friendCollection.map((item: any) => item.card.cardSet?.name)))
                                  .filter(Boolean)
                                  .sort()
                                  .map(setName => ({ value: setName, label: setName }));
                                return uniqueSets.map(set => (
                                  <SelectItem key={set.value} value={set.value}>
                                    {set.label}
                                  </SelectItem>
                                ));
                              })()}
                            </SelectContent>
                          </Select>
                        </div>
                        
                        <div className="flex border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                          <Button
                            variant={collectionViewMode === "grid" ? "default" : "ghost"}
                            size="sm"
                            onClick={() => setCollectionViewMode("grid")}
                            className={`rounded-none px-3 ${collectionViewMode === "grid" ? "bg-gray-900 text-white dark:bg-white dark:text-gray-900" : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"}`}
                          >
                            <Grid className="w-4 h-4 mr-1" />
                            Grid
                          </Button>
                          <Button
                            variant={collectionViewMode === "list" ? "default" : "ghost"}
                            size="sm"
                            onClick={() => setCollectionViewMode("list")}
                            className={`rounded-none px-3 ${collectionViewMode === "list" ? "bg-gray-900 text-white dark:bg-white dark:text-gray-900" : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"}`}
                          >
                            <List className="w-4 h-4 mr-1" />
                            List
                          </Button>
                        </div>
                      </div>

                      {/* Collection Display */}
                      {(() => {
                        const filteredCollection = friendCollection.filter((item: any) => {
                          const matchesSearch = collectionSearchQuery === "" || 
                            item.card.name.toLowerCase().includes(collectionSearchQuery.toLowerCase()) ||
                            item.card.cardNumber.toLowerCase().includes(collectionSearchQuery.toLowerCase()) ||
                            item.card.cardSet?.name.toLowerCase().includes(collectionSearchQuery.toLowerCase());
                          
                          const matchesSet = selectedCollectionSet === "all" || item.card.cardSet?.name === selectedCollectionSet;
                          
                          return matchesSearch && matchesSet;
                        });

                        const handleCardClick = (item: any) => {
                          const cardWithSet = {
                            id: item.card.id,
                            setId: item.card.setId,
                            cardNumber: item.card.cardNumber,
                            name: item.card.name,
                            variation: item.card.variation,
                            rarity: item.card.rarity,
                            isInsert: item.card.isInsert,
                            description: item.card.description,
                            frontImageUrl: item.card.imageUrl,
                            backImageUrl: item.card.backImageUrl,
                            estimatedValue: item.card.estimatedValue,
                            cardSet: item.card.cardSet || {
                              id: 0,
                              name: 'Unknown Set',
                              slug: '',
                              year: null,
                              description: null,
                              totalCards: null,
                              imageUrl: null,
                            }
                          };
                          
                          setCardSequence(filteredCollection.map((row: any) => row.card.id));
                          setSelectedCard({ ...cardWithSet, set: cardWithSet.cardSet });
                          setShowCardDetail(true);
                        };

                        return filteredCollection.length === 0 ? (
                          <div className="text-center py-12">
                            <Search className="w-16 h-16 mx-auto mb-4 text-gray-400" />
                            <p className="text-xl font-bold text-gray-600 mb-2">No Cards Found</p>
                            <p className="text-gray-500">Try adjusting your search or filter criteria.</p>
                          </div>
                        ) : collectionViewMode === "grid" ? (
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                            {filteredCollection.map((item: any) => (
                              <div 
                                key={item.id} 
                                className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-3 hover:shadow-md transition-shadow cursor-pointer hover:border-gray-400 dark:hover:border-gray-500"
                                onClick={() => handleCardClick(item)}
                              >
                                <div className="aspect-[3/4] bg-gray-100 rounded-lg mb-2 overflow-hidden">
                                  {item.card.imageUrl ? (
                                    <CardThumbnail size="compact"
                                      src={item.card.imageUrl}
                                      alt={item.card.name}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-gray-200">
                                      <span className="text-gray-400 text-xs">No Image</span>
                                    </div>
                                  )}
                                </div>
                                <h3 className="font-semibold text-sm text-gray-800 mb-1 truncate">{item.card.name}</h3>
                                <p className="text-xs text-gray-600 mb-1">{item.card.cardSet?.name}</p>
                                <div className="flex justify-between items-center">
                                  <span className="text-xs text-gray-500">#{item.card.cardNumber}</span>
                                  <span className="text-xs font-semibold text-green-600">
                                    {item.condition || 'Unknown'}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {filteredCollection.map((item: any) => (
                              <div 
                                key={item.id} 
                                className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4 hover:shadow-md transition-shadow cursor-pointer hover:border-gray-400 dark:hover:border-gray-500"
                                onClick={() => handleCardClick(item)}
                              >
                                <div className="flex items-center space-x-4">
                                  <div className="w-12 h-16 bg-gray-200 rounded flex items-center justify-center flex-shrink-0">
                                    {item.card.imageUrl ? (
                                      <CardThumbnail size="compact" src={item.card.imageUrl} alt={item.card.name} className="w-full h-full object-cover rounded" />
                                    ) : (
                                      <span className="text-xs text-gray-500">No Image</span>
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between">
                                      <h4 className="font-semibold text-gray-900 truncate">{item.card.name}</h4>
                                      {item.card.estimatedValue && (
                                        <p className="text-green-600 font-semibold">${item.card.estimatedValue.toFixed(2)}</p>
                                      )}
                                    </div>
                                    <p className="text-sm text-gray-600">#{item.card.cardNumber}</p>
                                    <p className="text-sm text-gray-500 truncate">{item.card.cardSet?.name}</p>
                                    <div className="flex items-center space-x-3 mt-2">
                                      <Badge variant="secondary" className="text-xs">
                                        {item.card.rarity}
                                      </Badge>
                                      <span className="text-xs text-gray-500">{item.condition || 'Unknown'}</span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <div className="text-center py-8">
                      <User className="w-10 h-10 mx-auto mb-3 text-gray-300 dark:text-gray-600" />
                      <p className="text-sm text-gray-500 dark:text-gray-400">No cards in collection yet</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </TabsContent>
        </Tabs>
      </div>
      {/* Card Detail Modal */}
      <CardDetailModal previewImage={id => friendCollection.find((row: any) => row.card.id === id)?.card.imageUrl}
        sequence={cardSequence}
        card={selectedCard}
        isOpen={showCardDetail}
        onClose={() => {
          setShowCardDetail(false);
          setSelectedCard(null);
        }}
        isInCollection={false}
        isInWishlist={false}
      />

      {/* Badge Detail Modal */}
      <Dialog open={newChatOpen} onOpenChange={setNewChatOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New chat</DialogTitle>
            <DialogDescription>Choose a friend or look up a collector who accepts messages.</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input aria-label="Find a collector to message" placeholder="Search username or display name"
              value={messageUserSearch} onChange={event => setMessageUserSearch(event.target.value)}
              className="pl-9" data-testid="input-message-user-search" />
          </div>
          <p className="text-xs font-medium text-muted-foreground">
            {messageUserSearch.trim() ? "Collectors" : "Your friends"}
          </p>
          <div className="max-h-[50dvh] overflow-y-auto">
            {messageLookupPending || messageUsersError ? (
              <MessageQueryState loading={messageLookupPending} error={!messageLookupPending && messageUsersError}
                label="collectors" onRetry={() => { void refetchMessageUsers(); }} />
            ) : messageUsers.length === 0 ? (
              <div role="status" className="px-4 py-8 text-center">
                <Users className="h-8 w-8 mx-auto mb-3 text-muted-foreground" aria-hidden="true" />
                <p className="text-sm font-medium">{debouncedMessageUserSearch ? "No collectors found" : "No friends available to message"}</p>
                <p className="text-sm text-muted-foreground mt-1">
                  {debouncedMessageUserSearch ? "Try another username or display name." : "Search for a collector to start a conversation."}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                {messageUsers.map(recipient => <button key={recipient.id} type="button"
                  onClick={() => openConversation(recipient)} data-testid={`message-user-${recipient.id}`}
                  className="w-full flex items-center gap-3 rounded-lg p-3 text-left hover:bg-gray-50 dark:hover:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                  <Avatar className="h-10 w-10 shrink-0">
                    <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(recipient.collectorAvatarKey) ?? recipient.photoURL ?? undefined} />
                    <AvatarFallback className="bg-blue-500 text-white">{(recipient.displayName || recipient.username).charAt(0)}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold">{recipient.displayName || recipient.username}</span>
                    <span className="block break-all text-xs text-muted-foreground">@{recipient.username}</span>
                  </span>
                  {recipient.isFriend && <Badge variant="secondary">Friend</Badge>}
                </button>)}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selectedBadge} onOpenChange={(open) => !open && setSelectedBadge(null)}>
        <DialogContent className="max-w-md mx-auto max-h-[90dvh] overflow-y-auto" data-testid="badge-detail-modal">
          {selectedBadge && (
            <div className="text-center">
              <DialogDescription className="sr-only">Achievement details and unlock requirements</DialogDescription>
              {/* Badge Icon - Large */}
              <div className="flex justify-center mb-3">
                {selectedBadge.badge.name === "Picture Perfect" && !selectedBadge.isLocked ? (
                  <BadgeIcon name={selectedBadge.badge.name} iconUrl={selectedBadge.badge.iconUrl} rarity={selectedBadge.badge.rarity} size="lg" glow />
                ) : <div className={`w-24 h-24 rounded-full flex items-center justify-center border-4 ${
                  selectedBadge.isLocked 
                    ? 'border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-800' 
                    : getRarityStyle(selectedBadge.badge.rarity || 'common')
                } ${!selectedBadge.isLocked ? getRarityGlow(selectedBadge.badge.rarity || 'common') : ''}`}>
                  {selectedBadge.badge.iconUrl ? (
                    <BadgeImage
                      iconUrl={selectedBadge.badge.iconUrl}
                      alt={selectedBadge.badge.name}
                      className={`w-16 h-16 object-cover rounded-full ${selectedBadge.isLocked ? 'opacity-40 grayscale' : ''}`}
                      displaySize={64}
                      eager
                    />
                  ) : selectedBadge.isLocked ? (
                    <Lock className="w-10 h-10 text-gray-400" />
                  ) : (
                    <span className="text-4xl">{getRarityEmoji(selectedBadge.badge.rarity || 'common')}</span>
                  )}
                </div>}
              </div>

              {/* Badge Name */}
              <DialogHeader className="mb-4">
                <DialogTitle className="text-2xl font-bold text-white flex items-center justify-center gap-2">
                  {selectedBadge.isLocked && <Lock className="w-5 h-5 text-gray-400" />}
                  {selectedBadge.badge.name}
                </DialogTitle>
              </DialogHeader>

              {/* Category & Rarity Badges */}
              <div className="flex justify-center gap-2 mb-4">
                <span className={`text-sm px-3 py-1 rounded-full ${getBadgeColor(selectedBadge.badge.category || 'Achievement')}`}>
                  {selectedBadge.badge.category || 'Achievement'}
                </span>
                {selectedBadge.badge.rarity && (
                  <span className={`text-sm px-3 py-1 rounded-full ${getRarityStyle(selectedBadge.badge.rarity)} flex items-center gap-1`}>
                    {getRarityEmoji(selectedBadge.badge.rarity)} {selectedBadge.badge.rarity.charAt(0).toUpperCase() + selectedBadge.badge.rarity.slice(1)}
                  </span>
                )}
              </div>

              {/* Full Description */}
              <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-4 mb-4">
                <p className="text-gray-700 dark:text-gray-300 text-base leading-relaxed">
                  {selectedBadge.badge.description || 'No description available.'}
                </p>
              </div>

              {selectedBadge.badge.name === "Picture Perfect" && <>
                <p className="font-semibold">+{selectedBadge.badge.points} XP</p>
                {!selectedBadge.isLocked && selectedBadge.earnedAt && <p>Earned on {new Date(selectedBadge.earnedAt).toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'})}</p>}
                {user && <PicturePerfect account={user.uid} />}
              </>}

              {/* Rarity stat: % of collectors who have unlocked this badge */}
              {badgeUnlockStats?.[selectedBadge.badge.id] && (
                <div className="mb-4 text-sm text-gray-500 dark:text-gray-400" data-testid="badge-unlock-percent">
                  {badgeUnlockStats[selectedBadge.badge.id].percent <= 0
                    ? "No collector has unlocked this yet — be the first!"
                    : `Unlocked by ${badgeUnlockStats[selectedBadge.badge.id].percent}% of collectors`}
                </div>
              )}

              {/* Unlock Hint (for locked badges) or Earned Date (for earned badges) */}
              {selectedBadge.badge.name === "Picture Perfect" && !selectedBadge.isLocked ? null : selectedBadge.isLocked ? (
                <div className="bg-amber-50 dark:bg-amber-900/20 rounded-xl p-4 border border-amber-200 dark:border-amber-800">
                  <div className="flex items-center justify-center gap-2 text-amber-600 dark:text-amber-400 mb-2">
                    <Info className="w-4 h-4" />
                    <span className="font-medium text-sm">How to Unlock</span>
                  </div>
                  <p className="text-amber-700 dark:text-amber-300 text-sm">
                    {selectedBadge.badge.name === "Picture Perfect" ? "Get 30 distinct card photo submissions manually approved, then accept the trusted uploader pledge." : selectedBadge.badge.unlockHint || 'Keep exploring to discover how to unlock this power!'}
                  </p>
                </div>
              ) : (
                <div className="bg-green-50 dark:bg-green-900/20 rounded-xl p-4 border border-green-200 dark:border-green-800">
                  <div className="flex items-center justify-center gap-2 text-green-600 dark:text-green-400">
                    <Trophy className="w-5 h-5" />
                    <span className="font-medium">Earned on {selectedBadge.earnedAt ? new Date(selectedBadge.earnedAt).toLocaleDateString('en-US', { 
                      year: 'numeric', 
                      month: 'long', 
                      day: 'numeric' 
                    }) : 'Unknown'}</span>
                  </div>
                </div>
              )}

              {/* Close Button */}
              <Button 
                variant="outline" 
                className="mt-6 w-full"
                onClick={() => setSelectedBadge(null)}
                data-testid="close-badge-modal"
              >
                Close
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={showBlockModal} onOpenChange={setShowBlockModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Block {selectedFriendProfile?.displayName || selectedFriendProfile?.username}?</DialogTitle>
            <DialogDescription>
              Are you sure you want to block {selectedFriendProfile?.displayName || selectedFriendProfile?.username}? They won't be able to see your profile, send you messages, or add you as a friend.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setShowBlockModal(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleBlockUser}
              disabled={isBlocking}
            >
              {isBlocking ? "Blocking..." : "Block User"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showReportModal} onOpenChange={setShowReportModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Report {selectedFriendProfile?.displayName || selectedFriendProfile?.username}?</DialogTitle>
            <DialogDescription>
              Select a reason and we'll review this report promptly.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <Select value={reportReason} onValueChange={setReportReason}>
              <SelectTrigger className="bg-white">
                <SelectValue placeholder="Select a reason…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Spam">Spam</SelectItem>
                <SelectItem value="Offensive Content">Offensive Content</SelectItem>
                <SelectItem value="Harassment">Harassment</SelectItem>
                <SelectItem value="Other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter className="flex gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setShowReportModal(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleReportUser}
              disabled={isReporting || !reportReason}
              className="bg-orange-500 hover:bg-orange-600 text-white"
            >
              {isReporting ? "Submitting…" : "Submit Report"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}