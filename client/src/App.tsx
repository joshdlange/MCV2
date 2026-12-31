import { PicturePerfect } from "@/components/badges/PicturePerfect";
import { giftEnd } from '@shared/holiday';
import { Suspense, lazy, useEffect, useLayoutEffect, useRef } from "react";
import { MarketUpgradeHost } from "@/components/subscription/market-upgrade-host";
import { preloadAppleIAP, isAppleIAP, APPLE_IAP_ENABLED } from "@/services/appleIAP";
import { initializeRevenueCat, isRevenueCatAvailable, REVENUECAT_ENABLED } from "@/services/revenueCat";
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Switch, Route } from "wouter";
import { queryClient, apiRequest } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { ReportImageHost } from "@/components/scan/report-image-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/layout/sidebar";
import { MobileHeader } from "@/components/layout/mobile-header";
import { useAppStore } from "@/lib/store";
import { AlertTriangle, LogOut, MessageCircle, RefreshCw, Search } from "lucide-react";
import { useLocation } from "wouter";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { NotificationBell } from "@/components/NotificationBell";
import { useBackButton, useHardwareBackHandler } from "@/hooks/useBackButton";
import heroLogoWhite from "@assets/noun-super-hero-380874-FFFFFF.png";
import { Login } from "@/components/auth/Login";
import { EmailChoicePrompt } from "@/components/profile/EmailChoicePrompt";
import { Onboarding, HeardAboutPrompt } from "@/components/auth/Onboarding";
import { ProfileCustomization } from "@/components/profile/ProfileCustomization";
import { VaultCoversAnnouncement } from "@/components/profile/VaultCoversAnnouncement";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { CONNECTION_UNAVAILABLE_COPY } from "@/lib/backendUserSync";
import { warmNativeDashboard } from "@/lib/nativeDashboardStartup";

function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary key={location}>{children}</ErrorBoundary>;
}

const loadDashboard = () => import("@/pages/dashboard");
const Dashboard = lazy(loadDashboard);
const BrowseCards = lazy(() => import("@/pages/browse-cards"));
const MyCollection = lazy(() => import("@/pages/my-collection"));
const CollectionValue = lazy(() => import("@/pages/collection-value"));
const PcBinders = lazy(() => import("@/pages/pc-binders"));
const PcBinderDetail = lazy(() => import("@/pages/pc-binder-detail"));
const Wishlist = lazy(() => import("@/pages/wishlist"));
const Marketplace = lazy(() => import("@/pages/marketplace"));
const Roadmap = lazy(()=>import('@/pages/roadmap'));
const AdminHoliday = lazy(()=>import('@/pages/admin/holiday'));
const Profile = lazy(() => import("@/pages/profile"));
const Social = lazy(() => import("@/pages/Social"));
const FriendProfile = lazy(() => import("@/pages/FriendProfile"));
const AdminCardManagement = lazy(() => import("@/pages/admin/card-management"));
const AdminUsers = lazy(() => import("@/pages/admin/users"));
const AdminPayouts = lazy(() => import("@/pages/admin/payouts"));
const AdminMainSets = lazy(() => import("@/pages/admin/main-sets"));
const AdminUnassignedSets = lazy(() => import("@/pages/admin/unassigned-sets"));
const AdminDashboard = lazy(() => import("@/pages/admin/dashboard"));
const AdminAutomation = lazy(() => import("@/pages/admin/automation"));
const AdminUpcomingSets = lazy(() => import("@/pages/admin/upcoming-sets"));
const AdminSetIntelligence = lazy(() => import("@/pages/admin/set-intelligence"));
const AdminImageApprovals = lazy(() => import("@/pages/admin/image-approvals"));
const AdminMigrationConsole = lazy(() => import("@/pages/admin/migration-console"));
const AdminBaseSetPopulation = lazy(() => import("@/pages/admin/base-set-population"));
const AdminAnalytics = lazy(() => import("@/pages/admin/analytics"));
const AdminNotifications = lazy(() => import("@/pages/admin/notifications"));
const AdminPushNotifications = lazy(() => import("@/pages/admin/push-notifications"));
const AdminLegacyTools = lazy(() => import("@/pages/admin/legacy-tools"));
const AdminDataQuality = lazy(() => import("@/pages/admin/data-quality"));
const AdminScanAccuracyReview = lazy(() => import("@/pages/admin/scan-accuracy-review"));
// DEV-ONLY Phase B tool: compiled out of production builds.
const AdminPhaseBCorners = import.meta.env.DEV ? lazy(() => import("@/pages/admin/phase-b-corners")) : null;
const AdminPhaseC0Photos = import.meta.env.DEV ? lazy(() => import("@/pages/admin/phase-c0-photos")) : null;
const AdminFeed = lazy(() => import("@/pages/admin/feed"));
const CardSearch = lazy(() => import("@/pages/card-search"));
const MarketTrends = lazy(() => import("@/pages/market-trends"));
const UpcomingSets = lazy(() => import("@/pages/upcoming-sets"));
const SubscriptionSuccess = lazy(() => import("@/pages/subscription-success"));
const SubscriptionCancelled = lazy(() => import("@/pages/subscription-cancelled"));
const Subscribe = lazy(() => import("@/pages/subscribe"));
const Activity = lazy(() => import("@/pages/Activity"));
const Feed = lazy(() => import("@/pages/Feed"));
const SharedBinder = lazy(() => import("@/pages/shared-binder"));
const SharedPcBinder = lazy(() => import("@/pages/shared-pc-binder"));
const SharedWishlist = lazy(() => import("@/pages/shared-wishlist"));
const ScanToAdd = lazy(() => import("@/pages/scan"));
const CollectorProfile = lazy(() => import("@/pages/CollectorProfile"));
const CollectorBinder = lazy(() => import("@/pages/collector-binder"));
const NotFound = lazy(() => import("@/pages/not-found"));

