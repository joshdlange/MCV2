import "./_group.css";
import { ConceptBoard, MissionArt, type MissionDemo } from "./_art";

/* Concept C — "Cover Corner": a vintage comic-cover strip. Masthead band with the
   day's issue number, art in the classic corner box, big cover-line headline. */
function Panel({ m, compact }: { m: MissionDemo; compact?: boolean }) {
  const art = compact ? 86 : 118;
  const ink = m.id === "power_the_archive" ? "#0b0b0f" : "#0b0b0f";
  return (
    <section style={{ border: "3px solid #0b0b0f", background: m.deep, boxShadow: "0 0 0 1px rgba(255,255,255,0.12)" }}>
      {/* masthead */}
      <div className="flex items-center justify-between" style={{ background: m.a, color: ink, padding: compact ? "3px 8px" : "4px 12px", borderBottom: "3px solid #0b0b0f" }}>
        <span className="mp-bebas" style={{ fontSize: compact ? 15 : 18 }}>MCV Missions</span>
        <span style={{ fontSize: compact ? 9 : 10, fontWeight: 800, letterSpacing: "0.14em", textTransform: "uppercase" }}>Today · Issue {m.issue}</span>
      </div>
      <div className="relative flex" style={{ gap: compact ? 10 : 18, padding: compact ? 8 : 12 }}>
        <div className="absolute inset-0 pointer-events-none" style={{ backgroundImage: `radial-gradient(${m.a}40 1.1px, transparent 1.6px)`, backgroundSize: "7px 7px", maskImage: "linear-gradient(90deg, transparent 20%, #000 100%)", WebkitMaskImage: "linear-gradient(90deg, transparent 20%, #000 100%)" }} />
        <div className="relative shrink-0" style={{ width: art, height: art, border: "3px solid #0b0b0f", outline: `2px solid ${m.b}`, outlineOffset: -6 }}>
          <MissionArt m={m} uid={`c-${m.id}-${compact ? "c" : "d"}`} />
        </div>
        <div className="relative flex-1 min-w-0 flex flex-col">
          <h3 className="mp-bebas" style={{ fontSize: compact ? 30 : 42, lineHeight: 0.92, color: "#fff", transform: "skewX(-6deg)", transformOrigin: "left", textShadow: `3px 3px 0 #0b0b0f` }}>
            {m.headline}
          </h3>
          <span className="mp-bangers" style={{ fontSize: compact ? 13 : 15, color: m.b, marginTop: 2, WebkitTextStroke: "0.4px #0b0b0f" }}>{m.sfx}</span>
          <p style={{ color: "rgba(255,255,255,0.78)", fontSize: compact ? 12.5 : 14, lineHeight: 1.35, marginTop: 4, maxWidth: 540 }}>{m.copy}</p>
          <button className="mp-link self-start" style={{ color: "#fff", whiteSpace: "nowrap" }}>{!compact && <span style={{ color: m.a }}>Turn the page:</span>} <u style={{ backgroundImage: `linear-gradient(${m.a}, ${m.a})` }}>{m.cta}</u> <span aria-hidden style={{ color: m.a }}>»</span></button>
        </div>
      </div>
    </section>
  );
}

export function CoverCorner() {
  return <ConceptBoard title="C · Cover Corner" note="Styled like a vintage comic cover: a coloured masthead band naming today's issue, the illustration in the classic corner box, and the mission as a big cover line. Each mission changes the masthead colour, so the five days look like five different issues." Panel={Panel} />;
}
