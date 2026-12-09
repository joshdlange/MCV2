import "./_group.css";
import { ConceptBoard, MissionArt, type MissionDemo } from "./_art";

/* Concept A — "Splash Panel": a printed comic panel. Black gutter, white keyline,
   art in a slanted inset panel, yellow narrator caption, text-link CTA. */
function Panel({ m, compact }: { m: MissionDemo; compact?: boolean }) {
  const art = compact ? 96 : 150;
  return (
    <section style={{ background: "#fff", padding: 3, boxShadow: `6px 6px 0 ${m.a}` }}>
      <div className="relative flex items-stretch overflow-hidden" style={{ background: "#121217", border: "3px solid #0b0b0f", minHeight: compact ? 120 : 132 }}>
        {/* slanted art panel */}
        <div className="relative shrink-0" style={{ width: art + (compact ? 10 : 24), clipPath: `polygon(0 0, 100% 0, calc(100% - ${compact ? 12 : 22}px) 100%, 0 100%)`, background: "#fff" }}>
          <div className="absolute" style={{ inset: "0 3px 0 0", clipPath: `polygon(0 0, 100% 0, calc(100% - ${compact ? 12 : 22}px) 100%, 0 100%)` }}>
            <MissionArt m={m} uid={`a-${m.id}-${compact ? "c" : "d"}`} />
          </div>
          {!compact && (
            <span className="mp-bangers absolute" style={{ left: 8, bottom: 6, fontSize: 18, color: m.b, WebkitTextStroke: "1px #0b0b0f", textShadow: "2px 2px 0 #0b0b0f", transform: "rotate(-8deg)" }}>{m.sfx}</span>
          )}
        </div>
        {/* halftone wash on the text side */}
        <div className="absolute inset-0 pointer-events-none" style={{ backgroundImage: `radial-gradient(${m.a}33 1px, transparent 1.5px)`, backgroundSize: "6px 6px", maskImage: "linear-gradient(270deg, #000 0%, transparent 55%)", WebkitMaskImage: "linear-gradient(270deg, #000 0%, transparent 55%)" }} />
        <div className="relative flex-1 min-w-0" style={{ padding: compact ? "10px 12px 4px 6px" : "14px 22px 6px 10px" }}>
          <span className="inline-block" style={{ background: "#ffd23f", color: "#0b0b0f", border: "2px solid #0b0b0f", padding: "1px 8px", fontSize: compact ? 10 : 11, fontWeight: 800, letterSpacing: "0.12em", textTransform: "uppercase", transform: "skewX(-8deg)" }}>
            Today's Mission
          </span>
          <h3 className="mp-bangers" style={{ fontSize: compact ? 26 : 34, lineHeight: 1, color: "#fff", marginTop: 6, textShadow: `3px 3px 0 ${m.a}, 4px 4px 0 #0b0b0f` }}>{m.headline}</h3>
          <p style={{ color: "rgba(255,255,255,0.78)", fontSize: compact ? 13 : 14, lineHeight: 1.35, marginTop: 6, maxWidth: 520 }}>{m.copy}</p>
          <button className="mp-link" style={{ color: m.a }}><u>{m.cta}</u><span aria-hidden>►</span></button>
        </div>
      </div>
    </section>
  );
}

export function SplashPanel() {
  return <ConceptBoard title="A · Splash Panel" note="A printed comic panel dropped into the dashboard: white keyline, offset colour shadow, the illustration in a slanted inset panel with a sound effect, and a yellow narrator caption. The CTA is an underlined text link." Panel={Panel} />;
}
