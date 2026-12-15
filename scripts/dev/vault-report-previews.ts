// Dev-only PREVIEW of a fortnightly "Vault Report" email. Renders three
// static HTML files from real (anonymized) production Vault Intel facts using
// the shared lifecycle email template. Nothing is scheduled or sent.
//   npx tsx scripts/dev/vault-report-previews.ts
import fs from "node:fs";
import { lifecycleTemplate } from "../../server/jobs/lifecycleEmails";

const OUT = "generated-artifacts/vault-report";
const APP = "https://app.marvelcardvault.com";
const PERIOD = "Dec 1 to Dec 14";

type Highlight = { label: string; name: string; detail: string; note: string; image: string };
type Report = {
  file: string; title: string; heading: string; intro: string;
  stats: { label: string; value: string }[]; closest?: string; highlight: Highlight; ctaLabel: string; ctaUrl: string;
};

function cardBlock(h: Highlight) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#16181d;border:1px solid #2a2d34;border-radius:8px;">
    <tr>
      <td width="96" style="padding:14px;vertical-align:top;"><img src="${h.image}" alt="${h.name}" width="80" style="width:80px;height:auto;border-radius:4px;display:block;"></td>
      <td style="padding:14px 14px 14px 0;vertical-align:top;">
        <p style="margin:0 0 4px;font-size:11px;font-weight:700;letter-spacing:1.5px;color:#ED1D24;text-transform:uppercase;">${h.label}</p>
        <p style="margin:0 0 4px;font-size:16px;font-weight:700;color:#ffffff;">${h.name}</p>
        <p style="margin:0 0 6px;font-size:13px;color:#9aa0a8;">${h.detail}</p>
        <p style="margin:0;font-size:12px;color:#9aa0a8;">${h.note}</p>
      </td>
    </tr>
  </table>`;
}

const reports: Report[] = [
  {
    file: "1-new-collector.html",
    title: "Relatively new collector (joined Dec 8, 48 cards)",
    heading: "2 cards from your Round 50 badge",
    intro: "You started your vault on Dec 8 and added 48 cards in your first two sessions. Here is where it stands.",
    stats: [
      { label: "Cards added in the last 14 days", value: "48" },
      { label: "Cards in your vault", value: "48" },
      { label: "Subsets you added to", value: "5" },
      { label: "Next badge", value: "Round 50 (2 cards to go)" },
    ],
    closest: "Your biggest run so far: <strong style=\"color:#ffffff;\">1991 Impel Marvel Universe II</strong>, 33 of 162 cards.",
    highlight: {
      label: "Seldom seen",
      name: "Venom: Lethal Protector #IC25",
      detail: "2023 Upper Deck Marvel Platinum, Iconic Covers Rainbow",
      note: "You are the only MCV collector with this card. Based on collections tracked in MCV, not print rarity.",
      image: "https://res.cloudinary.com/dgu7hjfvn/image/upload/v1785873667/marvel-cards/external-migration/card_51846_front.jpg",
    },
    ctaLabel: "Add 2 more cards", ctaUrl: `${APP}/browse`,
  },
  {
    file: "2-established-collector.html",
    title: "Established collector (since June, 831 cards)",
    heading: "23 cards from finishing 1993 SkyBox Marvel Universe",
    intro: "You added 18 cards over 3 days in the last two weeks, mostly from 1993 SkyBox Marvel Universe and 1991 Impel Marvel Universe II.",
    stats: [
      { label: "Cards added in the last 14 days", value: "18" },
      { label: "Cards in your vault", value: "831" },
      { label: "1993 SkyBox Marvel Universe", value: "157 of 180 (87%)" },
      { label: "2024 Upper Deck Marvel Avengers", value: "64 of 75 (85%)" },
    ],
    highlight: {
      label: "Standout card",
      name: "Doctor Doom #60",
      detail: "1990 Impel Marvel Universe",
      note: "eBay asking prices around $45 (median of current listings, checked Dec 5). Not a sold price.",
      image: "https://res.cloudinary.com/dgu7hjfvn/image/upload/v1772510355/mcv/sets/1990%20Impel%20Marvel%20Universe/Marvel_Universe_1990_Base_60.jpg",
    },
    ctaLabel: "See the 23 missing cards", ctaUrl: `${APP}/my-collection`,
  },
  {
    file: "3-highly-active-collector.html",
    title: "Highly active collector (1,055 cards, active 11 of 14 days)",
    heading: "169 cards in 14 days",
    intro: "You were in your vault on 11 of the last 14 days and added cards to 56 different subsets. Most came from 2026 Topps Marvel Neon (100 cards).",
    stats: [
      { label: "Cards added in the last 14 days", value: "169" },
      { label: "Cards in your vault", value: "1,055" },
      { label: "Days you added cards", value: "11 of 14" },
      { label: "New checklist cards for a set you collect", value: "15 in 1994 Flair Marvel Annual" },
    ],
    highlight: {
      label: "Standout card",
      name: "Iron Man. Captain America #1UP-8",
      detail: "2026 Topps Marvel Neon, 1-Up",
      note: "eBay asking prices around $200 (median of current listings, checked Dec 2). Not a sold price.",
      image: "https://res.cloudinary.com/dgu7hjfvn/image/upload/v1792196314/user_uploads/2540/563739/front-9922d3aa-43b5-498b-ba14-c2be1d46784e.jpg",
    },
    ctaLabel: "See what was added", ctaUrl: `${APP}/browse`,
  },
];

fs.mkdirSync(OUT, { recursive: true });
const links: string[] = [];
for (const r of reports) {
  const paragraphs = [r.intro];
  if (r.closest) paragraphs.push(r.closest);
  paragraphs.push(cardBlock(r.highlight));
  const { html } = lifecycleTemplate({
    brand: "current",
    preheader: `${r.heading}. Your Vault Report for ${PERIOD}.`,
    eyebrow: `Your Vault Report · ${PERIOD}`,
    heading: r.heading,
    paragraphs,
    stats: r.stats,
    ctaLabel: r.ctaLabel,
    ctaUrl: r.ctaUrl,
    footnote: "MCV sends you at most one email like this every 14 days. You can unsubscribe below.",
  });
  fs.writeFileSync(`${OUT}/${r.file}`, html.replace("{{UNSUBSCRIBE_URL}}", "#unsubscribe-preview"));
  links.push(`<li><a href="${r.file}">${r.title}</a></li>`);
}

// Side-by-side page so all three can be reviewed in one place.
const frames = reports.map((r) => {
  const html = fs.readFileSync(`${OUT}/${r.file}`, "utf8").replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<div style="flex:1;min-width:360px"><h2 style="font:600 15px sans-serif;margin:0 0 8px">${r.title}</h2>
    <iframe srcdoc="${html}" style="width:100%;height:1500px;border:1px solid #ccc;border-radius:8px;background:#0f172a"></iframe></div>`;
}).join("");
fs.writeFileSync(`${OUT}/vault-report-previews.html`, `<!doctype html><html><head><meta charset="utf-8"><title>Vault Report previews</title></head>
<body style="margin:0;padding:20px;background:#f3f4f6;font-family:sans-serif">
<h1 style="font-size:20px;margin:0 0 4px">Vault Report: preview only (not scheduled, not sent)</h1>
<p style="margin:0 0 16px;color:#555;font-size:13px">Built from real production collections with names removed. Period: ${PERIOD}.</p>
<div style="display:flex;gap:16px;flex-wrap:wrap">${frames}</div></body></html>`);
console.log("wrote", reports.length, "previews to", OUT);
process.exit(0);
