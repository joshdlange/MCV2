import { Award } from "lucide-react";
import { useState } from "react";

// Some legacy files have a printed mat around the medallion. Crop only
// those assets, after object-cover has centered the square in the frame.
const insetScale: Record<string, number> = {
  "keeping-score": 1.21,
  rookie: 1.27,
  "7-day-streak": 1.47,
  "first-listing": 1.32,
  "first-sale": 1.45,
  historian: 1.24,
  "night-owl": 1.12,
  setcompletor: 1.13,
  "social-butterfly": 1.12,
  "spiderman-day": 1.09,
  "squad-assembled": 1.12,
};

export function FeedBadgeArt({
  src,
  name,
}: {
  src?: string | null;
  name?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const key =
    src
      ?.split(/[?#]/)[0]
      .split("/")
      .pop()
      ?.replace(/\.\w+$/, "") ?? "";
  return (
    <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full">
      {src && failed !== src ? (
        <img
          src={src}
          loading="lazy"
          alt={name || "Badge"}
          className="block h-full w-full object-cover object-center"
          style={{ transform: `scale(${insetScale[key] ?? 1})` }}
          onError={() => setFailed(src)}
        />
      ) : (
        <Award className="h-4 w-4 text-white/90" />
      )}
    </span>
  );
}