const PageSpinner = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="animate-spin w-8 h-8 border-4 border-red-600 border-t-transparent rounded-full" />
  </div>
);

// Dark Command Center chrome everywhere except Admin Tools, which keep their
// original light presentation (see collector-theme.css).
export function isAdminPath(location: string) {
  return location === "/admin" || location.startsWith("/admin/");
}
function useCommandHeader() {
  const [location] = useLocation();
  return !isAdminPath(location);
}

function DesktopHeader() {
  const [, setLocation] = useLocation();
  const dark = useCommandHeader();
  const { user } = useAuth();
  const { data: unreadMessages } = useQuery<{ count: number }>({
    queryKey: ["/api/social/unread-count"],
    refetchInterval: 30000,
    enabled: !!user,
  });
  
  return (
    <div className={dark
      ? "bg-[#0b0b0f] border-b border-[rgba(239,43,43,0.35)] px-6 py-2 flex items-center justify-between"
      : "bg-white shadow-sm border-b border-gray-200 px-6 py-2 flex items-center justify-between"}>
      <div className="flex items-center space-x-4">
        <div className="w-8 h-8 bg-marvel-red rounded-lg flex items-center justify-center">
          <img 
            src={heroLogoWhite} 
            alt="Marvelous Card Vault" 
            className="w-5 h-5 object-contain"
          />
        </div>
        <h1 className={`${dark ? "text-white" : "text-gray-900"} font-bebas text-xl tracking-wide font-bold`}>
          MARVELOUS CARD VAULT
        </h1>
      </div>
      <div className="flex items-center space-x-4">
        <NotificationBell tone={dark ? "dark" : "light"} />
        <button 
          className={`relative p-2 ${dark ? "text-white/75 hover:text-white" : "text-gray-600 hover:text-gray-900"}`}
          onClick={() => setLocation('/social?tab=messages')}
          title="Messages"
        >
          <MessageCircle className="w-5 h-5" />
          {(unreadMessages?.count || 0) > 0 && (
            <span className="absolute top-1 right-1 w-2.5 h-2.5 rounded-full bg-red-500" />
          )}
        </button>
        <button 
          className={`p-2 ${dark ? "text-white/75 hover:text-white" : "text-gray-600 hover:text-gray-900"}`}
          onClick={() => setLocation('/card-search')}
        >
          <Search className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
}

function MobileMenu() {
  const { isMobileMenuOpen, setMobileMenuOpen } = useAppStore();

  // Android hardware back closes the drawer instead of navigating.
  useHardwareBackHandler(() => {
    if (isMobileMenuOpen) {
      setMobileMenuOpen(false);
      return true;
    }
    return false;
  });

  return (
    <div
      className={`fixed inset-0 z-50 lg:hidden transition-opacity duration-200 ${isMobileMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
      aria-hidden={!isMobileMenuOpen}
    >
      <div
        className="fixed inset-0 bg-black bg-opacity-50"
        onClick={() => setMobileMenuOpen(false)}
      />
      <div className={`fixed inset-y-0 left-0 w-80 bg-white shadow-lg transition-transform duration-200 ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div onClick={() => setMobileMenuOpen(false)}>
          <Sidebar />
        </div>
      </div>
    </div>
  );
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const collector = !isAdminPath(location);
  // The class lives on <html> so portalled dialogs, menus and toasts follow it.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("mcv-collector", collector);
  }, [collector]);
  useEffect(() => () => document.documentElement.classList.remove("mcv-collector"), []);
  return (
    <div className={`min-h-screen ${collector ? "mcv-shell" : "bg-gray-50"}`}>
      <div className="hidden lg:block fixed inset-y-0 left-0 z-40">
        <Sidebar />
      </div>
      
      <div className="lg:hidden fixed top-0 left-0 right-0 z-50">
        <MobileHeader />
      </div>
      
      <div className="hidden lg:block lg:ml-80">
        <DesktopHeader />
      </div>
      
      <MobileMenu />
      
      <div className="lg:ml-80 pt-[calc(4rem_+_var(--safe-area-top))] lg:pt-0">
        {children}
      </div>
    </div>
  );
}

