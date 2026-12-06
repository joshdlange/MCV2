import { Link, useLocation } from "wouter";
import { SIDE_KICK_CARD_LIMIT } from "@shared/schema";
import { AdminToggle } from "@/components/admin/admin-toggle";
import { useAppStore } from "@/lib/store";
import { NavigationItem } from "@/types";
import { UpgradeModal } from "@/components/subscription/upgrade-modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Bolt, Settings, Crown, LogOut } from "lucide-react";
import { useState, useEffect } from "react";
import vaultLogo from "@assets/noun-super-hero-380874-FFFFFF.png";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { signOutUser } from "@/lib/firebase";
import { 
  LayoutDashboard, 
  Grid3X3, 
  FolderOpen, 
  Heart, 
  PlusCircle, 
  Edit,
  Search,
  TrendingUp,
  Users,
  Store,
  User,
  Calendar,
  Activity,
  ScanLine,
  BookOpen,
} from "lucide-react";
import { FEATURE_FLAGS } from "@/lib/featureFlags";
import { avatarUrl } from "@/lib/collectorAvatars";
import { normalizeTrustedAvatarUrl } from "@shared/trustedAvatarUrl";
import { EpnDisclosure } from "@/components/EpnDisclosure";

// Nav items in intentional groups: home / collect / build / community.
// Rendered with subtle spacing + thin dividers between groups (no headers).
const getNavigationGroups = (userPlan: string): NavigationItem[][] => {
  const collect: NavigationItem[] = [
    { href: "/browse", label: "Browse Cards", icon: "Grid3X3" },
    { href: "/my-collection", label: "My Collection", icon: "FolderOpen" },
    { href: "/wishlist", label: "Wishlist", icon: "Heart" },
    { href: "/scan", label: "Scan to Add", icon: "ScanLine" },
  ];

  if (FEATURE_FLAGS.MARKETPLACE_ENABLED) {
    collect.push(
      { href: "/marketplace", label: "Marketplace", icon: "Store",
        badge: userPlan === 'SIDE_KICK' ? "👑" : undefined },
      { href: "/activity", label: "Activity", icon: "Activity",
        badge: userPlan === 'SIDE_KICK' ? "👑" : undefined },
    );
  }

  return [
    [{ href: "/", label: "Dashboard", icon: "LayoutDashboard" }],
    collect,
    [
      { href: "/pc-binders", label: "PC Binders", icon: "BookOpen", isNew: true },
      { href: "/trends", label: "Market Trends", icon: "TrendingUp" },
      { href: "/upcoming-sets", label: "Upcoming Sets", icon: "Calendar" },
    ],
    [
      { href: "/feed", label: "Feed", icon: "Activity", isNew: true },
      { href: "/social", label: "Social Hub", icon: "Users" },
    ],
  ];
};


const iconMap = {
  LayoutDashboard,
  Grid3X3,
  FolderOpen,
  ScanLine,
  Heart,
  PlusCircle,
  Edit,
  Search,
  TrendingUp,
  Users,
  Store,
  Calendar,
  Activity,
  BookOpen,
};

