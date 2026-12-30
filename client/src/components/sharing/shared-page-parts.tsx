import { CardThumbnail } from "@/components/cards/card-thumbnail";
import { useState } from "react";
import { motion } from "framer-motion";
import { Copy, Check, Sparkles } from "lucide-react";
import { SiFacebook, SiX, SiReddit, SiInstagram } from "react-icons/si";
import marvelCardVaultLogo from "@assets/Marvelous_Card_Valut_-_Trans_1772678671637.png";

// Shared building blocks for the public PC Binder and Wishlist share pages.

export interface SharedPcCard {
  id: number;
  name: string;
  cardNumber: string;
  frontImageUrl: string | null;
  isInsert: boolean;
  setName: string | null;
}

export const PLACEHOLDER_IMAGE = 'https://res.cloudinary.com/dlwfuryyz/image/upload/v1748442577/card-placeholder_ysozlo.png';

/**
 * Card tile for public share pages. `owned` cards show in color with an
 * OWNED tag; others show dimmed with a CHASING tag (PC Binders). Wishlist
 * pages pass `wanted` to show the card in full color with a WANTED tag.
 */
export function SharedPcCardTile({ card, owned, index, wanted = false }: { card: SharedPcCard; owned: boolean; index: number; wanted?: boolean }) {
  const dimmed = !owned && !wanted;
  const imageUrl = card.frontImageUrl && card.frontImageUrl !== PLACEHOLDER_IMAGE ? card.frontImageUrl : null;

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: Math.min(index, 30) * 0.02, duration: 0.2 }}
      className={`relative rounded-lg overflow-hidden
        ${owned
          ? 'ring-2 ring-red-500/40 shadow-lg shadow-red-500/10'
          : 'ring-1 ring-gray-700/40'
        }
      `}
      style={{
        aspectRatio: '2.5 / 3.5',
        background: owned
          ? 'linear-gradient(135deg, #1a1a2e 0%, #16213e 100%)'
          : 'linear-gradient(135deg, #1a1a1a 0%, #111 100%)'
      }}
    >
      {imageUrl ? (
        <CardThumbnail size="grid"
          src={imageUrl}
          alt={card.name}
          className={`w-full h-full object-cover ${dimmed ? 'grayscale opacity-40' : ''}`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center">
          <img
            src={marvelCardVaultLogo}
            alt="Marvelous Card Vault"
            className={`w-10 h-10 mb-1 ${!owned ? 'grayscale opacity-30' : 'opacity-60'}`}
          />
          <span className={`text-[10px] font-medium leading-tight line-clamp-2 ${owned ? 'text-gray-400' : 'text-gray-600'}`}>
            {card.name}
          </span>
        </div>
      )}

      {owned && card.isInsert && (
        <div className="absolute top-1 right-1 bg-purple-600/90 text-white rounded-full w-5 h-5 flex items-center justify-center shadow-lg">
          <Sparkles className="w-3 h-3" />
        </div>
      )}

      <div className="absolute bottom-1 left-1">
        {owned ? (
          <span className="bg-green-600/90 text-white text-[9px] px-1.5 py-0.5 rounded font-bold shadow-lg">
            OWNED
          </span>
        ) : wanted ? (
          <span className="bg-amber-500/90 text-black text-[9px] px-1.5 py-0.5 rounded font-bold shadow-lg">
            WANTED
          </span>
        ) : (
          <span className="bg-amber-500/90 text-black text-[9px] px-1.5 py-0.5 rounded font-bold shadow-lg">
            CHASING
          </span>
        )}
      </div>

      <div className="absolute inset-0 pointer-events-none rounded-lg"
        style={{ boxShadow: 'inset 0 0 15px rgba(0,0,0,0.5), inset 0 2px 4px rgba(255,255,255,0.03)' }}
      />
    </motion.div>
  );
}

/** Social share row for public share pages. `title` e.g. "BEHOLD Josh's Spider-Man PC binder!" */
export function SocialShareButtons({ shareUrl, title, onShare }: { shareUrl: string; title: string; onShare?: () => void }) {
  const [copied, setCopied] = useState(false);
  const shareMessage = `${title} ${shareUrl}\n\nTrack your collection and its value at marvelcardvault.com`;
  const headline = `${title}\n\nTrack your collection and its value at marvelcardvault.com`;

  const handleCopyLink = async () => {
    onShare?.();
    try {
      await navigator.clipboard.writeText(shareMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* ignore */ }
  };

  return (
    <div className="flex items-center justify-center gap-3">
      <button
        onClick={() => { onShare?.(); window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(headline)}`, "_blank", "noopener,noreferrer,width=600,height=400"); }}
        className="w-10 h-10 rounded-full bg-[#1877F2]/20 hover:bg-[#1877F2]/40 text-[#1877F2] flex items-center justify-center transition-colors border border-[#1877F2]/30"
        title="Share on Facebook"
      >
        <SiFacebook className="w-4 h-4" />
      </button>
      <button
        onClick={() => { onShare?.(); window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(headline)}&url=${encodeURIComponent(shareUrl)}`, "_blank", "noopener,noreferrer,width=600,height=400"); }}
        className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors border border-white/20"
        title="Share on X"
      >
        <SiX className="w-3.5 h-3.5" />
      </button>
      <button
        onClick={() => { onShare?.(); window.open(`https://www.reddit.com/submit?url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(title)}`, "_blank", "noopener,noreferrer"); }}
        className="w-10 h-10 rounded-full bg-[#FF4500]/20 hover:bg-[#FF4500]/40 text-[#FF4500] flex items-center justify-center transition-colors border border-[#FF4500]/30"
        title="Share on Reddit"
      >
        <SiReddit className="w-4 h-4" />
      </button>
      <button
        onClick={async () => {
          onShare?.();
          try {
            await navigator.clipboard.writeText(shareMessage);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
            window.open("https://www.instagram.com/", "_blank", "noopener,noreferrer");
          } catch { /* ignore */ }
        }}
        className="w-10 h-10 rounded-full bg-gradient-to-br from-[#833AB4]/20 via-[#FD1D1D]/20 to-[#F77737]/20 hover:from-[#833AB4]/40 hover:via-[#FD1D1D]/40 hover:to-[#F77737]/40 text-pink-400 flex items-center justify-center transition-colors border border-pink-500/30"
        title="Copy link & open Instagram"
      >
        <SiInstagram className="w-4 h-4" />
      </button>
      <button
        onClick={handleCopyLink}
        className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors border border-white/20"
        title="Copy share message"
      >
        {copied ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
      </button>
    </div>
  );
}