// SPA navigation keeps the previous scroll position by default. Scroll to the
// top on every forward navigation, but leave browser back/forward (popstate)
// alone so "back" still returns you to where you were.
function ScrollToTop() {
  const [location] = useLocation();
  const isPopRef = useRef(false);
  useEffect(() => {
    const onPop = () => { isPopRef.current = true; };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (isPopRef.current) {
      isPopRef.current = false;
      return;
    }
    window.scrollTo(0, 0);
  }, [location]);
  return null;
}

export function AppRoutes() {
  return (
    <RouteErrorBoundary>
      <ScrollToTop />
      <Suspense fallback={<PageSpinner />}>
        <Switch>
          <Route path="/" component={Dashboard} />
          <Route path="/browse" component={BrowseCards} />
          <Route path="/browse/:mainSetSlug" component={BrowseCards} />
          <Route path="/browse/:mainSetSlug/:setSlug" component={BrowseCards} />
          <Route path="/card-search" component={CardSearch} />
          <Route path="/my-collection" component={MyCollection} />
          <Route path="/collection/value" component={CollectionValue} />
          <Route path="/pc-binders" component={PcBinders} />
          <Route path="/pc-binders/:id" component={PcBinderDetail} />
          <Route path="/wishlist" component={Wishlist} />
          <Route path="/marketplace" component={Marketplace} />
          <Route path="/activity" component={Activity} />
          <Route path="/feed" component={Feed} />
          <Route path="/trends" component={MarketTrends} />
          <Route path="/upcoming-sets" component={UpcomingSets} />
          <Route path="/roadmap" component={Roadmap} />
          <Route path="/admin/holiday" component={AdminHoliday} />
          <Route path="/profile" component={Profile} />
          <Route path="/social" component={Social} />
          <Route path="/friend-profile/:friendId" component={FriendProfile} />
          <Route path="/admin" component={AdminDashboard} />
          <Route path="/admin/automation" component={AdminAutomation} />
          <Route path="/admin/cards" component={AdminCardManagement} />
          <Route path="/admin/users" component={AdminUsers} />
          <Route path="/admin/payouts" component={AdminPayouts} />
          <Route path="/admin/main-sets" component={AdminMainSets} />
          <Route path="/admin/unassigned-sets" component={AdminUnassignedSets} />
          <Route path="/admin/upcoming-sets" component={AdminUpcomingSets} />
          <Route path="/admin/set-intelligence" component={AdminSetIntelligence} />
          <Route path="/admin/image-approvals" component={AdminImageApprovals} />
          <Route path="/admin/migration-console" component={AdminMigrationConsole} />
          <Route path="/admin/base-set-population" component={AdminBaseSetPopulation} />
          <Route path="/admin/analytics" component={AdminAnalytics} />
          <Route path="/admin/notifications" component={AdminNotifications} />
          <Route path="/admin/push-notifications" component={AdminPushNotifications} />
          <Route path="/admin/legacy-tools" component={AdminLegacyTools} />
          <Route path="/admin/data-quality" component={AdminDataQuality} />
          <Route path="/admin/scan-accuracy-review" component={AdminScanAccuracyReview} />
          {AdminPhaseBCorners && <Route path="/admin/phase-b-corners" component={AdminPhaseBCorners} />}
          {AdminPhaseC0Photos && <Route path="/admin/phase-c0-photos" component={AdminPhaseC0Photos} />}
          <Route path="/admin/feed" component={AdminFeed} />
          <Route path="/scan" component={ScanToAdd} />
          <Route path="/collectors/:username" component={CollectorProfile} />
          <Route path="/collectors/:username/binders/:id" component={CollectorBinder} />
          <Route path="/subscribe" component={Subscribe} />
          <Route path="/subscription-success" component={SubscriptionSuccess} />
          <Route path="/subscription-cancelled" component={SubscriptionCancelled} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </RouteErrorBoundary>
  );
}

