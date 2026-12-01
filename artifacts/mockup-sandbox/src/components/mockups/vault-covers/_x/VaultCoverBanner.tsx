import { useEffect, useState, type ReactNode } from "react";
import { getVaultCover } from "./shared-vaultCovers";
import { vaultCoverImage } from "./lib-vaultCovers";

/**
 * Profile hero banner. The original red banner always renders underneath, so
 * it shows while artwork loads and if artwork is missing or fails.
 */
export function VaultCoverBanner({ coverId, children, className = "" }: {
  coverId: string | null | undefined;
  children?: ReactNode;
  className?: string;
}) {
  const cover = getVaultCover(coverId);
  const swatch = cover && cover.active ? cover.swatch : undefined;
  const src = cover && cover.active && !swatch ? vaultCoverImage(cover.id) : null;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setLoaded(false); setFailed(false); }, [src]);

  return (
    <div className={`relative bg-gradient-to-br from-red-800 via-red-600 to-red-500 overflow-hidden ${className}`} data-testid="vault-cover-banner">
      <OriginalStars />
      {swatch && <ColorSwatch swatch={swatch} />}
      {src && !failed && (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`}
          style={{ objectPosition: cover?.focal ?? "50% 50%" }}
        />
      )}
      {children}
    </div>
  );
}

/** Color cover: the gradient plus a faint halftone and speed-line texture for a comic feel. */
export function ColorSwatch({ swatch, className = "absolute inset-0" }: { swatch: string; className?: string }) {
  return (
    <div className={className} style={{ background: swatch }} aria-hidden="true">
      <div
        className="absolute inset-0 opacity-20"
        style={{
          backgroundImage: "radial-gradient(rgba(255,255,255,0.55) 1px, transparent 1.5px)",
          backgroundSize: "9px 9px",
          maskImage: "linear-gradient(115deg, transparent 35%, black 100%)",
          WebkitMaskImage: "linear-gradient(115deg, transparent 35%, black 100%)",
        }}
      />
      <div
        className="absolute inset-0 opacity-[0.07]"
        style={{ backgroundImage: "repeating-linear-gradient(115deg, #fff 0 2px, transparent 2px 22px)" }}
      />
    </div>
  );
}

function OriginalStars() {
  return (
    <div className="absolute inset-0 opacity-10">
      {Array.from({ length: 20 }).map((_, i) => (
        <div
          key={i}
          className="absolute text-white text-6xl font-black opacity-20 select-none"
          style={{ top: `${(i * 37) % 100}%`, left: `${(i * 53) % 100}%`, transform: "rotate(-15deg)" }}
        >
          ★
        </div>
      ))}
    </div>
  );
}
