import { Award } from "lucide-react";
import BadgeIcon from "@/components/profile/BadgeIcon";
import { accentStyle, type CcAccent } from "@/components/command-center/primitives";
import { usePreviewGrid } from "@/components/command-center/preview-grid";
import { ShowroomEmpty, ShowroomSection } from "./Section";

export interface ShowroomBadge {
  id: number;
  badgeId: number;
  earnedAt: string;
  badge?: { id: number; name: string; description: string; iconUrl?: string; category: string; rarity: string; points: number };
  name?: string;
  description?: string;
  category?: string;
  rarity?: string;
  points?: number;
  iconUrl?: string;
}

// Frame accent only — the badge artwork itself is never recoloured.
const RARITY_ACCENT: Record<string, CcAccent> = {
  bronze: "gold", silver: "cyan", gold: "gold", platinum: "violet", special: "pink",
};

export function badgeFields(b: ShowroomBadge) {
  return {
    name: b.badge?.name ?? b.name ?? "Badge",
    description: b.badge?.description ?? b.description ?? "",
    rarity: (b.badge?.rarity ?? b.rarity ?? "bronze").toLowerCase(),
    iconUrl: b.badge?.iconUrl ?? b.iconUrl,
    points: b.badge?.points ?? b.points ?? 0,
  };
}

export const BADGE_GRID = { minItem: 104, gap: 10, rows: 2, minCols: 3, maxCols: 10 } as const;

export function BadgeTile({ badge, onClick, showDate = false }: { badge: ShowroomBadge; onClick: () => void; showDate?: boolean }) {
  const f = badgeFields(badge);
  return (
    <button
      type="button"
      onClick={onClick}
      className="cc-panel cc-panel--quiet cc-panel--sm cc-badge-tile cc-focus"
      style={accentStyle(RARITY_ACCENT[f.rarity] ?? "gold")}
      data-testid={`badge-item-${badge.id}`}
      aria-label={`${f.name}, ${f.rarity} super power`}
    >
      <BadgeIcon name={f.name} iconUrl={f.iconUrl} rarity={f.rarity} size="lg" glow />
      <span className="cc-badge-tile__name">{f.name}</span>
      <span className="cc-badge-tile__meta">
        {f.rarity}
        {f.points > 0 ? ` · +${f.points} XP` : ""}
      </span>
      {showDate && badge.earnedAt && (
        <span className="text-[0.62rem] text-white/65 -mt-1">{new Date(badge.earnedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
      )}
    </button>
  );
}

/** Overview preview: complete rows of the most recently listed super powers. */
export function SuperPowersPreview({ badges, onSelect, onViewAll }: { badges: ShowroomBadge[]; onSelect: (b: ShowroomBadge) => void; onViewAll: () => void }) {
  const grid = usePreviewGrid(badges.length, BADGE_GRID);
  return (
    <ShowroomSection title="Recent Super Powers" sub={`${badges.length.toLocaleString()} earned`} onViewAll={onViewAll} testId="section-super-powers">
      <div ref={grid.ref} style={grid.style} data-testid="super-powers-preview" data-cols={grid.cols}>
        {badges.slice(0, grid.count).map((b) => <BadgeTile key={b.id} badge={b} onClick={() => onSelect(b)} />)}
      </div>
    </ShowroomSection>
  );
}

/** Full list (Badges tab): every earned badge, auto-filled grid. */
export function SuperPowersAll({ badges, loading, onSelect, emptySub }: { badges: ShowroomBadge[]; loading: boolean; onSelect: (b: ShowroomBadge) => void; emptySub: string }) {
  if (loading) {
    return (
      <div className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))" }} aria-busy="true">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="cc-panel cc-panel--quiet cc-panel--sm h-40 animate-pulse" />)}
      </div>
    );
  }
  if (badges.length === 0) {
    return <div className="cc-panel cc-panel--quiet"><ShowroomEmpty icon={<Award className="w-12 h-12" />} title="No super powers earned yet." sub={emptySub} /></div>;
  }
  return (
    <div className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))" }} data-testid="super-powers-all">
      {badges.map((b) => <BadgeTile key={b.id} badge={b} onClick={() => onSelect(b)} showDate />)}
    </div>
  );
}
