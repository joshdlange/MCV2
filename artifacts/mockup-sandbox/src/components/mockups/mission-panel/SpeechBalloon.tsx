import "./_group.css";
import { ConceptBoard, MissionArt, type MissionDemo } from "./_art";

/* Concept B — "Speech Balloon": the illustration is a round spot panel with a
   big sound effect; the mission is spoken in a newsprint balloon pointing at it. */
function Panel({ m, compact }: { m: MissionDemo; compact?: boolean }) {
  const art = compact ? 92 : 128;
  return (
    <section className="relative flex items-center" style={{ gap: compact ? 14 : 22, padding: compact ? "6px 0" : "8px 0" }}>
      <div className="relative shrink-0" style={{ width: art, height: art }}>
        <div className="absolute inset-0 overflow-hidden" style={{ borderRadius: "50%", border: "4px solid #0b0b0f", boxShadow: `0 0 0 3px ${m.a}` }}>
          <MissionArt m={m} uid={`b-${m.id}-${compact ? "c" : "d"}`} />
        </div>
        <span className="mp-bangers absolute whitespace-nowrap" style={{ left: "50%", bottom: compact ? -10 : -12, transform: "translateX(-50%) rotate(-6deg)", fontSize: compact ? 15 : 20, color: m.b, WebkitTextStroke: "1.2px #0b0b0f", textShadow: "2px 2px 0 #0b0b0f", padding: "0 4px" }}>{m.sfx}</span>
      </div>
      <div className="relative flex-1 min-w-0" style={{ background: "#fbf6e9", color: "#141018", border: "3px solid #0b0b0f", borderRadius: compact ? 18 : 26, padding: compact ? "10px 14px 2px" : "14px 22px 4px", boxShadow: `5px 5px 0 ${m.a}` }}>
        {/* balloon tail */}
        <svg className="absolute" style={{ left: -22, top: "50%", transform: "translateY(-50%)" }} width="26" height="26" viewBox="0 0 26 26" aria-hidden>
          <path d="M26 6 L0 13 L26 20" fill="#fbf6e9" stroke="#0b0b0f" strokeWidth="3" strokeLinejoin="round" />
          <rect x="22" y="7" width="6" height="12" fill="#fbf6e9" />
        </svg>
        <div className="absolute inset-0 pointer-events-none" style={{ borderRadius: "inherit", backgroundImage: "radial-gradient(rgba(0,0,0,0.07) 1px, transparent 1.4px)", backgroundSize: "5px 5px" }} />
        <div className="relative flex items-baseline gap-2 flex-wrap">
          <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "0.14em", textTransform: "uppercase", color: "#6b6170" }}>Today's Mission</span>
          <span className="mp-bangers" style={{ fontSize: 11, color: m.a === "#ffffff" ? "#0b0b0f" : m.a, WebkitTextStroke: "0.4px #0b0b0f" }}>{m.issue}</span>
        </div>
        <h3 className="relative mp-bangers" style={{ fontSize: compact ? 25 : 32, lineHeight: 1, marginTop: 2, color: "#0b0b0f" }}>
          {m.headline}<span style={{ color: m.a, WebkitTextStroke: "1px #0b0b0f" }}>!</span>
        </h3>
        <p className="relative" style={{ fontSize: compact ? 13 : 14, lineHeight: 1.35, marginTop: 4, color: "#2a2430", maxWidth: 540 }}>{m.copy}</p>
        <button className="relative mp-link" style={{ color: "#0b0b0f" }}><u style={{ backgroundImage: `linear-gradient(${m.a}, ${m.a})`, backgroundSize: "100% 4px" }}>{m.cta}</u><span aria-hidden style={{ color: m.a, WebkitTextStroke: "0.6px #0b0b0f" }}>➜</span></button>
      </div>
    </section>
  );
}

export function SpeechBalloon() {
  return <ConceptBoard title="B · Speech Balloon" note="The illustration sits in a round spot panel with its own sound effect; the mission is ‘spoken’ in a cream newsprint balloon. The only light surface on the dashboard, so it reads instantly as the story beat rather than another tile." Panel={Panel} />;
}
