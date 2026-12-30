import { CardThumbnail } from "@/components/cards/card-thumbnail";

export function SearchCardImage({ src, alt }: { src?: string | null; alt: string }) {
  return <CardThumbnail size="large" src={src} alt={alt} className="w-full h-full object-contain" />;
}
