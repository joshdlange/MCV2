import { useQuery } from "@tanstack/react-query";
import { useParams } from "wouter";
import { Heart } from "lucide-react";
import { formatCardName } from "@/lib/formatTitle";
import marvelCardVaultLogo from "@assets/Marvelous_Card_Valut_-_Trans_1772678671637.png";
import { SharedPcCardTile, SocialShareButtons, type SharedPcCard } from "@/components/sharing/shared-page-parts";

// Public, read-only view of a collector's shared Wishlist. Mirrors the
// shared PC Binder page; the list is live (always the owner's current
// Wishlist) and shows no prices or personal info.

interface SharedWishlistData {
  sharerName: string;
  cards: SharedPcCard[];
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
    <div className="min-h-screen bg-black flex flex-col relative overflow-hidden">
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

          <div className="flex items-center justify-center gap-2 mt-4">
            <span className="text-amber-400 font-bold text-lg">{stats.totalCards}</span>
            <span className="text-gray-500 text-sm">{stats.totalCards === 1 ? "card wanted" : "cards wanted"}</span>
          </div>

          <a
            href="https://app.marvelcardvault.com"
            className="inline-flex items-center gap-2 mt-5 bg-red-600 hover:bg-red-700 text-white px-6 py-2.5 rounded-lg font-bold text-sm transition-colors shadow-lg shadow-red-600/20"
          >
            Track Your Collection
          </a>
        </div>
      </div>

      <div className="relative z-10 flex-1 max-w-3xl mx-auto w-full px-4 py-4">
        {data.cards.length === 0 ? (
          <div className="text-center py-12">
            <Heart className="w-12 h-12 text-gray-600 mx-auto mb-4" />
            <p className="text-gray-400 text-lg">This wishlist is empty for now.</p>
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5" data-testid="shared-wishlist-grid">
            {data.cards.map((card, i) => (
              <div key={card.id}>
                <SharedPcCardTile card={card} owned={false} wanted index={i} />
                <p className="text-gray-500 text-[10px] mt-1 text-center truncate px-0.5">
                  {formatCardName(card.name)}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="mt-8 text-center">
          <p className="text-xs text-gray-500 mb-3 tracking-wider uppercase">Share this wishlist</p>
          <SocialShareButtons shareUrl={shareUrl} title={`BEHOLD ${sharerName}'s MCV Wishlist!`} onShare={recordShare} />
        </div>
      </div>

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
