import { useState } from "react";
import { CardThumbnail } from "@/components/cards/card-thumbnail";
import { cn } from "@/lib/utils";

interface SimpleImageProps {
  src: string;
  alt: string;
  className?: string;
  onClick?: () => void;
  width?: number;
  height?: number;
  priority?: boolean;
}

export default function SimpleImage(props: SimpleImageProps) {
  return <SimpleTile key={props.src} {...props} />;
}
function SimpleTile({
  src,
  alt,
  className,
  onClick,
  width = 200,
  height = 280,
  priority = false,
}: SimpleImageProps) {
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const needsFallback =
    !src ||
    src.trim() === "" ||
    src === "No Image" ||
    src === "null" ||
    src === "undefined";
  if (needsFallback || hasError) {
    return (
      <div
        className={cn(
          "bg-gray-100 dark:bg-gray-800 flex items-center justify-center",
          className,
        )}
        style={{ width: "100%", aspectRatio: `${width}/${height}` }}
        onClick={onClick}
      >
        <img
          src="/uploads/marvel-card-vault-logo.png"
          alt="Marvelous Card Vault"
          className="w-3/4 h-3/4 object-contain"
          width={width}
          height={height}
        />
      </div>
    );
  }

  return (
    <div
      className={cn("relative overflow-hidden", className)}
      style={{ width: "100%", aspectRatio: `${width}/${height}` }}
      onClick={onClick}
    >
      {!isLoaded && (
        <div className="absolute inset-0 bg-gray-200 dark:bg-gray-700 animate-pulse flex items-center justify-center">
          <svg
            className="w-8 h-8 text-gray-400"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
        </div>
      )}

      <CardThumbnail
        src={src}
        size={width <= 200 ? "compact" : width <= 320 ? "preview" : "large"}
        alt={alt}
        priority={priority}
        className={cn(
          "w-full h-full object-cover rounded-lg transition-opacity duration-200",
          isLoaded ? "opacity-100" : "opacity-0",
        )}
        onLoad={() => setIsLoaded(true)}
        onError={() => setHasError(true)}
      />
    </div>
  );
}