function AuthenticatedApp() {
  const {
    user,
    loading,
    syncError,
    retrySync,
    signOutAfterSyncError,
  } = useAuth();
  
  useBackButton();
  useEffect(()=>{
    if (!user || loading || syncError || Date.now() > giftEnd + 86400000) return;
    let busy=false, done=false, disposed=false;
    let retry:ReturnType<typeof setTimeout>;
    const visit=async()=>{
      if(disposed || done || busy || document.hidden) return;
      busy=true;
      try {
        const result=await (await apiRequest('POST','/api/holiday/visit')).json();
        if(disposed) return;
        done=result.active;
        if(done) void queryClient.invalidateQueries({predicate:q=>/badge|xp-summary|vault-cover|notification/i.test(String(q.queryKey[0]))});
      }catch{ if(!disposed) retry=setTimeout(visit,30000); }
      finally{busy=false;}
    };
    void visit();
    document.addEventListener('visibilitychange',visit);
    window.addEventListener('pageshow',visit);
    return ()=>{disposed=true;clearTimeout(retry);document.removeEventListener('visibilitychange',visit);window.removeEventListener('pageshow',visit);};
  },[user,loading,syncError]);

  if (loading) {
    return <PageSpinner />;
  }

  if (syncError) {
    const temporary = syncError === 'temporary';
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className={`w-full max-w-md rounded-2xl border bg-zinc-950 p-7 text-center shadow-2xl ${temporary ? 'border-amber-900/70' : 'border-red-900/70'}`}>
          <div className={`mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full ${temporary ? 'bg-amber-950 text-amber-400' : 'bg-red-950 text-red-400'}`}>
            <AlertTriangle className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold">
            {temporary ? CONNECTION_UNAVAILABLE_COPY.title : "We couldn't finish setting up your Vault"}
          </h1>
          <p className="mt-3 text-sm leading-6 text-zinc-400">
            {temporary
              ? CONNECTION_UNAVAILABLE_COPY.body
              : "Your sign-in succeeded, but your collector account is not ready yet. Retry now, or sign out and try another account."}
          </p>
          <div className="mt-6 grid gap-3">
            <button
              type="button"
              onClick={() => void retrySync()}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-red-600 px-4 font-semibold hover:bg-red-500"
            >
              <RefreshCw className="h-4 w-4" />
              {temporary ? CONNECTION_UNAVAILABLE_COPY.retry : 'Retry account setup'}
            </button>
            <button
              type="button"
              onClick={() => void signOutAfterSyncError()}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-zinc-700 px-4 font-semibold text-zinc-200 hover:bg-zinc-900"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  return (
    <>
      <Onboarding />
      <ProfileCustomization />
      <HeardAboutPrompt />
      <VaultCoversAnnouncement />
      <EmailChoicePrompt />
      <PicturePerfect key={user.uid} account={user.uid} prompt />
      <AppLayout>
        <AppRoutes />
      </AppLayout>
    </>
  );
}

