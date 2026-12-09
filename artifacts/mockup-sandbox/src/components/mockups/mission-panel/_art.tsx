/* Hand-drawn comic SVG spot illustrations, one per mission variant.
   Thick ink outlines, flat fills, Ben-Day dots. No icon-library glyphs. */
import type { ReactNode } from "react";

export type VariantId = "build_your_vault" | "show_off_your_pc" | "power_the_archive" | "start_your_wishlist" | "level_up";

export interface MissionDemo {
  id: VariantId;
  headline: string;
  copy: string;
  cta: string;
  sfx: string;
  /** personality palette: ink accent, paper tint, deep tone */
  a: string;
  b: string;
  deep: string;
  issue: string;
}

export const MISSIONS: MissionDemo[] = [
  { id: "build_your_vault", headline: "Build Your Vault", copy: "Every card you add grows your collection value, earns XP, and helps complete your binders.", cta: "Add Cards", sfx: "KA-CHUNK!", a: "#ef2b2b", b: "#ffd23f", deep: "#3a0a0a", issue: "#1" },
  { id: "show_off_your_pc", headline: "Show Off Your PC", copy: "Build a PC binder of your favorite cards and share it — every view shows off your collection to the community.", cta: "Open PC Binders", sfx: "TA-DA!", a: "#a855f7", b: "#ffe08a", deep: "#1e0b33", issue: "#2" },
  { id: "power_the_archive", headline: "Power the Archive", copy: "Spot a card missing its image? Upload yours to earn XP and help every collector who owns it.", cta: "Browse Cards", sfx: "FLASH!", a: "#22d3ee", b: "#ffffff", deep: "#062430", issue: "#3" },
  { id: "start_your_wishlist", headline: "Start Your Wishlist", copy: "Track the cards you're chasing and get ready for future trades.", cta: "Browse Cards", sfx: "SPOTTED!", a: "#ff4fa3", b: "#9ad8ff", deep: "#120b2e", issue: "#4" },
  { id: "level_up", headline: "Level Up", copy: "You're 668 XP from Level 19. Add cards, earn Super Powers, or contribute images to power up.", cta: "Continue Building", sfx: "WHOOSH!", a: "#fbbf24", b: "#ff7a1a", deep: "#2a1400", issue: "#5" },
];

const INK = "#0b0b0f";

function Dots({ id, color, size = 5, r = 1.2 }: { id: string; color: string; size?: number; r?: number }) {
  return (
    <pattern id={id} width={size} height={size} patternUnits="userSpaceOnUse" patternTransform="rotate(20)">
      <circle cx={size / 2} cy={size / 2} r={r} fill={color} />
    </pattern>
  );
}

function Frame({ children, m, uid }: { children: ReactNode; m: MissionDemo; uid: string }) {
  return (
    <svg viewBox="0 0 120 120" preserveAspectRatio="xMidYMid slice" className="w-full h-full block" aria-hidden="true">
      <defs>
        <Dots id={`d-${uid}`} color={m.a} />
        <Dots id={`dk-${uid}`} color="rgba(0,0,0,0.35)" size={4} r={1} />
      </defs>
      {children}
    </svg>
  );
}

