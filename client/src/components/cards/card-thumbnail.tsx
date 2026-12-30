import { useEffect, useMemo, useRef, useState } from "react";
import { cardThumbnail, type TileSize } from "@/lib/cardThumbnail";
import { convertGoogleDriveUrl } from "@/lib/utils";
import fallback from "@/assets/missing-card-tile.webp";

// Native lazy loading alone can fetch several screens of dense grids ahead.
let observer: IntersectionObserver | undefined;
const waiting = new WeakMap<Element, () => void>();
function observeTile(element: Element, show: () => void) {
  if (typeof IntersectionObserver === "undefined") {
    show();
    return;
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) {
          waiting.get(entry.target)?.();
          waiting.delete(entry.target);
          observer?.unobserve(entry.target);
        }
    },
    { rootMargin: "180px" },
  );
  waiting.set(element, show);
  observer.observe(element);
  return () => {
    observer?.unobserve(element);
    waiting.delete(element);
  };
}

type Props = {
  src?: string | null;
  size: TileSize;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  priority?: boolean;
  onLoad?: () => void;
  onError?: () => void;
};

// Only for tiles with a reserved frame. Card Details and scanner use originals.
export function CardThumbnail(props: Props) {
  return <Tile key={props.src} {...props} />;
}

function Tile({
  src,
  size,
  alt,
  className,
  style,
  priority = false,
  onLoad,
  onError,
}: Props) {
  const ref = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(priority);
  useEffect(() => {
    if (priority) {
      setVisible(true);
      return;
    }
    if (ref.current) return observeTile(ref.current, () => setVisible(true));
  }, [priority]);
  const [failed, setFailed] = useState<string>();
  const preview = useMemo(
    () => (visible ? cardThumbnail(src, size) : ""),
    [visible, src, size],
  );
  const original = preview ? convertGoogleDriveUrl(src!.trim()) : "";
  const url =
    failed === original
      ? fallback
      : failed === preview
        ? original
        : preview || fallback;
  return (
    <img
      ref={ref}
      src={visible ? url : undefined}
      alt={visible ? alt : ""}
      style={style}
      className={className}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      onLoad={onLoad}
      onError={() => {
        if (!visible || url === fallback) return;
        if (url === original) onError?.();
        setFailed(url);
      }}
    />
  );
}
