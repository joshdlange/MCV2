import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useQuery } from "@tanstack/react-query";
import { Layers, DollarSign, Heart, Plus, ArrowRight, ScanLine, Share2 } from "lucide-react";
import { ComicBolt } from "@/components/ui/comic-bolt";
import type { CollectionStats } from "@shared/schema";
import { useLocation } from "wouter";
import { XpPowerMeter } from "./xp-power-meter";
import { VaultIntel } from "./vault-intel";
import { VaultIntelPanel } from "./vault-intel-panel";
import { useNativeReview } from "@/hooks/useNativeReview";
import { useAppStore } from "@/lib/store";
import { accentStyle, CcHeading, CcHex, type CcAccent } from "@/components/command-center/primitives";
import { trackDashboardClick, useDashboardViewId, type DashboardElement } from "@/lib/dashboardAnalytics";

type TileKey = "cards" | "value" | "wishlist" | "powers";

const TILES: Array<{ key: TileKey; label: string; accent: CcAccent; icon: any; fill: boolean; tooltip: string }> = [
  { key: "cards", label: "Cards", accent: "red", icon: Layers, fill: false, tooltip: "Total cards in your collection" },
  { key: "value", label: "Value", accent: "cyan", icon: DollarSign, fill: false, tooltip: "Cached market value of all priced copies in your collection, in US dollars" },
  { key: "wishlist", label: "Wishlist", accent: "pink", icon: Heart, fill: true, tooltip: "Cards you're chasing" },
  { key: "powers", label: "Powers", accent: "violet", icon: ComicBolt, fill: true, tooltip: "Badges and achievements you've earned" },
];

function formatCount(n: number) {
  if (!Number.isFinite(n)) return "—";
  return n >= 100_000 ? `${(n / 1000).toFixed(0)}K` : n >= 10_000 ? `${(n / 1000).toFixed(1)}K` : n.toLocaleString();
}

function formatValue(v: number) {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `$${(v / 1000).toFixed(1)}K`;
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

function StatPanel({
  index,
  tile,
  shown,
  ariaValue,
  onClick,
}: {
  index: number;
  tile: typeof TILES[number];
  shown: string;
  ariaValue: string;
  onClick: () => void;
}) {
  const Icon = tile.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      className="cc-panel cc-stat cc-focus cc-enter-rise"
      style={accentStyle(tile.accent, { ["--cc-i" as any]: index })}
      aria-label={`${tile.label}: ${ariaValue}. ${tile.tooltip}.`}
      title={tile.tooltip}
      data-testid={`stat-${tile.key}`}
    >
      <span className="cc-sheen" aria-hidden="true" />
      <CcHex accent={tile.accent}>
        {tile.key === "powers" ? (
          <Icon className="w-5 h-5 sm:w-6 sm:h-6" outlined={false} />
        ) : (
          <Icon className="w-5 h-5 sm:w-[22px] sm:h-[22px]" strokeWidth={2.25} fill={tile.fill ? "currentColor" : "none"} />
        )}
      </CcHex>
      <span className="cc-stat__divider" aria-hidden="true" />
      <span className="cc-stat__body relative min-w-0 flex flex-col">
        <span className="cc-num cc-stat__value" data-testid={`text-stat-${tile.key}`}>{shown}</span>
        <span className="cc-stat__label">
          {tile.label}
          {tile.key === "value" && <span className="cc-stat__unit">USD</span>}
        </span>
      </span>
    </button>
  );
}

