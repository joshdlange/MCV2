import { Layers, DollarSign, Heart, Repeat2, Image as ImageIcon } from "lucide-react";
import { ComicBolt } from "@/components/ui/comic-bolt";
import { accentStyle, CcHeading, CcHex, type CcAccent } from "@/components/command-center/primitives";

export interface SnapshotTile {
  key: "cards" | "value" | "wishlist" | "trade" | "powers" | "images";
  label: string;
  value: string;
  aria: string;
  tooltip: string;
  onClick?: () => void;
}

const META: Record<SnapshotTile["key"], { accent: CcAccent; icon: any; fill: boolean }> = {
  cards: { accent: "red", icon: Layers, fill: false },
  value: { accent: "cyan", icon: DollarSign, fill: false },
  wishlist: { accent: "pink", icon: Heart, fill: true },
  trade: { accent: "gold", icon: Repeat2, fill: false },
  powers: { accent: "violet", icon: ComicBolt, fill: true },
  images: { accent: "green", icon: ImageIcon, fill: false },
};

export function formatCount(n: number) {
  if (!Number.isFinite(n)) return "—";
  return n >= 100_000 ? `${(n / 1000).toFixed(0)}K` : n >= 10_000 ? `${(n / 1000).toFixed(1)}K` : n.toLocaleString();
}

export function formatUsdCompact(v: number) {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `$${(v / 1000).toFixed(1)}K`;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

/**
 * Collector Snapshot: one row of dashboard stat panels replacing the old red
 * pill strip AND the duplicate "Collector Stats" card. Followers/Following/
 * Friends live in the identity header; Level lives in Collector Progress.
 * 6 tiles (value permitted) or 5 tiles; 3-up on phones, 2-up below 360px,
 * single row on wide desktop.
 */
export function ProfileSnapshot({ tiles }: { tiles: SnapshotTile[] }) {
  return (
    <section className="space-y-3" aria-label="Collector Snapshot">
      <CcHeading testId="text-snapshot-heading">Collector Snapshot</CcHeading>
      <div className="cc-snapshot" data-count={tiles.length} style={{ ["--n" as any]: tiles.length }}>
        {tiles.map((t, i) => {
          const m = META[t.key];
          const Icon = m.icon;
          const Tag = t.onClick ? "button" : "div";
          return (
            <Tag
              key={t.key}
              {...(t.onClick ? { type: "button" as const, onClick: t.onClick } : {})}
              className={`cc-panel cc-stat cc-stat--stack cc-enter-rise${t.onClick ? " cc-focus" : " cursor-default"}`}
              style={accentStyle(m.accent, { ["--cc-i" as any]: i })}
              aria-label={`${t.label}: ${t.aria}. ${t.tooltip}.`}
              title={t.tooltip}
              data-testid={`stat-${t.key}`}
            >
              <span className="cc-sheen" aria-hidden="true" />
              <CcHex accent={m.accent}>
                {t.key === "powers" ? (
                  <Icon className="w-5 h-5 sm:w-6 sm:h-6" outlined={false} />
                ) : (
                  <Icon className="w-5 h-5 sm:w-[22px] sm:h-[22px]" strokeWidth={2.25} fill={m.fill ? "currentColor" : "none"} />
                )}
              </CcHex>
              <span className="cc-stat__body relative min-w-0 flex flex-col">
                <span className="cc-num cc-stat__value" data-testid={`text-stat-${t.key}`}>{t.value}</span>
                <span className="cc-stat__label">
                  {t.label}
                  {t.key === "value" && <span className="cc-stat__unit">USD</span>}
                </span>
              </span>
            </Tag>
          );
        })}
      </div>
    </section>
  );
}
