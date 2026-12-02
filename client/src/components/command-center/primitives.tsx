import type { CSSProperties, ReactNode } from "react";

/** Accent presets for the Command Center visual language. */
export const CC_ACCENTS = {
  red: { color: "var(--cc-red)", rgb: "var(--cc-red-rgb)" },
  cyan: { color: "var(--cc-cyan)", rgb: "var(--cc-cyan-rgb)" },
  pink: { color: "var(--cc-pink)", rgb: "var(--cc-pink-rgb)" },
  violet: { color: "var(--cc-violet)", rgb: "var(--cc-violet-rgb)" },
  gold: { color: "var(--cc-gold)", rgb: "var(--cc-gold-rgb)" },
} as const;
export type CcAccent = keyof typeof CC_ACCENTS;

export function accentStyle(accent: CcAccent, extra?: CSSProperties): CSSProperties {
  return {
    ["--cc-accent" as any]: CC_ACCENTS[accent].color,
    ["--cc-accent-rgb" as any]: CC_ACCENTS[accent].rgb,
    ...extra,
  };
}

/** Comic section heading: red slashes, skewed title, trailing rule. */
export function CcHeading({ children, sub, as: Tag = "h3", testId }: { children: ReactNode; sub?: ReactNode; as?: "h2" | "h3"; testId?: string }) {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <Tag className="cc-heading flex-1 min-w-0" data-testid={testId}>
        <span className="cc-heading__slash" aria-hidden="true"><i /><i /><i /></span>
        <span className="cc-heading__text">{children}</span>
        {sub ? <span className="cc-heading__sub hidden sm:inline truncate">{sub}</span> : null}
        <span className="cc-heading__rule" aria-hidden="true" />
      </Tag>
    </div>
  );
}

/** Hexagonal, illuminated icon well. */
export function CcHex({ accent, size, children }: { accent: CcAccent; size?: number; children: ReactNode }) {
  return (
    <span className="cc-hex" style={accentStyle(accent, size ? { ["--s" as any]: `${size}px` } : undefined)} aria-hidden="true">
      {children}
    </span>
  );
}

/** Low-detail laurel used either side of the level shield. */
export function CcLaurel({ side }: { side: "l" | "r" }) {
  return (
    <svg className={`cc-laurel cc-laurel--${side}`} viewBox="0 0 22 34" fill="currentColor" aria-hidden="true">
      <path d="M18 33 C8 28 3 19 4 6" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M4 8 C1 6 1 2 3 0 C6 3 6 6 4 8Z" />
      <path d="M4 14 C0 13 -1 9 0 6 C4 8 5 11 4 14Z" />
      <path d="M6 20 C2 20 0 17 0 13 C4 14 6 17 6 20Z" />
      <path d="M9 25 C5 26 2 24 1 20 C5 20 8 22 9 25Z" />
      <path d="M13 29 C9 31 6 30 4 27 C8 26 11 27 13 29Z" />
      <path d="M8 18 C9 14 12 12 15 12 C14 16 11 18 8 18Z" />
      <path d="M11 24 C12 20 15 18 18 19 C17 22 14 24 11 24Z" />
    </svg>
  );
}

/** Thin skyline silhouette for decorative panel backgrounds. */
export function CcSkyline({ className = "cc-skyline" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 420 80" preserveAspectRatio="xMaxYMax slice" fill="currentColor" aria-hidden="true">
      <path d="M0 80V60h14V48h10v12h8V38h12v22h6V52h10v-20h4v-8h4v8h4v20h10V44h14v36h6V30h8V18h4v12h8v50h8V50h12v-8h10v38h6V36h6V24h3V12h2v12h3v12h6v44h10V46h14v34h8V56h10V40h12v40h8V28h10v-6h6v6h8v52h6V48h14v32h8V58h10V42h8v-8h4v8h6v38h10V52h12v28h8V34h10v46h12V54h14v26Z" />
    </svg>
  );
}
