import { avatarUrl } from "@/lib/collectorAvatars";
import { useState } from "react";
import { useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Users, Award, Star, Eye, EyeOff, MapPin, Globe, Calendar, TrendingUp, Search, Grid, List, BookOpen, Flag, MoreVertical, ShieldOff } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useLocation } from "wouter";
import { CardDetailModal } from "@/components/cards/card-detail-modal";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import type { CardWithSet } from "@/types/database";
import { normalizeExternalProfileUrl } from "@shared/externalProfileUrl";
import { CardThumbnail } from "@/components/cards/card-thumbnail";
import { cardSetLabel } from "@/lib/setDisplayName";

interface FriendProfileData {
  user: {
    id: number;
    username: string;
    displayName: string;
    photoURL?: string;
    collectorAvatarKey?: string | null;
    bio?: string;
    location?: string;
    website?: string;
    createdAt: string;
    profileVisibility: string;
    showCollection: boolean;
    showWishlist: boolean;
  };
  stats: {
    totalCards: number;
    totalValue: number;
    wishlistItems: number;
    friendsCount: number;
    badgesCount: number;
    completedSets: number;
    loginStreak: number;
  };
  canViewCollection: boolean;
  canViewWishlist: boolean;
}

interface CollectionItem {
  id: number;
  cardId: number;
  condition: string;
  acquiredDate: string;
  pricePaid?: number;
  cardName: string;
  cardNumber: string;
  setName: string;
  rarity: string;
  frontImageUrl?: string;
  estimatedValue?: number;
}

