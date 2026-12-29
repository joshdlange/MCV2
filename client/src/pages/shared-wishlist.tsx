import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "wouter";
import { ArrowDownUp, Heart, Search, X } from "lucide-react";
import marvelCardVaultLogo from "@assets/Marvelous_Card_Valut_-_Trans_1772678671637.png";
import { SocialShareButtons } from "@/components/sharing/shared-page-parts";
import { SharedWishlistCardDialog } from "@/components/sharing/shared-wishlist-card-dialog";
import { WishlistReleaseSection } from "@/components/sharing/shared-wishlist-sections";
import {
  groupSharedWishlist, matchesWishlistSearch, wishlistCardIdentity,
  type ReleaseOrder, type SharedWishlistCard,
} from "@/lib/sharedWishlistGroups";

// Public, read-only view of a collector's shared Wishlist. Mirrors the
// shared PC Binder page; the list is live (always the owner's current
// Wishlist) and shows no prices or personal info.

interface SharedWishlistData {
  sharerName: string;
  cards: SharedWishlistCard[];
  stats: { totalCards: number };
}

export default function SharedWishlist() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const { data, isLoading, error } = useQuery<SharedWishlistData>({
    queryKey: [`/api/wishlist-share/${token}`],
    enabled: !!token,
    retry: false,
  });
  const [order, setOrder] = useState<ReleaseOrder>("oldest");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SharedWishlistCard | null>(null);

  const allCards = data?.cards ?? [];
  const releaseCount = useMemo(
    () => new Set(allCards.map((c) => { const id = wishlistCardIdentity(c); return `${id.year ?? ""}|${id.masterName}`; })).size,
    [allCards],
  );
  const releases = useMemo(
    () => groupSharedWishlist(allCards.filter((c) => matchesWishlistSearch(c, query)), order),
    [allCards, query, order],
  );
  const shownCount = releases.reduce((n, r) => n + r.count, 0);

  // Count share taps from the public page against the same link
  const recordShare = () => {
    if (token) fetch(`/api/wishlist-share/${token}/share-click`, { method: "POST" }).catch(() => {});
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center">
          <img src={marvelCardVaultLogo} alt="Marvelous Card Vault" className="w-24 h-24 mx-auto mb-6 animate-pulse" />
          <div className="animate-spin w-8 h-8 border-3 border-red-600 border-t-transparent rounded-full mx-auto mb-4" />
          <p className="text-gray-400 text-sm">Loading wishlist...</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    const is410 = (error as any)?.message?.includes("revoked") || (error as any)?.status === 410;
    return (
      <div className="min-h-screen bg-black flex flex-col">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-red-500 to-transparent" />
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="text-center max-w-md">
            <img src={marvelCardVaultLogo} alt="Marvelous Card Vault" className="w-32 h-32 mx-auto mb-6" />
            <Heart className="w-12 h-12 text-gray-600 mx-auto mb-4" />
            <h1 className="text-2xl font-bold text-white mb-2">
              {is410 ? "Link No Longer Active" : "Wishlist Not Found"}
            </h1>
            <p className="text-gray-400 mb-8">
              {is410
                ? "The owner has revoked this share link."
                : "This share link doesn't exist or may have been removed."}
            </p>
            <a
              href="https://app.marvelcardvault.com"
              className="inline-flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-8 py-3 rounded-lg font-bold transition-colors shadow-lg shadow-red-600/30"
            >
              Track Your Own Collection
            </a>
          </div>
        </div>
      </div>
    );
  }

  const { stats, sharerName } = data;
  const shareUrl = `https://app.marvelcardvault.com/wishlist-share/${token}`;

  return (
    <div className="min-h-screen bg-black flex flex-col relative overflow-x-clip">
      <div className="absolute inset-0 bg-gradient-to-br from-red-900/10 via-black to-red-950/5 pointer-events-none" />
      <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-red-500 to-transparent" />

      <div className="relative z-10 px-4 pt-8 pb-4">
        <div className="max-w-lg mx-auto text-center">
          <img
            src={marvelCardVaultLogo}
            alt="Marvelous Card Vault"
            className="w-28 h-28 lg:w-36 lg:h-36 mx-auto mb-4"
          />

          <p className="text-red-400 text-sm font-semibold tracking-wider uppercase mb-1">
            {sharerName}'s Wishlist
          </p>
          <h1 className="text-2xl lg:text-3xl font-bebas text-white tracking-wider leading-tight mb-1">
            Cards I'm Hunting
          </h1>

          <p className="mt-3 text-sm text-gray-400" data-testid="shared-wishlist-summary">
            <span className="text-amber-400 font-bold">{stats.totalCards}</span> {stats.totalCards === 1 ? "card" : "cards"} wanted
            {releaseCount > 0 && <> from <span className="text-white font-semibold">{releaseCount}</span> {releaseCount === 1 ? "release" : "releases"}</>}
          </p>

          <a
            href="https://app.marvelcardvault.com"
            className="inline-flex items-center gap-2 mt-5 bg-red-600 hover:bg-red-700 text-white px-6 py-2.5 rounded-lg font-bold text-sm transition-colors shadow-lg shadow-red-600/20"
          >
            Track Your Collection
          </a>
        </div>
      </div>

      <div className="relative z-10 flex-1 max-w-4xl mx-auto w-full px-4 py-4">
        {data.cards.length === 0 ? (
          <div className="text-center py-12">
            <Heart className="w-12 h-12 text-gray-600 mx-auto mb-4" />
            <p className="text-gray-400 text-lg">This wishlist is empty for now.</p>
          </div>
        ) : (
          <>
            <div className="sticky top-0 z-20 -mx-4 px-4 py-2.5 bg-black/85 backdrop-blur border-b border-white/5 flex items-center gap-2">
              <label className="relative flex-1 min-w-0">
                <span className="sr-only">Search this wishlist</span>
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search cards"
                  title="Search by card name, set, subset or card number"
                  className="w-full h-10 rounded-lg bg-zinc-900 border border-zinc-700 pl-9 pr-9 text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-500"
                  data-testid="shared-wishlist-search"
                />
                {query && (
                  <button onClick={() => setQuery("")} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </label>
              <button
                onClick={() => setOrder(order === "oldest" ? "newest" : "oldest")}
                className="shrink-0 h-10 inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-gray-200 hover:border-red-500/60"
                aria-label={`Sorted ${order} first. Switch order.`}
                data-testid="shared-wishlist-order"
              >
                <ArrowDownUp className="w-3.5 h-3.5 text-red-400" />
                <span>{order === "oldest" ? "Oldest" : "Newest"}<span className="hidden sm:inline"> first</span></span>
              </button>
            </div>

            {query && (
              <p className="mt-3 text-xs text-gray-500" data-testid="shared-wishlist-results">
                {shownCount} of {stats.totalCards} cards match
              </p>
            )}

            {releases.length === 0 ? (
              <p className="text-center text-gray-400 py-12">No cards match "{query}".</p>
            ) : (
              <div className="mt-2" data-testid="shared-wishlist-grid">
                {releases.map((release) => (
                  <WishlistReleaseSection key={release.key} release={release} onSelect={setSelected} />
                ))}
              </div>
            )}
          </>
        )}

        <div className="mt-8 text-center">
          <p className="text-xs text-gray-500 mb-3 tracking-wider uppercase">Share this wishlist</p>
          <SocialShareButtons shareUrl={shareUrl} title={`BEHOLD ${sharerName}'s MCV Wishlist!`} onShare={recordShare} />
        </div>
      </div>

      <SharedWishlistCardDialog sequence={selected ? releases.flatMap(release => release.subsets.flatMap(subset => subset.cards)) : undefined} card={selected} onClose={() => setSelected(null)} />

      <div className="relative z-10 mt-auto">
        <div className="border-t border-red-900/30">
          <div
            className="px-4 py-10"
            style={{
              background: 'linear-gradient(180deg, rgba(127, 29, 29, 0.15) 0%, rgba(0,0,0,0.9) 100%)',
            }}
          >
            <div className="max-w-lg mx-auto text-center">
              <h2 className="text-white font-bebas text-3xl tracking-wider mb-2">Start Your Collection</h2>
              <p className="text-gray-400 text-sm mb-6 max-w-sm mx-auto">
                Track your Marvel cards, build your own wishlist, and share it with friends.
              </p>
              <a
                href="https://app.marvelcardvault.com"
                className="inline-flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-10 py-3.5 rounded-lg font-bold text-lg transition-colors shadow-lg shadow-red-600/30"
              >
                Create Your Free Account
              </a>
              <p className="text-gray-600 text-xs mt-5">
                marvelcardvault.com
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