function App() {
  const [location] = useLocation();

  // Fetch/evaluate the dashboard chunk during native session restoration, not
  // afterwards. Its existing parallel queries still mount only behind auth.
  useEffect(() => {
    warmNativeDashboard(Capacitor, location, loadDashboard)?.catch(error => {
      console.warn('Dashboard code warmup failed; normal route loading will retry', error);
    });
  }, [location]);

  // Start Apple IAP store warm-up — only when native IAP is enabled (legacy path)
  useEffect(() => {
    if (isAppleIAP() && APPLE_IAP_ENABLED) {
      preloadAppleIAP();
    }
  }, []);

  // Initialize RevenueCat on iOS — replaces the legacy Apple IAP flow
  useEffect(() => {
    if (isRevenueCatAvailable() && REVENUECAT_ENABLED) {
      initializeRevenueCat();
    }
  }, []);

  // Deep link handler: user returns from Safari after subscribing on the web
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapApp.addListener('appUrlOpen', async (data) => {
      if (data.url.includes('subscription-success')) {
        console.log('[DeepLink] subscription-success received — verifying subscription');

        // Extract session_id passed through from the success page deep link
        try {
          const urlObj = new URL(data.url.replace('marvelcardvault://', 'https://app.marvelcardvault.com/'));
          const sessionId = urlObj.searchParams.get('session_id');
          if (sessionId) {
            const resp = await apiRequest('POST', '/api/verify-checkout-session', { sessionId });
            const result = await resp.json();
            console.log('[DeepLink] verify-checkout-session result:', result);
          } else {
            // No session_id — fall back to restore-subscription (checks Stripe by email)
            const resp = await apiRequest('POST', '/api/restore-subscription');
            const result = await resp.json();
            console.log('[DeepLink] restore-subscription result:', result);
          }
        } catch (err) {
          console.error('[DeepLink] Failed to verify/restore subscription:', err);
        }

        queryClient.invalidateQueries({ queryKey: ['/api/auth/me'] });
        queryClient.invalidateQueries({ queryKey: ['/api/subscription-status'] });
        queryClient.invalidateQueries({ queryKey: ['/api/auth/sync'] });
        window.location.hash = '/';
      }
    });

    return () => { listenerPromise.then(l => l.remove()); };
  }, []);

  // Foreground resume: refresh subscription status whenever user returns to the app
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapApp.addListener('appStateChange', (state) => {
      if (state.isActive) {
        queryClient.invalidateQueries({ queryKey: ['/api/auth/me'] });
        queryClient.invalidateQueries({ queryKey: ['/api/subscription-status'] });
      }
    });

    return () => { listenerPromise.then(l => l.remove()); };
  }, []);

  if (location.startsWith('/share/') || location.startsWith('/pc-share/') || location.startsWith('/wishlist-share/')) {
    return (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <Toaster />
          <ErrorBoundary>
            <Suspense fallback={<PageSpinner />}>
              <Switch>
                <Route path="/share/:token" component={SharedBinder} />
                <Route path="/pc-share/:token" component={SharedPcBinder} />
                <Route path="/wishlist-share/:token" component={SharedWishlist} />
              </Switch>
            </Suspense>
          </ErrorBoundary>
        </TooltipProvider>
      </QueryClientProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <Toaster />
          <ReportImageHost />
          <MarketUpgradeHost />
          <AuthenticatedApp />
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