/* 1 — Vault door swinging open, cards bursting out */
function Vault({ m, uid }: { m: MissionDemo; uid: string }) {
  return (
    <Frame m={m} uid={uid}>
      <rect width="120" height="120" fill={m.deep} />
      <rect width="120" height="120" fill={`url(#d-${uid})`} opacity="0.35" />
      {/* burst behind */}
      <polygon points="78,14 86,40 112,30 94,52 118,66 90,68 100,94 78,76 66,100 62,74 40,86 52,62 30,56 56,48 46,24 66,40" fill={m.b} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      {/* vault door */}
      <circle cx="40" cy="66" r="34" fill="#9aa3b2" stroke={INK} strokeWidth="3.5" />
      <circle cx="40" cy="66" r="27" fill="#c9d0db" stroke={INK} strokeWidth="2.5" />
      <circle cx="40" cy="66" r="27" fill={`url(#dk-${uid})`} opacity="0.5" />
      {[0, 60, 120, 180, 240, 300].map((d) => (
        <circle key={d} cx={40 + 30.5 * Math.cos((d * Math.PI) / 180)} cy={66 + 30.5 * Math.sin((d * Math.PI) / 180)} r="2.2" fill={INK} />
      ))}
      <g stroke={INK} strokeWidth="4" strokeLinecap="round">
        <line x1="28" y1="54" x2="52" y2="78" />
        <line x1="52" y1="54" x2="28" y2="78" />
        <line x1="40" y1="49" x2="40" y2="83" />
      </g>
      <circle cx="40" cy="66" r="6" fill={m.a} stroke={INK} strokeWidth="2.5" />
      {/* cards flying out */}
      <g stroke={INK} strokeWidth="2.5" strokeLinejoin="round">
        <rect x="70" y="30" width="22" height="30" rx="2" fill="#fff" transform="rotate(18 81 45)" />
        <rect x="73.5" y="34" width="15" height="17" fill={m.a} transform="rotate(18 81 45)" />
        <rect x="80" y="56" width="22" height="30" rx="2" fill="#fff" transform="rotate(-12 91 71)" />
        <rect x="83.5" y="60" width="15" height="17" fill="#3b82f6" transform="rotate(-12 91 71)" />
      </g>
      <g stroke={INK} strokeWidth="2" strokeLinecap="round">
        <line x1="104" y1="22" x2="112" y2="14" />
        <line x1="108" y1="44" x2="118" y2="42" />
        <line x1="108" y1="92" x2="116" y2="100" />
      </g>
    </Frame>
  );
}

/* 2 — Card on a museum easel under a spotlight cone */
function Showcase({ m, uid }: { m: MissionDemo; uid: string }) {
  return (
    <Frame m={m} uid={uid}>
      <rect width="120" height="120" fill={m.deep} />
      <polygon points="46,0 74,0 104,110 16,110" fill={m.b} opacity="0.85" />
      <polygon points="46,0 74,0 104,110 16,110" fill={`url(#d-${uid})`} opacity="0.5" />
      {/* lamp */}
      <path d="M44 -2 h32 l-4 10 h-24z" fill="#2b2b33" stroke={INK} strokeWidth="2.5" />
      {/* floor */}
      <ellipse cx="60" cy="110" rx="46" ry="7" fill={m.a} stroke={INK} strokeWidth="2.5" />
      {/* easel */}
      <g stroke={INK} strokeWidth="3" strokeLinecap="round">
        <line x1="60" y1="40" x2="42" y2="108" />
        <line x1="60" y1="40" x2="78" y2="108" />
        <line x1="60" y1="40" x2="60" y2="104" />
        <line x1="44" y1="88" x2="76" y2="88" />
      </g>
      {/* card */}
      <g stroke={INK} strokeWidth="3" strokeLinejoin="round">
        <rect x="42" y="30" width="36" height="52" rx="3" fill="#fff" />
        <rect x="46" y="34" width="28" height="34" fill={m.a} />
        <rect x="46" y="72" width="28" height="6" fill="#ffd23f" strokeWidth="2" />
      </g>
      <path d="M52 62 q8 -22 16 0z" fill={INK} opacity="0.75" />
      <circle cx="60" cy="46" r="5" fill={INK} opacity="0.75" />
      {/* sparkles (4-point) */}
      {[[22, 30, 7], [98, 40, 6], [92, 18, 4], [28, 62, 4]].map(([x, y, s], i) => (
        <path key={i} d={`M${x} ${y - s} Q${x} ${y} ${x + s} ${y} Q${x} ${y} ${x} ${y + s} Q${x} ${y} ${x - s} ${y} Q${x} ${y} ${x} ${y - s}z`} fill="#fff" stroke={INK} strokeWidth="1.5" />
      ))}
    </Frame>
  );
}

