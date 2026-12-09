import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ArrowRight } from "lucide-react";
import { optimizedImageUrl } from "@/lib/utils";

/**
 * Vault Intel — one personalized, factual insight about the collector's own
 * vault, with discreet manual browsing. Presentational only: the caller
 * supplies eligible insights (already ordered with today's featured one first)
 * and receives analytics callbacks. No timers, no auto-advance, no animation.
 * Every insight is laid out in the same grid cell, so the panel keeps the
 * height of its tallest insight and never jumps while browsing.
 */
export type VaultIntelType =
  | "set_completion"
  | "valuable_card"
  | "rare_owned"
  | "missing_images"
  | "milestone"
  | "new_catalog_cards"
  | "latest_addition";

export type VaultIntelInsight = {
  /** Stable key, e.g. "set_completion:2576"; used for analytics and de-duplication. */
  key: string;
  type: VaultIntelType;
  /** Short category shown beside the section label. */
  kind: string;
  headline: string;
  detail: string;
  /** Qualifier shown in smaller text, e.g. price-estimate or MCV-only ownership wording. */
  note?: string;
  images?: Array<{ src: string; alt: string }>;
  /** Used as the visual when no card image applies. */
  stat?: { value: string; caption: string };
  progress?: { owned: number; total: number };
  /** Navigates to `href`, or opens the card's details when `cardId` is set. */
  action: { label: string; href?: string; cardId?: number };
};

type Props = {
  insights: VaultIntelInsight[];
  onImpression?: (insight: VaultIntelInsight, source: "featured" | "browse") => void;
  onBrowse?: (insight: VaultIntelInsight, direction: "prev" | "next") => void;
  onAction?: (insight: VaultIntelInsight) => void;
};

function Visual({ insight }: { insight: VaultIntelInsight }) {
  const images = (insight.images ?? []).slice(0, 3);
  if (images.length > 0) {
    return (
      <div className={`cc-intel__cards${images.length > 1 ? " is-fan" : ""}`} data-count={images.length} aria-hidden="true">
        {images.map((img, i) => (
          <img key={img.src} src={optimizedImageUrl(img.src, 160)} alt="" loading="lazy" decoding="async" style={{ ["--i" as any]: i }} />
        ))}
      </div>
    );
  }
  if (insight.stat) {
    return (
      <div className="cc-intel__stat" aria-hidden="true">
        <span className="cc-intel__stat-value">{insight.stat.value}</span>
        <span className="cc-intel__stat-caption">{insight.stat.caption}</span>
      </div>
    );
  }
  return null;
}

function InsightBody({ insight, active, onAction }: { insight: VaultIntelInsight; active: boolean; onAction?: (insight: VaultIntelInsight) => void }) {
  const pct = insight.progress ? Math.min(100, (insight.progress.owned / Math.max(1, insight.progress.total)) * 100) : null;
  return (
    <div
      className="cc-intel__body"
      data-active={active || undefined}
      aria-hidden={active ? undefined : true}
      {...(active ? {} : { inert: "" })}
      data-testid={active ? "vault-intel-active" : undefined}
    >
      <Visual insight={insight} />
      <div className="cc-intel__text">
        <p className="cc-intel__headline" data-testid={active ? "text-intel-headline" : undefined}>{insight.headline}</p>
        <p className="cc-intel__detail">{insight.detail}</p>
        {pct !== null && (
          <div className="cc-intel__progress" role="img" aria-label={`${insight.progress!.owned} of ${insight.progress!.total}`}>
            <span style={{ width: `${pct}%` }} />
          </div>
        )}
        {insight.note && <p className="cc-intel__note">{insight.note}</p>}
      </div>
      <a
        href={insight.action.href ?? "#"}
        className="cc-intel__action cc-focus"
        tabIndex={active ? undefined : -1}
        onClick={(e) => { e.preventDefault(); onAction?.(insight); }}
        data-testid={active ? "link-intel-action" : undefined}
      >
        {insight.action.label}
        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}

export function VaultIntel({ insights, onImpression, onBrowse, onAction }: Props) {
  const [rawIndex, setIndex] = useState(0);
  const [browsed, setBrowsed] = useState(false);
  const seen = useRef(new Set<string>());
  const index = rawIndex < insights.length ? rawIndex : 0;
  const insight = insights[index];

  useEffect(() => {
    if (!insight || seen.current.has(insight.key)) return;
    seen.current.add(insight.key);
    onImpression?.(insight, index === 0 && seen.current.size === 1 ? "featured" : "browse");
  }, [insight?.key]);

  if (!insight) return null;
  const many = insights.length > 1;
  const step = (direction: "prev" | "next") => {
    const next = (index + (direction === "next" ? 1 : -1) + insights.length) % insights.length;
    onBrowse?.(insights[next], direction);
    setIndex(next);
    setBrowsed(true);
  };
  return (
    <section className="cc-intel" aria-labelledby="vault-intel-label" data-testid="vault-intel" data-insight={insight.type}>
      <header className="cc-intel__head">
        <h3 id="vault-intel-label" className="cc-intel__label">Vault Intel</h3>
        <span className="cc-intel__kind" data-testid="text-intel-kind">{insight.kind}</span>
        {many && (
          <nav className="cc-intel__nav" aria-label="Browse Vault Intel">
            <button type="button" className="cc-intel__navbtn cc-focus" onClick={() => step("prev")} aria-label="Previous insight" data-testid="button-intel-prev">
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="cc-intel__count" aria-hidden="true">{index + 1} / {insights.length}</span>
            <button type="button" className="cc-intel__navbtn cc-focus" onClick={() => step("next")} aria-label="Next insight" data-testid="button-intel-next">
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </nav>
        )}
      </header>

      <div className="cc-intel__stage">
        {insights.map((item, i) => (
          <InsightBody key={item.key} insight={item} active={i === index} onAction={onAction} />
        ))}
      </div>
      <p className="sr-only" aria-live="polite">{browsed ? `${index + 1} of ${insights.length}: ${insight.headline}` : ""}</p>
    </section>
  );
}
