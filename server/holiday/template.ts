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
  offer?: boolean;
  copies: number;
  sets?: number;
  completed?: number;
  totalXp?: number;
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
    .filter(([, value]) => value != null && value > 0)
    .map(
      ([label, value]) =>
        `<td width="50%" style="background:#21232d;border:1px solid #383a46;border-radius:10px;padding:16px 2px;text-align:center"><strong style="color:${gold};font-size:clamp(21px,6.6vw,34px);line-height:1.25">${value!.toLocaleString("en-US")}</strong><br><span style="color:#eef0f6;font:14px/20px Arial">${label}</span></td>`,
    );
  if (cells.length % 2) {
    const last = cells.length - 1;
    cells[last] = cells[last].replace('width="50%"', 'colspan="2" width="100%"');
  }
  let html = "";
  for (let i = 0; i < cells.length; i += 2)
    html += `<tr>${cells.slice(i, i + 2).join("")}</tr>`;
  return `<table role="presentation" width="100%" style="table-layout:fixed;border-spacing:6px;margin:14px auto">${html}</table>`;
}
function emptyVaultOffer() {
  return `${heading("AN EXTRA CHRISTMAS GIFT, JUST FOR YOU!")}
<p>Let's make 2027 the year you build your vault.</p>
<p>Enjoy your first month of SUPER_HERO membership on us!</p>
<ul style="display:inline-block;text-align:left;margin:0 auto 20px;padding-left:22px;line-height:1.7">
<li>Scan to Add your cards.</li>
<li>Track an unlimited collection.</li>
<li>Create personalized PC Binders.</li>
<li>Explore our premium collector tools.</li>
</ul>
<div style="background:#21232d;border:1px solid #544632;border-radius:10px;padding:18px 6px;margin:0 auto 12px">
<div style="color:${gold};font:700 42px/1.15 Bangers,Impact,Arial,sans-serif">1 MONTH FREE</div>
<p style="margin:10px 0">Use promo code <b style="color:${gold};letter-spacing:1px">XMAS2026</b></p>
${button("CLAIM MY FREE MONTH", "/subscribe")}
<p style="font-size:14px;margin:8px 6px 0">Enter the code at checkout and confirm $0 due today before subscribing.</p></div>
<p style="font-size:14px;color:#d6d8e4">Exclusive web offer. Sign in at app.marvelcardvault.com using your web browser and redeem by January 7, 2027. Your premium benefits follow your account across web, iOS and Android.</p>
<p style="font-size:14px;margin-bottom:0">First-time subscribers only. One offer per eligible collector. Payment method required. After the free month, your subscription automatically renews at <b style="color:${gold}">$5.00 USD per month</b> unless you cancel before renewal.</p>`;
}

