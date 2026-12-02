import { useState, type ReactNode } from "react";
import { accentStyle, type CcAccent } from "@/components/command-center/primitives";
import { convertGoogleDriveUrl } from "@/lib/utils";

/** Catalog stand-in for "no image yet" (the Cloudinary placeholder file 404s). */
const isPlaceholderImage = (url: string) => url.includes("card-placeholder_ysozlo");
/** The app's existing missing-card artwork (same as SimpleImage's fallback). */
const MISSING_CARD_ART = "/uploads/marvel-card-vault-logo.png";

/**
 * Trading card display frame. The real catalog image is shown whole
 * (object-fit: contain inside a 5:7 well), so borders are never cropped and
 * landscape or imperfect uploads simply sit centred. Price stays secondary.
 */
export function ShowcaseCard({
  imageUrl, name, sub, price, onClick, corner, accent = "red", testId, ariaLabel,
}: {
  imageUrl?: string | null;
  name: string;
  sub?: ReactNode;
  price?: ReactNode;
  onClick?: () => void;
  corner?: ReactNode;
  accent?: CcAccent;
  testId?: string;
  ariaLabel?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const missing = !imageUrl || !imageUrl.trim() || isPlaceholderImage(imageUrl) || failed;
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick } : {})}
      className={`cc-panel cc-panel--quiet cc-panel--sm cc-showcase${onClick ? " cc-focus" : ""}`}
      style={accentStyle(accent)}
      data-testid={testId}
      aria-label={ariaLabel}
    >
      <div className="cc-showcase__art">
        {missing ? (
          <div className="cc-showcase__missing" role="img" aria-label={`${name} — no image yet`}>
            <img src={MISSING_CARD_ART} alt="" aria-hidden="true" loading="lazy" decoding="async" />
          </div>
        ) : (
          <>
            {!loaded && <span className="cc-showcase__loading" aria-hidden="true" />}
            <img
              src={convertGoogleDriveUrl(imageUrl!)}
              alt={name}
              loading="lazy"
              decoding="async"
              className={loaded ? undefined : "opacity-0"}
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
            />
          </>
        )}
        {corner && <div className="absolute top-2 right-2 z-[1]">{corner}</div>}
      </div>
      <div className="cc-showcase__meta">
        <p className="cc-showcase__name">{name}</p>
        {sub && <p className="cc-showcase__sub">{sub}</p>}
        {price && <p className="cc-showcase__price cc-num">{price}</p>}
      </div>
    </Tag>
  );
}

export function ShowcaseSkeleton() {
  return (
    <div className="cc-panel cc-panel--quiet cc-panel--sm" aria-hidden="true">
      <div className="aspect-[5/7] m-2 bg-white/[0.06] animate-pulse" />
      <div className="mx-2 mb-3 h-3 bg-white/[0.06] animate-pulse" />
    </div>
  );
}
