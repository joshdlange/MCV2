export type Community = {
  collectors: number;
  copies: number;
  catalog: number;
  sets: number;
  subsets: number;
  uploads: number;
  badges: number;
};
export type Recap = {
  copies: number;
  sets?: number;
  level?: number;
  badges?: number;
};
export const subject =
  "Our First Year. Your Collection. Your Christmas Gift. 🎄";
export const site = "https://app.marvelcardvault.com";
const gold = "#ffd375";
const heading = (text: string) =>
  `<h2 style="font-family:Bangers,Impact,'Arial Black',Arial,sans-serif;font-size:32px;line-height:1.12;letter-spacing:.5px;margin:8px 0 16px;color:#fff">${text}</h2>`;
const kicker = (text: string) =>
  `<b style="font-size:13px;letter-spacing:2px;color:${gold}">${text}</b>`;
const button = (text: string, path: string) =>
  `<a style="display:inline-block;background:#dc182b;border:1px solid #ff4457;border-radius:8px;color:white;text-decoration:none;font:bold 15px/21px Arial;padding:16px 21px;margin:8px 0" href="${site}${path}">${text}</a>`;
function tiles(items: [string, number | undefined][]) {
  const cells = items
    .filter(([, value]) => value != null)
    .map(
      ([label, value]) =>
        `<td width="50%" style="background:#21232d;border:1px solid #383a46;border-radius:10px;padding:16px 2px;text-align:center"><strong style="color:${gold};font-size:clamp(21px,6.6vw,34px);line-height:1.25">${value!.toLocaleString("en-US")}</strong><br><span style="color:#eef0f6;font:14px/20px Arial">${label}</span></td>`,
    );
  let html = "";
  for (let i = 0; i < cells.length; i += 2)
    html += `<tr>${cells.slice(i, i + 2).join("")}</tr>`;
  return `<table role="presentation" width="100%" style="table-layout:fixed;border-spacing:6px;margin:14px auto">${html}</table>`;
}
export function renderChristmas(c: Community, r: Recap) {
  const pad =
    "padding:32px 5%;text-align:center;border-bottom:1px solid #373842";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title><style>@font-face{font-family:Bangers;src:url('${site}/email-assets/bangers.woff2') format('woff2');font-weight:700}body{margin:0}p{margin:12px 0 18px}@media(max-width:420px){h2{font-size:26px!important}strong{font-size:21px!important}}</style></head>
<body style="background:#08090e;color:#e3e5ef;margin:0"><div style="display:none;max-height:0;overflow:hidden">Celebrate your year in the vault, claim 500 XP and help shape MCV in 2027.</div>
<table role="presentation" width="100%" bgcolor="#08090e" cellspacing="0" cellpadding="0"><tr><td align="center"><table role="presentation" width="100%" bgcolor="#12131a" cellspacing="0" cellpadding="0" style="max-width:660px;color:#e3e5ef;font:16px/1.55 Arial,sans-serif">
<tr><td><img src="${site}/email-assets/christmas-2026.jpg" alt="Happy Christmas &amp; Merry Holidays from Marvelous Card Vault" width="660" style="width:100%;height:auto;display:block"></td></tr>
<tr><td style="${pad}">${heading("2026 — Our First Year Together")}
<p>What started with a passion for Marvel cards has grown into an incredible community of collectors. Look what we've accomplished together.</p>
${tiles([
  ["Registered collectors", c.collectors],
  ["Cards tracked", c.copies],
  ["Catalog cards", c.catalog],
  ["Active subsets", c.subsets],
  ["Approved uploads", c.uploads],
  ["Badges earned", c.badges],
])}
<small>Current community totals, including ${c.sets.toLocaleString("en-US")} catalog sets. Cards tracked include multiple copies.</small></td></tr>
<tr><td style="${pad}">${kicker("YOUR YEAR IN THE VAULT")}<p>Every collection tells a story. Here's yours.</p>
${
  r.copies
    ? tiles([
        ["Cards in your vault", r.copies],
        ["Sets represented", r.sets],
        ["Collector level", r.level],
        ["Badges earned", r.badges],
      ]) + "<small>Your current vault, not just additions this year.</small>"
    : `<p>Your collecting adventure is waiting. Whether you're rediscovering your childhood collection or starting something new, there's no better time to build your vault.</p>`
}</td></tr>
<tr><td bgcolor="#250f18" style="${pad}">${heading("A Christmas Gift From MCV")}
<img src="${site}/email-assets/holiday-2026.png" alt="Hero of the Holidays" width="166" style="display:block;margin:12px auto;max-width:68%;height:auto">
${kicker("HERO OF THE HOLIDAYS")}<br>Exclusive Christmas 2026 Badge
<div style="font:700 42px/1.15 Bangers,Impact,Arial,sans-serif;color:${gold};margin:14px auto">+500 COLLECTOR XP</div>
<p>Simply visit your vault on Christmas Eve or Christmas Day to unlock your exclusive Christmas badge and earn 500 Collector XP.</p>
<p>No purchase. No subscription required. Just our way of saying thank you.</p><p>Once Christmas is over, this limited-edition badge will never be available to earn again.</p>
${button("CLAIM YOUR CHRISTMAS GIFT", "/")}<p style="font-size:14px">Visit signed in by December 25 at 11:59 PM Central. Already earned it? It’s yours forever.</p></td></tr>
<tr><td style="${pad}">${heading("What's Next? You Decide.")}<p>We've got big ideas for 2027, but we want to build what matters most to you.</p><p>Trading? Better scanning? Community features? Something we haven't thought of yet?</p>
<div style="color:${gold};font-weight:bold;border:1px solid #544632;padding:14px;border-radius:8px">Trade Block &nbsp; · &nbsp; Universal Search &nbsp; · &nbsp; Vault Reports</div>
<p>Help us decide what comes next.</p>${button("HELP SHAPE 2027", "/roadmap")}<p style="font-size:14px">Pick up to three by January 7, 2027 at 11:59 PM Central. Your votes guide our priorities, not a guarantee of future features.</p></td></tr>
<tr><td style="${pad};text-align:left">${heading("A Personal Note From Josh")}
<p>As a kid, I used to dig through couch cushions looking for enough spare change to buy another pack of Marvel cards. I never imagined that same childhood passion would eventually bring together thousands of fellow collectors.</p>
<p>Whether you've added one card or thousands, thank you for being part of our first year.</p>
<p>I hope you enjoy your Christmas gift, take a moment to celebrate your collecting accomplishments, and help us shape what comes next.</p>
<p>Your support, patience and feedback genuinely mean the world to me. There's still so much I want to accomplish with Marvelous Card Vault, and I couldn't be more excited about the year ahead.</p>
<p>From my family to yours, Merry Christmas, happy holidays, and here's to an incredible year of collecting in 2027!</p>
<p>Happy collecting,</p><p><b style="color:${gold}">Josh Lange</b><br>Founder &amp; Fellow Collector<br>Marvelous Card Vault</p>
<p>P.S. Have an idea, feedback or a collecting story? Hit reply. I'd love to hear from you.</p></td></tr>
<tr><td style="${pad};font-size:13px;color:#bcc0cd">Marvelous Card Vault · You opted in to collector emails.<br><a style="color:#fff" href="${site}/profile">Email preferences</a> &nbsp; · &nbsp; <a style="color:#fff" href="{{UNSUBSCRIBE_URL}}">Unsubscribe</a></td></tr></table></td></tr></table></body></html>`;
}
