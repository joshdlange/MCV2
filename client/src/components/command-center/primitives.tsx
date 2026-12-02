import type { CSSProperties, ReactNode } from "react";

/** Accent presets for the Command Center visual language. */
export const CC_ACCENTS = {
  red: { color: "var(--cc-red)", rgb: "var(--cc-red-rgb)" },
  cyan: { color: "var(--cc-cyan)", rgb: "var(--cc-cyan-rgb)" },
  pink: { color: "var(--cc-pink)", rgb: "var(--cc-pink-rgb)" },
  violet: { color: "var(--cc-violet)", rgb: "var(--cc-violet-rgb)" },
  gold: { color: "var(--cc-gold)", rgb: "var(--cc-gold-rgb)" },
  green: { color: "var(--cc-green)", rgb: "var(--cc-green-rgb)" },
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
        {sub ? <span className="cc-heading__sub hidden sm:inline min-w-0">{sub}</span> : null}
        <span className="cc-heading__rule" aria-hidden="true" />
      </Tag>
    </div>
  );
}

/** Hexagonal, illuminated icon well. */
export function CcHex({ accent, size, children }: { accent: CcAccent; size?: number; children: ReactNode }) {
  return (
    <span className="cc-hexwrap" style={accentStyle(accent)} aria-hidden="true">
      <span className="cc-hex" style={size ? { ["--s" as any]: `${size}px` } : undefined}>
        {children}
      </span>
    </span>
  );
}

/** Gold laurel branch used either side of the level shield. */
export function CcLaurel({ side }: { side: "l" | "r" }) {
  const id = `cc-laurel-gold-${side}`;
  return (
    <svg className={`cc-laurel cc-laurel--${side}`} viewBox="0 0 24 40" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff3b0" />
          <stop offset="0.45" stopColor="#fbbf24" />
          <stop offset="1" stopColor="#92400e" />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`} stroke="rgba(60,30,0,0.55)" strokeWidth="0.5">
        <path d="M20 39 C9 34 3 24 4.5 7" fill="none" stroke={`url(#${id})`} strokeWidth="1.8" strokeLinecap="round" />
        <path d="M4.6 8.5 C1.6 6.6 1.4 2.6 3.4 0.4 C6.4 3 6.6 6.4 4.6 8.5Z" />
        <path d="M4.2 14.6 C0.6 13.6 -0.4 9.6 0.6 6.8 C4.2 8.4 5.4 11.6 4.2 14.6Z" />
        <path d="M5.2 20.8 C1.4 20.6 -0.6 17.2 -0.2 13.8 C3.6 14.6 5.6 17.6 5.2 20.8Z" />
        <path d="M7.6 26.6 C3.8 27.2 1 24.8 0.2 21.4 C4 21.4 6.8 23.6 7.6 26.6Z" />
        <path d="M11.4 31.6 C7.6 33 4.4 31.4 2.8 28.2 C6.6 27.6 9.8 29 11.4 31.6Z" />
        <path d="M15.8 35.6 C12.4 37.6 8.8 36.8 6.8 34 C10.4 32.8 13.8 33.4 15.8 35.6Z" />
        <path d="M6.6 12.4 C7 8.6 9.4 6.4 12.4 6 C12.2 9.6 9.8 12 6.6 12.4Z" />
        <path d="M7.8 18.8 C8.6 15 11.4 13 14.4 13 C13.8 16.6 11 18.8 7.8 18.8Z" />
        <path d="M10.4 24.8 C11.6 21.2 14.6 19.6 17.6 20 C16.6 23.4 13.6 25.2 10.4 24.8Z" />
        <path d="M14.2 30 C15.8 26.8 19 25.6 21.8 26.4 C20.4 29.6 17.2 30.8 14.2 30Z" />
      </g>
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
