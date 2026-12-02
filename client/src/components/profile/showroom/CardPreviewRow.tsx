import { usePreviewGrid } from "@/components/command-center/preview-grid";
import { ShowcaseCard } from "./ShowcaseCard";
import { showcaseMinItem } from "./TopCardsPreview";

export interface PreviewCard { key: string | number; imageUrl?: string | null; name: string; sub?: string; price?: string; corner?: React.ReactNode }

export const CARD_ROW_GRID = { minItem: showcaseMinItem, gap: 10, rows: 1, minCols: 2, maxCols: 8 } as const;

/** One complete row of real cards (Trade Block / Wishlist previews on Overview). */
export function CardPreviewRow({ cards, testId }: { cards: PreviewCard[]; testId?: string }) {
  const grid = usePreviewGrid(cards.length, CARD_ROW_GRID);
  return (
    <div ref={grid.ref} style={grid.style} data-testid={testId} data-cols={grid.cols}>
      {cards.slice(0, grid.count).map((c) => (
        <ShowcaseCard key={c.key} imageUrl={c.imageUrl} name={c.name} sub={c.sub} price={c.price} corner={c.corner} />
      ))}
    </div>
  );
}