export default function FriendProfile() {
  const { friendId } = useParams<{ friendId: string }>();
  const [, setLocation] = useLocation();
  const [activeTab, setActiveTab] = useState("profile");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSet, setSelectedSet] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [cardSource, setCardSource] = useState<"collection" | "wishlist">("collection");
  const [selectedCard, setSelectedCard] = useState<CardWithSet | null>(null);
  const [showCardDetail, setShowCardDetail] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [isReporting, setIsReporting] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [isBlocking, setIsBlocking] = useState(false);
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Helper function to get auth headers
  const getAuthHeaders = async () => {
    if (!user) return {};
    const token = await user.getIdToken();
    return {
      Authorization: `Bearer ${token}`,
    };
  };

  // Fetch friend profile data
  const { data: friendProfile, isLoading: profileLoading } = useQuery({
    queryKey: ["social/friends", friendId, "profile"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/friends/${friendId}/profile`, { headers });
      if (!response.ok) throw new Error("Failed to fetch friend profile");
      return response.json();
    },
    enabled: !!user && !!friendId,
  });

  // Fetch friend collection
  const { data: friendCollection = [], isLoading: collectionLoading } = useQuery({
    queryKey: ["social/friends", friendId, "collection"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/friends/${friendId}/collection`, { headers });
      if (!response.ok) throw new Error("Failed to fetch friend collection");
      return response.json();
    },
    enabled: !!user && !!friendId && friendProfile?.canViewCollection,
  });

  // Fetch friend wishlist
  const { data: friendWishlist = [], isLoading: wishlistLoading } = useQuery({
    queryKey: ["social/friends", friendId, "wishlist"],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/friends/${friendId}/wishlist`, { headers });
      if (!response.ok) throw new Error("Failed to fetch friend wishlist");
      return response.json();
    },
    enabled: !!user && !!friendId && friendProfile?.canViewWishlist,
  });

  const { data: blockStatus } = useQuery<{ iBlockedThem: boolean; theyBlockedMe: boolean }>({
    queryKey: ["social/block-status", friendId],
    queryFn: async () => {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/social/block-status/${friendId}`, { headers });
      if (!response.ok) throw new Error("Failed to fetch block status");
      const data = await response.json();
      setIsBlocked(data.iBlockedThem);
      return data;
    },
    enabled: !!user && !!friendId,
  });

  const handleBlock = async () => {
    if (!friend) return;
    setIsBlocking(true);
    try {
      await apiRequest("POST", "/api/social/block", { blockedUserId: friend.id });
      toast({
        title: "User blocked",
        description: `${friend.displayName || friend.username} has been blocked.`,
      });
      setShowBlockModal(false);
      setLocation("/social");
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

  const handleUnblock = async () => {
    if (!friend) return;
    setIsBlocking(true);
    try {
      await apiRequest("DELETE", `/api/social/block/${friend.id}`);
      setIsBlocked(false);
      queryClient.invalidateQueries({ queryKey: ["social/block-status", friendId] });
      toast({
        title: "User unblocked",
        description: `${friend.displayName || friend.username} has been unblocked.`,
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

  if (profileLoading) {
    return (
      <div className="min-h-screen bg-gray-100 p-6">
        <div className="max-w-4xl mx-auto">
          <div className="animate-pulse">
            <div className="h-8 bg-gray-300 rounded mb-4"></div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="h-64 bg-gray-300 rounded"></div>
              <div className="col-span-2 h-64 bg-gray-300 rounded"></div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!friendProfile) {
    return (
      <div className="min-h-screen bg-gray-100 p-6">
        <div className="max-w-4xl mx-auto text-center">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">Friend Not Found</h1>
          <p className="text-gray-600 mb-6">Unable to load friend profile.</p>
          <Button onClick={() => setLocation("/social")}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Social Hub
          </Button>
        </div>
      </div>
    );
  }

  if (blockStatus?.theyBlockedMe) {
    return (
      <div className="min-h-screen bg-gray-100 p-6">
        <div className="max-w-4xl mx-auto text-center">
          <ShieldOff className="w-16 h-16 mx-auto mb-4 text-gray-400" />
          <h1 className="text-2xl font-bold text-gray-900 mb-4">This profile is not available</h1>
          <p className="text-gray-600 mb-6">You cannot view this user's profile.</p>
          <Button onClick={() => setLocation("/social")}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Social Hub
          </Button>
        </div>
      </div>
    );
  }

  const friend = friendProfile.user;
  const stats = friendProfile.stats;

  // Filter and search functionality
  const uniqueSets = Array.from(new Set(friendCollection.map((item: CollectionItem) => item.setName)))
    .sort()
    .map(setName => ({ value: setName, label: setName }));

  const filteredCollection = friendCollection.filter((item: CollectionItem) => {
    const matchesSearch = searchQuery === "" || 
      item.cardName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.cardNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.setName.toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesSet = selectedSet === "all" || item.setName === selectedSet;
    
    return matchesSearch && matchesSet;
  });

  const handleCardClick = (item: CollectionItem, source: "collection" | "wishlist" = "collection") => {
    setCardSource(source);
    // Convert CollectionItem to CardWithSet format for the modal
    const cardWithSet: CardWithSet = {
      id: item.cardId,
      setName: item.setName,
      setId: 0, // We don't have setId in CollectionItem
      cardNumber: item.cardNumber,
      name: item.cardName,
      variation: null,
      rarity: item.rarity,
      isInsert: false,
      description: null,
      frontImageUrl: item.frontImageUrl,
      backImageUrl: null,
      estimatedValue: item.estimatedValue,
      cardSet: {
        id: 0,
        name: item.setName,
        slug: '',
        year: null,
        description: null,
        totalCards: null,
        imageUrl: null,
      }
    };
    
    setSelectedCard(cardWithSet);
    setShowCardDetail(true);
  };

  const handleSubmitReport = async () => {
    if (!reportReason || !friend) return;
    setIsReporting(true);
    try {
      await apiRequest("POST", "/api/report", {
        contentType: "user",
        contentId: friend.id,
        reason: reportReason,
      });
      toast({
        title: "Report submitted",
        description: "We review all reports within 24 hours.",
      });
      setShowReportModal(false);
      setReportReason(null);
    } catch (err: any) {
      toast({
        title: "Failed to submit report",
        description: err.message || "Please try again later.",
        variant: "destructive",
      });
    } finally {
      setIsReporting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 p-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="mb-6 flex items-start justify-between">
          <div>
            <Button variant="ghost" onClick={() => setLocation("/social")} className="mb-4">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Social Hub
            </Button>
            <h1 className="text-3xl font-bold text-gray-900">Friend Profile</h1>
          </div>
          {friend?.username && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLocation(`/collectors/${friend.username}`)}
              className="mt-1 border-red-200 text-red-600 hover:bg-red-50"
            >
              <BookOpen className="w-4 h-4 mr-1.5" />
              View Collector Profile
            </Button>
          )}
        </div>

        {/* Profile Header */}
        <Card className="mb-6 border-2 border-blue-500 bg-gradient-to-br from-white to-blue-50">
          <CardContent className="p-6">
            <div className="flex items-center space-x-6">
              <Avatar className="w-24 h-24 border-4 border-blue-500">
                <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(friend.collectorAvatarKey) ?? friend.photoURL} />
                <AvatarFallback className="bg-blue-500 text-white text-2xl font-bold">
                  {friend.displayName?.charAt(0) || friend.username.charAt(0)}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="text-2xl font-bold text-gray-900">{friend.displayName || friend.username}</h2>
                    <p className="text-gray-600 mb-2">@{friend.username}</p>
                  </div>
                  <div className="flex items-center space-x-1">
                    {isBlocked ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleUnblock}
                        disabled={isBlocking}
                        className="text-orange-700 hover:text-orange-800"
                        title="Unblock user"
                      >
                        <ShieldOff className="w-4 h-4 mr-1" />
                        {isBlocking ? "..." : "Unblock"}
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowBlockModal(true)}
                        className="text-gray-700 hover:text-orange-600"
                        title="Block user"
                      >
                        <ShieldOff className="w-4 h-4" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowReportModal(true)}
                      className="text-gray-700 hover:text-red-600 flex items-center gap-1"
                      title="Report user"
                    >
                      <Flag className="w-4 h-4" />
                      <span className="text-xs">Report</span>
                    </Button>
                  </div>
                </div>
                {friend.bio && (
                  <p className="text-gray-700 mb-3">{friend.bio}</p>
                )}
                <div className="flex items-center space-x-4 text-sm text-gray-600">
                  {friend.location && (
                    <div className="flex items-center">
                      <MapPin className="w-4 h-4 mr-1" />
                      {friend.location}
                    </div>
                  )}
                  {normalizeExternalProfileUrl(friend.website) && (
                    <div className="flex items-center">
                      <Globe className="w-4 h-4 mr-1" />
                      <a href={normalizeExternalProfileUrl(friend.website) ?? undefined} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                        {friend.website}
                      </a>
                    </div>
                  )}
                  <div className="flex items-center">
                    <Calendar className="w-4 h-4 mr-1" />
                    Joined {new Date(friend.createdAt).toLocaleDateString()}
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <Card className="border-2 border-green-500 bg-gradient-to-br from-white to-green-50">
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-green-600">{stats.totalCards.toLocaleString()}</div>
              <div className="text-sm text-gray-600">Cards Collected</div>
            </CardContent>
          </Card>
          <Card className="border-2 border-purple-500 bg-gradient-to-br from-white to-purple-50">
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-purple-600">${stats.totalValue.toLocaleString()}</div>
              <div className="text-sm text-gray-600">Collection Value</div>
            </CardContent>
          </Card>
          <Card className="border-2 border-yellow-500 bg-gradient-to-br from-white to-yellow-50">
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-yellow-600">{stats.friendsCount}</div>
              <div className="text-sm text-gray-600">Friends</div>
            </CardContent>
          </Card>
          <Card className="border-2 border-red-500 bg-gradient-to-br from-white to-red-50">
            <CardContent className="p-4 text-center">
              <div className="text-2xl font-bold text-red-600">{stats.badgesCount}</div>
              <div className="text-sm text-gray-600">Super Powers</div>
            </CardContent>
          </Card>
        </div>

        {/* Main Content Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="collection" disabled={!friendProfile.canViewCollection}>
              Collection {!friendProfile.canViewCollection && <EyeOff className="w-4 h-4 ml-1" />}
            </TabsTrigger>
            <TabsTrigger value="wishlist" disabled={!friendProfile.canViewWishlist}>
              Wishlist {!friendProfile.canViewWishlist && <EyeOff className="w-4 h-4 ml-1" />}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="profile" className="space-y-6">
            <Card className="border-2 border-blue-500 bg-gradient-to-br from-white to-blue-50">
              <CardHeader className="bg-gradient-to-r from-blue-500 to-blue-600 text-white">
                <CardTitle className="flex items-center">
                  <TrendingUp className="w-5 h-5 mr-2" />
                  Collection Summary
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <h3 className="text-lg font-semibold mb-3">Collection Stats</h3>
                    <div className="space-y-2">
                      <div className="flex justify-between">
                        <span>Total Cards:</span>
                        <span className="font-bold">{stats.totalCards.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Collection Value:</span>
                        <span className="font-bold">${stats.totalValue.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Completed Sets:</span>
                        <span className="font-bold">{stats.completedSets}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Wishlist Items:</span>
                        <span className="font-bold">{stats.wishlistItems}</span>
                      </div>
                    </div>
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold mb-3">Activity</h3>
                    <div className="space-y-2">
                      <div className="flex justify-between">
                        <span>Login Streak:</span>
                        <span className="font-bold">{stats.loginStreak} days</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Friends:</span>
                        <span className="font-bold">{stats.friendsCount}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Super Powers:</span>
                        <span className="font-bold">{stats.badgesCount}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="collection" className="space-y-6">
            <Card className="border-2 border-green-500 bg-gradient-to-br from-white to-green-50">
              <CardHeader className="bg-gradient-to-r from-green-500 to-green-600 text-white">
                <CardTitle className="flex items-center">
                  <Star className="w-5 h-5 mr-2" />
                  {friend.displayName || friend.username}'s Collection ({filteredCollection.length} of {friendCollection.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                {!friendProfile.canViewCollection ? (
                  <div className="text-center py-12">
                    <EyeOff className="w-16 h-16 mx-auto mb-4 text-gray-400" />
                    <p className="text-xl font-bold text-gray-600 mb-2">Collection Private</p>
                    <p className="text-gray-500">This user's collection is not visible to you.</p>
                  </div>
                ) : collectionLoading ? (
                  <div className="text-center py-12">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-500 mx-auto"></div>
                    <p className="text-gray-600 mt-2">Loading collection...</p>
                  </div>
                ) : friendCollection.length === 0 ? (
                  <div className="text-center py-12">
                    <Star className="w-16 h-16 mx-auto mb-4 text-gray-400" />
                    <p className="text-xl font-bold text-gray-600 mb-2">No Cards Yet</p>
                    <p className="text-gray-500">This collection is empty.</p>
                  </div>
                ) : (
                  <>
                    {/* Search and Filter Controls */}
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                          <Input
                            placeholder="Search cards..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="pl-10 w-64 bg-white text-gray-900 placeholder:text-gray-500"
                          />
                        </div>
                        
                        <Select value={selectedSet} onValueChange={setSelectedSet}>
                          <SelectTrigger className="w-48">
                            <SelectValue placeholder="Filter by set" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Sets</SelectItem>
                            {uniqueSets.map(set => (
                              <SelectItem key={set.value} value={set.value}>
                                {set.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      
                      <div className="flex border border-gray-300 rounded-lg overflow-hidden">
                        <Button
                          variant={viewMode === "grid" ? "default" : "ghost"}
                          size="sm"
                          onClick={() => setViewMode("grid")}
                          className={`rounded-none px-3 ${viewMode === "grid" ? "text-white" : "text-green-600 hover:text-green-600"}`}
                        >
                          <Grid className="w-4 h-4 mr-1" />
                          Grid
                        </Button>
                        <Button
                          variant={viewMode === "list" ? "default" : "ghost"}
                          size="sm"
                          onClick={() => setViewMode("list")}
                          className={`rounded-none px-3 ${viewMode === "list" ? "text-white" : "text-green-600 hover:text-green-600"}`}
                        >
                          <List className="w-4 h-4 mr-1" />
                          List
                        </Button>
                      </div>
                    </div>

                    {/* Collection Display */}
                    {filteredCollection.length === 0 ? (
                      <div className="text-center py-12">
                        <Search className="w-16 h-16 mx-auto mb-4 text-gray-400" />
                        <p className="text-xl font-bold text-gray-600 mb-2">No Cards Found</p>
                        <p className="text-gray-500">Try adjusting your search or filter criteria.</p>
                      </div>
                    ) : viewMode === "grid" ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {filteredCollection.map((item: CollectionItem) => (
                          <div 
                            key={item.id} 
                            className="bg-white rounded-lg border-2 border-gray-200 p-4 hover:shadow-lg transition-shadow cursor-pointer hover:border-green-300" 
                            onClick={() => handleCardClick(item)}
                          >
                            <div className="flex items-center space-x-3">
                              <div className="w-16 h-20 bg-gray-200 rounded flex items-center justify-center flex-shrink-0">
                                {item.frontImageUrl ? (
                                  <CardThumbnail size="compact" src={item.frontImageUrl} alt={item.cardName} className="w-full h-full object-cover rounded" />
                                ) : (
                                  <span className="text-xs text-gray-500">No Image</span>
                                )}
                              </div>
                              <div className="flex-1 min-w-0">
                                <h4 className="font-semibold text-sm text-gray-900 truncate">{item.cardName}</h4>
                                <p className="text-xs text-gray-600">#{item.cardNumber}</p>
                                <p className="text-xs text-gray-500 truncate">{cardSetLabel(item.setName)}</p>
                                <div className="flex items-center justify-between mt-2">
                                  <Badge variant="secondary" className="text-xs">
                                    {item.rarity}
                                  </Badge>
                                  <span className="text-xs text-gray-500">{item.condition}</span>
                                </div>
                                {item.estimatedValue && (
                                  <p className="text-xs text-green-600 font-semibold mt-1">
                                    ${item.estimatedValue.toFixed(2)}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredCollection.map((item: CollectionItem) => (
                          <div 
                            key={item.id} 
                            className="bg-white rounded-lg border border-gray-200 p-4 hover:shadow-md transition-shadow cursor-pointer hover:border-green-300"
                            onClick={() => handleCardClick(item)}
                          >
                            <div className="flex items-center space-x-4">
                              <div className="w-12 h-16 bg-gray-200 rounded flex items-center justify-center flex-shrink-0">
                                {item.frontImageUrl ? (
                                  <CardThumbnail size="compact" src={item.frontImageUrl} alt={item.cardName} className="w-full h-full object-cover rounded" />
                                ) : (
                                  <span className="text-xs text-gray-500">No Image</span>
                                )}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between">
                                  <h4 className="font-semibold text-gray-900 truncate">{item.cardName}</h4>
                                  {item.estimatedValue && (
                                    <p className="text-green-600 font-semibold">${item.estimatedValue.toFixed(2)}</p>
                                  )}
                                </div>
                                <p className="text-sm text-gray-600">#{item.cardNumber}</p>
                                <p className="text-sm text-gray-500 truncate">{cardSetLabel(item.setName)}</p>
                                <div className="flex items-center space-x-3 mt-2">
                                  <Badge variant="secondary" className="text-xs">
                                    {item.rarity}
                                  </Badge>
                                  <span className="text-xs text-gray-500">{item.condition}</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="wishlist" className="space-y-6">
            <Card className="border-2 border-purple-500 bg-gradient-to-br from-white to-purple-50">
              <CardHeader className="bg-gradient-to-r from-purple-500 to-purple-600 text-white">
                <CardTitle className="flex items-center">
                  <Award className="w-5 h-5 mr-2" />
                  {friend.displayName || friend.username}'s Wishlist ({friendWishlist.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                {!friendProfile.canViewWishlist ? (
                  <div className="text-center py-12">
                    <EyeOff className="w-16 h-16 mx-auto mb-4 text-gray-400" />
                    <p className="text-xl font-bold text-gray-600 mb-2">Wishlist Private</p>
                    <p className="text-gray-500">This user's wishlist is not visible to you.</p>
                  </div>
                ) : wishlistLoading ? (
                  <div className="text-center py-12">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-500 mx-auto"></div>
                    <p className="text-gray-600 mt-2">Loading wishlist...</p>
                  </div>
                ) : friendWishlist.length === 0 ? (
                  <div className="text-center py-12">
                    <Award className="w-16 h-16 mx-auto mb-4 text-gray-400" />
                    <p className="text-xl font-bold text-gray-600 mb-2">No Wishlist Items</p>
                    <p className="text-gray-500">This wishlist is empty.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {friendWishlist.slice(0, 12).map((item: CollectionItem) => (
                      <div 
                        key={item.id} 
                        className="bg-white rounded-lg border-2 border-gray-200 p-4 hover:shadow-lg transition-shadow cursor-pointer hover:border-purple-300"
                        onClick={() => handleCardClick(item, "wishlist")}
                      >
                        <div className="flex items-center space-x-3">
                          <div className="w-12 h-16 bg-gray-200 rounded flex items-center justify-center">
                            {item.frontImageUrl ? (
                              <CardThumbnail size="compact" src={item.frontImageUrl} alt={item.cardName} className="w-full h-full object-cover rounded" />
                            ) : (
                              <span className="text-xs text-gray-500">No Image</span>
                            )}
                          </div>
                          <div className="flex-1">
                            <h4 className="font-semibold text-sm text-gray-900">{item.cardName}</h4>
                            <p className="text-xs text-gray-600">#{item.cardNumber}</p>
                            <p className="text-xs text-gray-500">{cardSetLabel(item.setName)}</p>
                            <Badge variant="secondary" className="text-xs mt-1">
                              {item.rarity}
                            </Badge>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* Card Detail Modal */}
      <CardDetailModal
        previewImage={id => (cardSource === 'collection' ? filteredCollection : friendWishlist).find((row: CollectionItem) => row.cardId === id)?.frontImageUrl}
        sequence={showCardDetail ? (cardSource === 'collection' ? filteredCollection : friendWishlist.slice(0,12)).map((item: CollectionItem) => item.cardId) : undefined}
        card={selectedCard}
        isOpen={showCardDetail}
        onClose={() => {
          setShowCardDetail(false);
          setSelectedCard(null);
        }}
        isInCollection={false}
        isInWishlist={false}
      />

      <Dialog open={showBlockModal} onOpenChange={setShowBlockModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Block {friend.displayName || friend.username}?</DialogTitle>
            <DialogDescription>
              Are you sure you want to block {friend.displayName || friend.username}? They won't be able to see your profile, send you messages, or add you as a friend.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setShowBlockModal(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleBlock}
              disabled={isBlocking}
            >
              {isBlocking ? "Blocking..." : "Block User"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showReportModal} onOpenChange={(open) => { setShowReportModal(open); if (!open) setReportReason(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Why are you reporting this user?</DialogTitle>
            <DialogDescription>
              Select a reason for your report. We review all reports within 24 hours.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {["Spam", "Inappropriate", "Fake account", "Other"].map((reason) => (
              <button
                key={reason}
                onClick={() => setReportReason(reason.toLowerCase())}
                className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                  reportReason === reason.toLowerCase()
                    ? "border-red-500 bg-red-50 text-red-700"
                    : "border-gray-200 hover:border-gray-300 hover:bg-gray-50 text-gray-700"
                }`}
              >
                {reason}
              </button>
            ))}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => { setShowReportModal(false); setReportReason(null); }}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleSubmitReport}
              disabled={!reportReason || isReporting}
            >
              {isReporting ? "Submitting..." : "Submit Report"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}