import { useCardNavigation } from "../cards/card-navigation";
import type { Step } from "../cards/card-sequence";
import { useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCardName } from "@/lib/formatTitle";
import { optimizedImageUrl } from "@/lib/utils";
import {
  releaseTitle,
  wishlistCardIdentity,
  type SharedWishlistCard,
} from "@/lib/sharedWishlistGroups";
import { PLACEHOLDER_IMAGE } from "./shared-page-parts";
import marvelCardVaultLogo from "@assets/Marvelous_Card_Valut_-_Trans_1772678671637.png";

// Read-only public card details for the shared Wishlist. Shows only public
// catalog information: no prices, collection data or account actions.

const usable = (url?: string | null) =>
  url && url !== PLACEHOLDER_IMAGE ? url : null;

export function SharedWishlistCardDialog({
  card,
  sequence,
  onClose,
  source = "wishlist",
}: {
  card: SharedWishlistCard | null;
  sequence?: SharedWishlistCard[];
  source?: "wishlist" | "binder";
  onClose: () => void;
}) {
  if (!card) return null;
  return (
    <PublicSession
      key={card.id}
      first={card}
      cards={sequence ?? [card]}
      source={source}
      onClose={onClose}
    />
  );
}

function PublicSession({
  first,
  cards,
  source,
  onClose,
}: {
  first: SharedWishlistCard;
  cards: SharedWishlistCard[];
  source: string;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(first.id);
  const [direction, setDirection] = useState<Step | 0>(0);
  const index = cards.findIndex((row) => row.id === current);
  const nav = useCardNavigation(index, cards.length, (step) => {
    setDirection(step);
    setCurrent(cards[index + step].id);
    root.current?.scrollTo(0, 0);
    if (!document.activeElement?.closest("nav"))
      root.current?.focus({ preventScroll: true });
  });
  if (index < 0) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={root}
        {...nav.handlers}
        className="mcv-wishlist-dialog max-w-md w-[calc(100%-1.5rem)] max-h-[92vh] overflow-y-auto bg-zinc-950 border-zinc-800 text-white p-0 gap-0 [&>button]:text-white"
        data-testid="shared-wishlist-card-dialog"
      >
        {nav.bar && <div className="bg-gray-900 px-9">{nav.bar}</div>}
        <PublicBody
          key={current}
          card={cards[index]}
          source={source}
          direction={direction}
          position={nav.position}
          instruction={nav.instruction}
          peeks={nav.previews((step) =>
            usable(cards[index + step]?.frontImageUrl),
          )}
        />
      </DialogContent>
    </Dialog>
  );
}

function PublicBody({
  card,
  source,
  direction,
  position,
  instruction,
  peeks,
}: {
  position: React.ReactNode;
  instruction: React.ReactNode;
  peeks: React.ReactNode;
  card: SharedWishlistCard;
  source: string;
  direction: number;
}) {
  const [side, setSide] = useState<"front" | "back">("front");
  const id = wishlistCardIdentity(card);
  const front = usable(card.frontImageUrl);
  const back = usable(card.backImageUrl);
  const shown = side === "back" && back ? back : front;
  const rarity =
    card.rarity && card.rarity.toLowerCase() !== "common" ? card.rarity : null;

  return (
    <div data-card-step={direction}>
      <div className="px-10 pt-4 pb-3 text-center border-b border-white/5">
        <p className="text-[11px] uppercase tracking-[0.18em] text-red-400 font-semibold break-words">
          {releaseTitle(id.year, id.masterName)}
        </p>
        <p className="text-xs text-zinc-400 mt-0.5 break-words">
          {id.subsetLabel}
          {position && <> · {position}</>}
        </p>
        <DialogTitle className="mt-2 font-bebas text-3xl tracking-wide leading-none break-words">
          <span className="text-amber-400">#{card.cardNumber}</span>{" "}
          {formatCardName(card.name)}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Public card details from this collector's {source}.
        </DialogDescription>
      </div>

      <div className="px-5 pt-4">
        <div className="card-art-stage card-art-public">
          {peeks}
          <div
            className="relative mx-auto w-full max-w-[260px] rounded-xl overflow-hidden bg-zinc-900 ring-1 ring-white/10"
            style={{ aspectRatio: "2.5 / 3.5" }}
          >
            {shown ? (
              <img
                src={optimizedImageUrl(shown, 300)}
                alt={`${card.name} ${side}`}
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-zinc-400 text-sm">
                <img
                  src={marvelCardVaultLogo}
                  alt=""
                  className="w-14 h-14 opacity-40 grayscale"
                />
                No image yet
              </div>
            )}
          </div>
        </div>
        {instruction}
        {back && front && (
          <div
            className="flex justify-center gap-1 mt-3"
            role="tablist"
            aria-label="Card side"
          >
            {(["front", "back"] as const).map((s) => (
              <button
                key={s}
                role="tab"
                aria-selected={side === s}
                onClick={() => setSide(s)}
                className={`px-4 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors ${side === s ? "bg-red-600 text-white" : "bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                data-testid={`shared-wishlist-side-${s}`}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <dl className="px-5 py-4 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
        {id.year != null && (
          <>
            <dt className="text-zinc-400">Year</dt>
            <dd className="break-words">{id.year}</dd>
          </>
        )}
        <dt className="text-zinc-400">Set</dt>
        <dd className="break-words">{id.masterName}</dd>
        <dt className="text-zinc-400">Subset</dt>
        <dd className="break-words">{id.subsetLabel}</dd>
        <dt className="text-zinc-400">Number</dt>
        <dd>#{card.cardNumber}</dd>
        {card.variation && (
          <>
            <dt className="text-zinc-400">Variation</dt>
            <dd className="break-words">{card.variation}</dd>
          </>
        )}
        {rarity && (
          <>
            <dt className="text-zinc-400">Rarity</dt>
            <dd className="break-words">{rarity}</dd>
          </>
        )}
      </dl>
      {card.description && (
        <p className="px-5 pb-5 -mt-1 text-xs text-zinc-400 leading-relaxed break-words">
          {card.description}
        </p>
      )}
    </div>
  );
}