export function Sidebar() {
  const [location] = useLocation();
  const { isAdminMode, currentUser } = useAppStore();
  const { user } = useAuth();
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);

  const { data: collectionStats } = useQuery({
    queryKey: ["/api/stats"],
    staleTime: 30000,
    placeholderData: { totalCards: 0 },
  });

  // Collector avatar (Collector Profile Customization) — cached profile query
  const { data: myProfile } = useQuery<any>({
    queryKey: ["/api/user/profile"],
    enabled: !!user,
    staleTime: 30000,
  });

  const { data: unreadMessages } = useQuery<{ count: number }>({
    queryKey: ["/api/social/unread-count"],
    refetchInterval: 120000,
    staleTime: 60000,
    refetchOnWindowFocus: false,
    enabled: !!user,
  });

  // Only a server-confirmed collection-limit response should automatically
  // prompt an upgrade; persisted device plans can be stale after checkout.

  const IconComponent = ({ iconName }: { iconName: string }) => {
    const Icon = iconMap[iconName as keyof typeof iconMap];
    return Icon ? <Icon className="w-5 h-5 mr-3" /> : null;
  };

  return (
    <div className="h-screen w-80 md:w-80 bg-background shadow-lg border-r border-border flex flex-col overflow-hidden">
      {/* Logo & Branding */}
      <div className="flex items-center px-4 py-2.5 md:px-6 md:py-3 bg-marvel-red flex-shrink-0">
        <div className="flex items-center space-x-2 md:space-x-3">
          <div className="w-8 h-8 flex items-center justify-center">
            <img 
              src={vaultLogo} 
              alt="Marvelous Card Vault" 
              className="w-8 h-8 object-contain"
            />
          </div>
          <div>
            <h1 className="text-white font-bebas text-lg md:text-xl tracking-wide leading-tight">MARVELOUS</h1>
            <p className="text-white text-[10px] md:text-xs font-roboto font-semibold leading-tight">Card Vault</p>
          </div>
        </div>
      </div>

      {/* User Profile */}
      {user && (
        <div className="border-b border-border px-3 py-2 md:px-4 md:py-2.5 flex-shrink-0">
          <div className="flex items-center space-x-2 md:space-x-3">
            <Link
              href={currentUser?.username ? `/collectors/${currentUser.username}` : "/profile"}
              className="flex items-center space-x-2 md:space-x-3 flex-1 min-w-0 cursor-pointer group py-1"
              title="Collector Profile"
            >
              <div className="w-7 h-7 md:w-8 md:h-8 rounded-full overflow-hidden bg-marvel-red flex items-center justify-center flex-shrink-0 group-hover:ring-2 group-hover:ring-blue-500 transition-all">
                {(avatarUrl(myProfile?.collectorAvatarKey) || normalizeTrustedAvatarUrl(user.photoURL)) ? (
                  <img 
                    src={avatarUrl(myProfile?.collectorAvatarKey) || normalizeTrustedAvatarUrl(user.photoURL) || undefined}
                    alt="User avatar" 
                    className="w-full h-full object-cover"
                    onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; (e.target as HTMLImageElement).nextElementSibling?.classList.remove('hidden'); }}
                  />
                ) : null}
                <span className={`text-white font-bold text-xs md:text-sm ${(avatarUrl(myProfile?.collectorAvatarKey) || normalizeTrustedAvatarUrl(user.photoURL)) ? 'hidden' : ''}`}>
                  {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs md:text-sm font-medium text-foreground truncate group-hover:text-blue-600">
                  {user.displayName || 'User'}
                </p>
                <p className="flex items-center gap-1.5 min-w-0 text-[10px] md:text-xs text-marvel-red group-hover:text-red-700 font-medium">
                  <span className="truncate">Collector Profile</span>
                  <span className="text-[9px] font-bold tracking-wide px-1.5 py-px rounded-full bg-gradient-to-r from-yellow-400 to-amber-500 text-yellow-950 shadow-sm flex-shrink-0">
                    NEW
                  </span>
                </p>
              </div>
            </Link>
            <button 
              onClick={() => signOutUser()}
              className="text-red-500 hover:text-red-600 flex-shrink-0"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Admin Toggle */}
      <AdminToggle />

      {/* Navigation */}
      <nav className="flex-1 px-3 md:px-4 py-2.5 md:py-3 space-y-1 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {getNavigationGroups(currentUser?.plan || 'SIDE_KICK').map((group, gi) => (
          <div key={gi} className={gi > 0 ? "pt-2 mt-2 border-t border-border/60 space-y-1" : "space-y-1"}>
            {group.map((item) => (
          <Link key={item.href} href={item.href}>
            <div 
              className={`mcv-nav-item flex items-center px-3 md:px-4 py-2 md:py-2.5 rounded-lg transition-colors group cursor-pointer text-sm ${
                location === item.href 
                  ? 'mcv-nav-item--active bg-marvel-red text-white' 
                  : 'text-foreground hover:bg-marvel-red hover:text-white'
              }`}
            >
              <IconComponent iconName={item.icon} />
              <span className="font-medium">{item.label}</span>
              {item.isNew && (
                <span className="ml-2 text-[9px] font-bold tracking-wide px-1.5 py-px rounded-full bg-gradient-to-r from-yellow-400 to-amber-500 text-yellow-950 shadow-sm flex-shrink-0">
                  NEW
                </span>
              )}
              {item.href === '/social' && (unreadMessages?.count || 0) > 0 && (
                <span className="ml-auto w-2.5 h-2.5 rounded-full bg-red-500 flex-shrink-0" />
              )}
              {item.badge && (
                <span className={`ml-auto text-xs px-2 py-0.5 rounded-full ${
                  location === item.href
                    ? 'mcv-keep-light bg-white text-marvel-red'
                    : 'bg-marvel-red text-white group-hover:bg-white group-hover:text-marvel-red'
                }`}>
                  {item.badge}
                </span>
              )}
            </div>
          </Link>
            ))}
          </div>
        ))}

        {/* Upgrade Section for SIDE KICK users */}
        {currentUser && currentUser.plan === 'SIDE_KICK' && (
          <div className="pt-2.5 border-t border-gray-200 mt-2.5">
            <Button 
              onClick={(e) => { e.stopPropagation(); setShowUpgradeModal(true); }}
              className="w-full bg-gradient-to-r from-yellow-500 to-orange-500 hover:from-yellow-600 hover:to-orange-600 text-yellow-900 font-bold py-2 px-3 md:px-4 rounded-lg shadow-lg transform hover:scale-105 transition-all duration-200 text-sm"
            >
              <Crown className="w-4 h-4 mr-2" />
              Upgrade to SUPER HERO
            </Button>
            <div className="mt-1 flex items-center justify-center gap-1.5">
              <span className="text-[10px] md:text-xs text-gray-500">Collection Limit</span>
              <span className={`text-[11px] md:text-xs font-medium ${(collectionStats as any)?.totalCards >= SIDE_KICK_CARD_LIMIT ? 'text-red-600 font-bold' : 'text-gray-600'}`}>
                {collectionStats?.totalCards || 0} / {SIDE_KICK_CARD_LIMIT}
                {(collectionStats as any)?.totalCards >= SIDE_KICK_CARD_LIMIT && ' (Full!)'}
              </span>
            </div>
          </div>
        )}

        {/* Plan Badge for SUPER HERO users */}
        {currentUser && currentUser.plan === 'SUPER_HERO' && (
          <div className="pt-2.5 border-t border-gray-200 mt-2.5">
            <div className="flex flex-col items-center gap-1">
              <Badge className="bg-gradient-to-r from-yellow-500 to-orange-500 text-yellow-900 px-2 md:px-3 py-0.5 text-xs">
                <Crown className="w-3 h-3 mr-1" />
                SUPER HERO
              </Badge>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] md:text-xs text-gray-500">Collection</span>
                <span className="text-[11px] md:text-xs font-medium text-gray-600">
                  {collectionStats?.totalCards || 0} cards
                </span>
              </div>
              {currentUser.isAdmin && (
                <button
                  onClick={(e) => { e.stopPropagation(); setShowUpgradeModal(true); }}
                  className="text-[10px] text-gray-400 hover:text-red-500 underline transition-colors"
                >
                  Preview Upgrade Modal
                </button>
              )}
            </div>
          </div>
        )}

        <EpnDisclosure sponsored={false} className="pt-2.5 border-t border-gray-200 mt-2.5 text-center" />
      </nav>

      {/* Upgrade Modal */}
      <UpgradeModal 
        isOpen={showUpgradeModal} 
        onClose={() => setShowUpgradeModal(false)} 
        currentPlan={currentUser?.plan || 'SIDE_KICK'}
        trigger="sidebar"
      />
    </div>
  );
}
