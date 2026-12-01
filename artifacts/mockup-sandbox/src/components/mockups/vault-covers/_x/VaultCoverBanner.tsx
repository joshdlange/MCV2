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
  const src = cover && cover.active ? vaultCoverImage(cover.id) : null;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setLoaded(false); setFailed(false); }, [src]);

  return (
    <div className={`relative bg-gradient-to-br from-red-800 via-red-600 to-red-500 overflow-hidden ${className}`} data-testid="vault-cover-banner">
      <OriginalStars />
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