/* 3 — Vintage flash camera firing at a blank card */
function Archive({ m, uid }: { m: MissionDemo; uid: string }) {
  return (
    <Frame m={m} uid={uid}>
      <rect width="120" height="120" fill={m.deep} />
      <rect width="120" height="120" fill={`url(#d-${uid})`} opacity="0.3" />
      {/* flash burst */}
      <polygon points="28,6 36,26 56,14 46,34 70,36 48,46 60,64 38,54 32,76 26,54 6,62 18,44 0,34 20,30 12,12" fill="#fff" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <polygon points="28,20 32,30 42,26 38,36 48,38 38,42 42,52 32,46 28,56 24,46 14,50 20,40 10,36 20,32 18,22" fill={m.a} />
      {/* camera */}
      <g stroke={INK} strokeWidth="3" strokeLinejoin="round">
        <rect x="14" y="66" width="50" height="34" rx="4" fill="#3a3f4b" />
        <rect x="22" y="58" width="18" height="10" rx="2" fill="#3a3f4b" />
        <circle cx="42" cy="83" r="13" fill="#1a1d24" />
        <circle cx="42" cy="83" r="7" fill={m.a} />
        <rect x="16" y="72" width="8" height="5" fill={m.b} strokeWidth="1.5" />
      </g>
      <circle cx="38" cy="79" r="2.5" fill="#fff" />
      <rect x="14" y="88" width="50" height="12" fill={`url(#dk-${uid})`} />
      {/* blank card with ? being revealed */}
      <g stroke={INK} strokeWidth="3" strokeLinejoin="round" transform="rotate(10 92 62)">
        <rect x="74" y="34" width="36" height="52" rx="3" fill="#fff" />
        <rect x="78" y="38" width="28" height="34" fill="#e5e7eb" strokeDasharray="4 3" strokeWidth="2" />
      </g>
      <text x="92" y="66" textAnchor="middle" fontFamily="Bangers, Impact, sans-serif" fontSize="26" fill={m.a} stroke={INK} strokeWidth="1.5" transform="rotate(10 92 62)">?</text>
      <g stroke={INK} strokeWidth="2" strokeLinecap="round">
        <line x1="66" y1="52" x2="72" y2="50" />
        <line x1="66" y1="62" x2="72" y2="63" />
        <line x1="66" y1="72" x2="71" y2="76" />
      </g>
    </Frame>
  );
}

/* 4 — Spyglass aimed at a card shining like a star in the night sky */
function Wishlist({ m, uid }: { m: MissionDemo; uid: string }) {
  return (
    <Frame m={m} uid={uid}>
      <rect width="120" height="120" fill={m.deep} />
      <rect width="120" height="120" fill={`url(#d-${uid})`} opacity="0.2" />
      {[[14, 16], [40, 10], [56, 30], [10, 46], [102, 70], [86, 96], [30, 34]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 2 ? 1.2 : 1.8} fill="#fff" />
      ))}
      {/* star-card glow */}
      <circle cx="88" cy="30" r="24" fill={m.b} opacity="0.25" />
      <circle cx="88" cy="30" r="16" fill={m.b} opacity="0.35" />
      <g stroke={INK} strokeWidth="2.5" strokeLinejoin="round" transform="rotate(-10 88 30)">
        <rect x="76" y="12" width="24" height="34" rx="2" fill="#fff" />
        <rect x="79" y="15" width="18" height="20" fill={m.a} />
      </g>
      <path d="M88 2 v6 M88 52 v6 M60 30 h6 M110 30 h6" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      {/* sight line */}
      <path d="M44 74 L80 40" stroke={m.b} strokeWidth="2" strokeDasharray="3 4" />
      {/* spyglass */}
      <g stroke={INK} strokeWidth="3" strokeLinejoin="round" transform="rotate(-42 34 86)">
        <rect x="4" y="78" width="22" height="16" rx="2" fill="#7c4a1e" />
        <rect x="24" y="76" width="22" height="20" rx="2" fill="#c98a3d" />
        <rect x="44" y="73" width="20" height="26" rx="2" fill="#e5b45f" />
        <rect x="44" y="73" width="20" height="26" fill={`url(#dk-${uid})`} opacity="0.5" />
        <ellipse cx="64" cy="86" rx="4" ry="13" fill={m.b} />
      </g>
      {/* hill */}
      <path d="M0 108 Q40 92 80 104 T120 100 V120 H0z" fill="#0a0716" stroke={INK} strokeWidth="2.5" />
    </Frame>
  );
}