export function renderChristmas(r: Recap, catchUp = false) {
  const pad =
    "padding:32px 5%;text-align:center;border-bottom:1px solid #373842";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title><style>@font-face{font-family:Bangers;src:url('${site}/email-assets/bangers.woff2') format('woff2');font-weight:700}body{margin:0}p{margin:12px 0 18px}@media(max-width:420px){h2{font-size:26px!important}strong{font-size:21px!important}}</style></head>
<body style="background:#08090e;color:#e3e5ef;margin:0"><div style="display:none;max-height:0;overflow:hidden">Celebrate your year in the vault, claim 500 XP and help shape MCV in 2027.</div>
<table role="presentation" width="100%" bgcolor="#08090e" cellspacing="0" cellpadding="0"><tr><td align="center"><table role="presentation" width="100%" bgcolor="#12131a" cellspacing="0" cellpadding="0" style="max-width:660px;color:#e3e5ef;font:16px/1.55 Arial,sans-serif">
<tr><td><img src="${site}/email-assets/christmas-2026.jpg" alt="Happy Christmas &amp; Merry Holidays from Marvelous Card Vault" width="660" style="width:100%;height:auto;display:block"></td></tr>
<tr><td style="${pad}">${
  r.copies > 0
    ? `${heading("YOUR YEAR IN THE VAULT")}
<p>Every collection tells a story. Here's yours.</p>
${tiles([
  ["Cards in your vault", r.copies],
  ["Sets represented", r.sets],
  ["Completed sets", r.completed],
  ["Collector level", r.level],
  ["Badges unlocked", r.badges],
  ["Total Collector XP", r.totalXp],
])}
<small style="color:#bcc0cd">Your current vault, not just this year's additions. Cards include extra copies. Set completion requires every active subset and parallel.</small>
<p>Look how far you've come, collector. And we're just getting started.</p>`
    : r.offer === true ? emptyVaultOffer()
    : `${heading("YOUR ORIGIN STORY AWAITS")}
<p>Every hero has an origin story. Every great collection starts with a single card.</p>
<p>Whether your childhood collection is tucked away in a closet or you're just discovering the hobby, let's make 2027 the year you build your vault.</p>
<div style="background:#21232d;border:1px solid #544632;border-radius:10px;padding:16px;color:${gold};font:700 24px/1.25 Bangers,Impact,Arial,sans-serif;letter-spacing:.5px">Your adventure is just beginning.</div>`
}</td></tr>
<tr><td bgcolor="#250f18" style="${pad}">${heading("A Christmas Gift From MCV")}
<img src="${site}/email-assets/holiday-2026.png" alt="Hero of the Holidays" width="166" style="display:block;margin:12px auto;max-width:68%;height:auto">
${kicker("HERO OF THE HOLIDAYS")}<br>Exclusive Christmas 2026 Badge
<div style="font:700 42px/1.15 Bangers,Impact,Arial,sans-serif;color:${gold};margin:14px auto">+500 COLLECTOR XP</div>
<p>Simply visit your vault on Christmas Eve or Christmas Day to unlock your exclusive Christmas badge and earn 500 Collector XP.</p>
<p>No purchase. No subscription required. Just our way of saying thank you.</p><p>Once Christmas is over, this limited-edition badge will never be available to earn again.</p>
${button("CLAIM YOUR CHRISTMAS GIFT", "/")}<p style="font-size:14px">Available through Christmas Day, December 25, at 11:59 PM Central Time. You can earn the badge and 500 XP only once.</p></td></tr>
<tr><td style="${pad}">${heading("What's Next? You Decide.")}<p>We've got big ideas for 2027, but we want to build what matters most to you.</p><p>Trading? Better scanning? Community features? Something we haven't thought of yet?</p>
<div style="color:${gold};font-weight:bold;border:1px solid #544632;padding:14px;border-radius:8px">Trade Block &nbsp; · &nbsp; Universal Search &nbsp; · &nbsp; Vault Reports</div>
<p>Help us decide what comes next.</p>${button("HELP SHAPE 2027", "/roadmap")}<p style="font-size:14px">Pick up to three by January 7, 2027 at 11:59 PM Central. Your votes guide our priorities, not a guarantee of future features.</p></td></tr>
<tr><td style="${pad};text-align:left">${heading("A Personal Note From Josh")}
<p>As a kid, I used to dig through couch cushions looking for enough spare change to buy another pack of Marvel cards. I never imagined that same childhood passion would lead to building Marvelous Card Vault.</p>
<p>Whether you've added one card or thousands, thank you for being part of our first year.</p>
<p>I hope you enjoy your Christmas gift, celebrate your collecting accomplishments, and help us shape what comes next.</p>
<p>Your support and feedback mean the world to me, and I couldn't be more excited about what we're building together.</p>
<p>From my family to yours, Merry Christmas, happy holidays, and here's to an incredible year of collecting in 2027!</p>
<p>Happy collecting,</p><p><b style="color:${gold}">Josh Lange</b><br>Founder &amp; Fellow Collector<br>Marvelous Card Vault</p>
<p>P.S. Have an idea, feedback or a collecting story? Hit reply. I'd love to hear from you.</p></td></tr>
<tr><td style="${pad};font-size:13px;color:#bcc0cd">Marvelous Card Vault · ${catchUp ? 'A one-time Christmas message for returning collectors.' : 'You opted in to collector emails.'}<br><a style="color:#fff" href="${site}/profile">Email preferences</a> &nbsp; · &nbsp; <a style="color:#fff" href="{{UNSUBSCRIBE_URL}}">Unsubscribe</a></td></tr></table></td></tr></table></body></html>`;
}