function SnapshotSkeleton() {
  return (
    <div className="cc-grid4" aria-busy="true" aria-label="Loading collection snapshot">
      {TILES.map((t) => (
        <div key={t.key} className="cc-panel cc-panel--quiet cc-stat" style={accentStyle(t.accent)}>
          <span className="cc-hexwrap" style={accentStyle(t.accent)}><span className="cc-hex opacity-60" /></span>
          <span className="flex flex-col gap-2 animate-pulse">
            <span className="h-6 w-14 bg-white/10" />
            <span className="h-2.5 w-12 bg-white/10" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function StatsDashboard() {
  const [, setLocation] = useLocation();
  const { currentUser } = useAppStore();
  const viewId = useDashboardViewId();
  const [sharing, setSharing] = useState(false);
  const go = (element: DashboardElement, path: string) => {
    trackDashboardClick(viewId, element);
    setLocation(path);
  };
  const { data: stats, isLoading } = useQuery<CollectionStats>({
    queryKey: ["/api/stats"],
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // Returning Collector badge + native store-review prompt, once the dashboard is ready.
  useNativeReview(!isLoading && !!stats, stats?.totalCards ?? 0);

  const { data: userBadges } = useQuery<any[]>({
    queryKey: ["/api/social/user-badges"],
    staleTime: 60000,
  });

  const heading = (
    <CcHeading testId="text-snapshot-heading" sub={isLoading ? "Powering up your vault…" : undefined}>
      Collection Snapshot
    </CcHeading>
  );

  if (isLoading) {
    return (
      <div className="cc-dash-stack">
        <XpPowerMeter />
        <section className="space-y-2.5">
          {heading}
          <SnapshotSkeleton />
        </section>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="cc-panel cc-panel--quiet p-6 text-center" role="alert">
        <p className="text-white/70">Failed to load statistics</p>
      </div>
    );
  }

  const totalCards = stats.totalCards || 0;
  const totalValue = stats.totalValue ? parseFloat(stats.totalValue.toString()) : 0;
  const wishlistItems = (stats as any).wishlistItems ?? (stats as any).wishlistCount ?? NaN;
  const superpowersCount = userBadges?.length ?? NaN;
  const valueKnown = Number.isFinite(totalValue);

  const tileData = [
    { tile: TILES[0], shown: formatCount(totalCards), aria: totalCards.toLocaleString(), onClick: () => go("tile_cards", "/my-collection") },
    { tile: TILES[1], shown: valueKnown ? formatValue(totalValue) : "—", aria: valueKnown ? `${totalValue.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 })}` : "unavailable", onClick: () => go("tile_value", "/collection/value") },
    { tile: TILES[2], shown: formatCount(wishlistItems), aria: Number.isFinite(wishlistItems) ? wishlistItems.toLocaleString() : "unavailable", onClick: () => go("tile_wishlist", "/wishlist") },
    { tile: TILES[3], shown: formatCount(superpowersCount), aria: Number.isFinite(superpowersCount) ? superpowersCount.toLocaleString() : "loading", onClick: () => go("tile_powers", "/social?tab=superpowers") },
  ];

  const actions: Array<{ label: string; icon: any; accent: CcAccent; testId: string; primary: boolean; onClick: () => void }> = [
    { label: "Add Cards", icon: Plus, accent: "red", testId: "button-action-add-cards", primary: true, onClick: () => go("add_cards", "/browse") },
    { label: "Scan to Add", icon: ScanLine, accent: "gold", testId: "button-action-scan", primary: false, onClick: () => go("scan", "/scan") },
    { label: "My Collection", icon: Layers, accent: "cyan", testId: "button-action-collection", primary: false, onClick: () => go("my_collection", "/my-collection") },
    { label: "Share My Vault", icon: Share2, accent: "pink", testId: "button-action-share", primary: false, onClick: () => {
      trackDashboardClick(viewId, "share_vault");
      setSharing(true);
    } },
  ];

  // Hierarchy: collector progression → snapshot → quick actions → Vault Intel.
  return (
    <div className="cc-dash-stack">
      <Dialog open={sharing} onOpenChange={setSharing}>
        <DialogContent className="w-[92vw] max-w-md max-h-[85dvh] overflow-y-auto rounded-xl border-white/15 bg-[#181923] text-white">
          <DialogHeader>
            <DialogTitle>Share My Vault</DialogTitle>
            <DialogDescription className="text-white/75">
              Choose what to share. Nothing becomes public just by opening these pages.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {[
              { title: "Set binder", hint: "Pick a set in My Collection, then tap Share.", path: "/my-collection" },
              ...(currentUser?.plan === "SUPER_HERO" || currentUser?.isAdmin
                ? [{ title: "PC Binder", hint: "Tap Share Binder on a binder tile.", path: "/pc-binders" }] : []),
              { title: "Wishlist", hint: "Tap Share Wishlist to manage your link.", path: "/wishlist" },
              ...(currentUser?.username ? [{ title: "View my profile", hint: "Your privacy settings still apply.", path: `/collectors/${currentUser.username}` }] : []),
            ].map(({ title, hint, path }) => (
              <button key={path} type="button" onClick={() => { setSharing(false); setLocation(path); }}
                className="flex items-center justify-between gap-2 rounded-lg border border-white/15 bg-white/5 p-3 text-left hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-red-500">
                <span><strong>{title}</strong><span className="block text-sm text-white/75">{hint}</span></span>
                <ArrowRight className="h-4 w-4 shrink-0 text-red-400" />
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      {/* ── Collector Progress (focal point) ── */}
      <XpPowerMeter />

      {/* ── Collection Snapshot ── */}
      <section className="space-y-2.5" aria-label="Collection Snapshot">
        {heading}
        <div className="cc-grid4">
          {tileData.map(({ tile, shown, aria, onClick }, i) => (
            <StatPanel key={tile.key} index={i} tile={tile} shown={shown} ariaValue={aria} onClick={onClick} />
          ))}
        </div>
      </section>

      {/* ── Onboarding (empty state) OR Continue Building ── */}
      {totalCards === 0 ? (
        <section className="cc-panel cc-enter-rise p-5" style={{ ["--cc-base" as any]: "500ms" }} aria-labelledby="onboarding-heading">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex-1">
              <h3 id="onboarding-heading" className="cc-title text-3xl text-white mb-1">Let's build your first Marvel vault.</h3>
              <p className="text-white/75 text-sm">
                Add a few cards to unlock stats, total value, and set progress tracking.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button type="button" onClick={() => go("onboarding_add_cards", "/card-search")} className="cc-btn cc-btn--primary cc-focus" data-testid="button-add-first-cards">
                <Plus className="w-5 h-5" aria-hidden="true" />
                <span>Add Your First Cards</span>
              </button>
              <button type="button" onClick={() => go("onboarding_explore_sets", "/browse")} className="cc-btn cc-focus" data-testid="link-explore-sets">
                <span>Explore sets first</span>
                <ArrowRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      ) : (
        <section className="space-y-2.5" aria-label="Continue Building">
          <CcHeading sub="Add cards, complete sets, and grow your collector power.">Continue Building</CcHeading>
          <div className="cc-grid4">
            {actions.map((a, i) => (
              <button
                key={a.label}
                type="button"
                onClick={a.onClick}
                data-testid={a.testId}
                className={`cc-btn cc-btn--action cc-focus cc-enter-rise w-full${a.primary ? " is-lead" : ""}`}
                style={accentStyle(a.accent, { ["--cc-i" as any]: i, ["--cc-base" as any]: "380ms" })}
              >
                <a.icon className="w-5 h-5" strokeWidth={2.5} aria-hidden="true" />
                <span>{a.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ── Vault Intel (loads on its own; hidden for empty vaults, where onboarding shows) ── */}
      {import.meta.env.DEV && (window as any).__mcvVaultIntelPreview ? (
        // DEV-ONLY design preview (/__dev/dashboard?intel=…); stripped from the published build.
        <VaultIntel insights={(window as any).__mcvVaultIntelPreview} />
      ) : totalCards > 0 ? (
        <VaultIntelPanel />
      ) : null}
    </div>
  );
}
