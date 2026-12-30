import { isDisplayableCardImageUrl } from '@shared/cardImageUrls';
import { convertGoogleDriveUrl, optimizedImageUrl } from '@/lib/utils';
import mcvPlaceholder from '@/assets/missing-card-tile.webp';

export function SearchCardImage({ src, alt }: { src?: string | null; alt: string }) {
  const front = isDisplayableCardImageUrl(src) ? convertGoogleDriveUrl(src.trim()) : '';
  const thumbnail = optimizedImageUrl(front, 300);

  return (
    <img
      key={front}
      src={thumbnail || mcvPlaceholder}
      alt={alt}
      className="w-full h-full object-contain"
      loading="lazy"
      decoding="async"
      onError={({ currentTarget: image }) => {
        // A resized thumbnail can fail even when the Card Details image works.
        const failed = image.getAttribute('src');
        if (failed === mcvPlaceholder) return;
        image.src = failed === thumbnail && thumbnail !== front ? front : mcvPlaceholder;
      }}
    />
  );
}