/* 5 — Comic rocket blasting off with smoke puffs */
function LevelUp({ m, uid }: { m: MissionDemo; uid: string }) {
  return (
    <Frame m={m} uid={uid}>
      <rect width="120" height="120" fill={m.deep} />
      {/* sunburst rays */}
      {Array.from({ length: 12 }).map((_, i) => {
        const a1 = (i * 30 * Math.PI) / 180, a2 = ((i * 30 + 14) * Math.PI) / 180;
        return <polygon key={i} points={`66,48 ${66 + 110 * Math.cos(a1)},${48 + 110 * Math.sin(a1)} ${66 + 110 * Math.cos(a2)},${48 + 110 * Math.sin(a2)}`} fill={m.a} opacity="0.22" />;
      })}
      <rect width="120" height="120" fill={`url(#d-${uid})`} opacity="0.25" />
      {/* exhaust */}
      <path d="M44 74 L18 104 L30 98 L22 116 L40 96 L52 82z" fill={m.b} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M44 78 L30 96 L42 88z" fill="#ffe08a" />
      {/* smoke puffs */}
      {[[14, 104, 10], [30, 112, 9], [6, 90, 7], [46, 114, 7]].map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill="#e5e7eb" stroke={INK} strokeWidth="2.5" />
      ))}
      {/* rocket body */}
      <g transform="rotate(42 70 48)" stroke={INK} strokeWidth="3" strokeLinejoin="round">
        <path d="M70 6 C84 20 86 52 82 74 H58 C54 52 56 20 70 6z" fill="#f4f4f5" />
        <path d="M70 6 C76 12 80 20 81 28 H59 C60 20 64 12 70 6z" fill={m.b} />
        <circle cx="70" cy="44" r="8" fill="#60a5fa" />
        <circle cx="70" cy="44" r="8" fill={`url(#dk-${uid})`} opacity="0.4" />
        <path d="M58 60 L46 78 L58 74z" fill={m.b} />
        <path d="M82 60 L94 78 L82 74z" fill={m.b} />
        <rect x="62" y="74" width="16" height="6" fill="#52525b" />
      </g>
      <g stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity="0.9">
        <line x1="96" y1="12" x2="106" y2="4" />
        <line x1="104" y1="30" x2="116" y2="26" />
      </g>
    </Frame>
  );
}

export function MissionArt({ m, uid }: { m: MissionDemo; uid: string }) {
  switch (m.id) {
    case "build_your_vault": return <Vault m={m} uid={uid} />;
    case "show_off_your_pc": return <Showcase m={m} uid={uid} />;
    case "power_the_archive": return <Archive m={m} uid={uid} />;
    case "start_your_wishlist": return <Wishlist m={m} uid={uid} />;
    case "level_up": return <LevelUp m={m} uid={uid} />;
  }
}

/** Shows a concept at desktop dashboard width (left) and a phone column (right). */
export function ConceptBoard({ title, note, Panel }: { title: string; note: string; Panel: (p: { m: MissionDemo; compact?: boolean }) => JSX.Element }) {
  return (
    <div className="min-h-screen p-8" style={{ background: "#0b0b0f", fontFamily: "Inter, sans-serif" }}>
      <div className="mb-6">
        <div style={{ fontFamily: "'Bebas Neue', Impact, sans-serif", fontSize: 34, color: "#fff", letterSpacing: "0.03em" }}>{title}</div>
        <div className="text-sm" style={{ color: "rgba(255,255,255,0.6)", maxWidth: 820 }}>{note}</div>
      </div>
      <div className="flex gap-10 items-start">
        <div className="flex flex-col gap-5" style={{ width: 820 }}>
          <div className="text-xs uppercase tracking-[0.14em]" style={{ color: "rgba(255,255,255,0.45)" }}>Desktop · all five missions</div>
          {MISSIONS.map((m) => <Panel key={m.id} m={m} />)}
        </div>
        <div className="flex flex-col gap-5" style={{ width: 370 }}>
          <div className="text-xs uppercase tracking-[0.14em]" style={{ color: "rgba(255,255,255,0.45)" }}>Phone · 370px content width</div>
          {MISSIONS.map((m) => <Panel key={m.id} m={m} compact />)}
        </div>
      </div>
    </div>
  );
}
