import { formatCardName } from "@/lib/formatTitle";
import { optimizedImageUrl } from "@/lib/utils";
import { releaseTitle, type SharedWishlistCard, type WishlistReleaseGroup } from "@/lib/sharedWishlistGroups";
import { PLACEHOLDER_IMAGE } from "./shared-page-parts";
import marvelCardVaultLogo from "@assets/Marvelous_Card_Valut_-_Trans_1772678671637.png";

// Release → subset → cards layout for the public shared Wishlist.
// The release heading carries year + master set; the subset label sits above
// its cards; each tile only repeats the card number and name.

function WishlistCardTile({ card, onSelect }: { card: SharedWishlistCard; onSelect: (card: SharedWishlistCard) => void }) {
  const image = card.frontImageUrl && card.frontImageUrl !== PLACEHOLDER_IMAGE ? card.frontImageUrl : null;
  const name = formatCardName(card.name);
  return (
    <button
      type="button"
      onClick={() => onSelect(card)}
      className="group text-left min-w-0 focus:outline-none"
      aria-label={`#${card.cardNumber} ${name}, view details`}
      data-testid={`shared-wishlist-card-${card.id}`}
    >
      <div
        className="relative rounded-lg overflow-hidden ring-1 ring-white/10 bg-gradient-to-br from-zinc-900 to-black transition-all group-hover:ring-red-500/70 group-hover:-translate-y-0.5 group-focus-visible:ring-2 group-focus-visible:ring-red-500"
        style={{ aspectRatio: "2.5 / 3.5" }}
      >
        {image ? (
          <img src={optimizedImageUrl(image, 160)} alt={name} loading="lazy" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center">
            <img src={marvelCardVaultLogo} alt="" className="w-9 h-9 mb-1 grayscale opacity-30" />
            <span className="text-[10px] text-zinc-500 leading-tight">No image yet</span>
          </div>
        )}
      </div>
      <p className="mt-1 text-[11px] leading-tight text-zinc-300 break-words">
        <span className="font-semibold text-amber-400">#{card.cardNumber}</span> {name}
      </p>
    </button>
  );
}

export function WishlistReleaseSection({ release, onSelect }: { release: WishlistReleaseGroup; onSelect: (card: SharedWishlistCard) => void }) {
  const title = releaseTitle(release.year, release.masterName);
  return (
    <section className="py-5 border-b border-white/5 last:border-b-0" data-testid="shared-wishlist-release">
      <header className="flex items-baseline gap-3 mb-3">
        <h2 className="min-w-0 flex-1 font-bebas text-2xl md:text-[1.7rem] tracking-wide leading-none text-white break-words">
          {title}
        </h2>
        <span className="shrink-0 text-xs text-zinc-500 tabular-nums">
          {release.count} {release.count === 1 ? "card" : "cards"}
        </span>
      </header>
      <div className="space-y-4">
        {release.subsets.map((subset) => (
          <div key={subset.key}>
            <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-red-400">
              <span className="break-words">{subset.label}</span>
              <span className="h-px flex-1 bg-gradient-to-r from-red-500/30 to-transparent" />
              <span className="text-zinc-600 tracking-normal tabular-nums">{subset.cards.length}</span>
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-7 gap-x-2.5 gap-y-3">
              {subset.cards.map((card) => (
                <WishlistCardTile key={card.id} card={card} onSelect={onSelect} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
