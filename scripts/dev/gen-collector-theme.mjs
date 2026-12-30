// Generates client/src/styles/collector-theme.generated.css — the light→dark
// remap layer for collector-facing pages. Re-run after editing the tables:
//   node scripts/dev/gen-collector-theme.mjs
import { writeFileSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";

// Only emit rules for classes that collector-facing code actually uses.
const root = new URL("../../", import.meta.url).pathname;
const files = execSync("grep -rlE 'className|class=' client/src --include=*.tsx --include=*.ts --exclude-dir=admin", { cwd: root }).toString().trim().split("\n");
const used = new Set();
for (const f of files) for (const t of readFileSync(root + f, "utf8").split(/[\s"'`{}()]+/)) used.add(t);
const isUsed = (c) => used.has(c);

const S = "html.mcv-collector";
const KEEP = ":not(.mcv-keep-light, .mcv-keep-light *)";
const esc = (c) => c.replace(/[:/[\]=.#]/g, (m) => "\\" + m);
const sel = (classes, pseudo = "") => {
  const live = classes.filter(isUsed);
  return live.length ? `${S} :is(${live.map((c) => "." + esc(c) + pseudo).join(", ")})${KEEP}` : null;
};
const push = (s, body) => { if (s) out.push(`${s} { ${body} }`); };
const withHover = (classes) => [...classes, ...classes.map((c) => "hover:" + c)];
const out = [];
// Include used opacity variants of a light utility (bg-gray-50/60) when the
// opacity is high enough that it was meant as a light surface (>= 50).
const expand = (classes) => classes.flatMap((c) => [c, ...[...used].filter((t) => t.startsWith(c + "/") && Number(t.slice(c.length + 1)) >= 50)]);
const rule = (classes, body, { hover = true } = {}) => {
  classes = expand(classes);
  push(sel(classes), body);
  // State variants used by tabs/toggles (data-[state=active]:bg-white).
  for (const [pre, attr] of [["data-[state=active]:", '[data-state="active"]'], ["data-[state=on]:", '[data-state="on"]'], ["data-[state=checked]:", '[data-state="checked"]']]) {
    const sv = classes.map((c) => pre + c).filter(isUsed);
    if (sv.length) out.push(`${S} :is(${sv.map((c) => "." + esc(c) + attr).join(", ")})${KEEP} { ${body} }`);
  }
  if (hover) {
    const hv = classes.map((c) => "hover:" + c).filter(isUsed);
    if (hv.length) out.push(`${S} :is(${hv.map((c) => "." + esc(c) + ":hover").join(", ")})${KEEP} { ${body} }`);
  }
};

// Neutral surfaces
rule(["bg-white"], "background-color: var(--mcv-surface);");
rule(["bg-gray-50", "bg-slate-50", "bg-zinc-50", "bg-neutral-50"], "background-color: var(--mcv-surface-sunk);");
rule(["bg-gray-100", "bg-slate-100", "bg-zinc-100"], "background-color: var(--mcv-surface-2);");
rule(["bg-gray-200", "bg-slate-200", "bg-zinc-200"], "background-color: var(--mcv-surface-3);");
rule(["bg-gray-300"], "background-color: #33333f;");
// Neutral text
rule(["text-gray-900", "text-gray-800", "text-slate-900", "text-slate-800", "text-zinc-900", "text-zinc-800", "text-neutral-900"], "color: var(--mcv-text);");
rule(["text-gray-700", "text-slate-700"], "color: var(--mcv-text-2);");
rule(["text-gray-600", "text-slate-600", "text-stone-600"], "color: var(--mcv-text-3);");
rule(["text-gray-500", "text-slate-500", "text-zinc-500", "text-neutral-500"], "color: var(--mcv-text-4);");
// Neutral borders / dividers
rule(["border-gray-100", "border-gray-200", "border-slate-200", "border-zinc-200"], "border-color: var(--mcv-line);", { hover: false });
rule(["border-gray-300", "border-slate-300", "border-gray-400"], "border-color: var(--mcv-line-strong);");
out.push(`${S} :is(.divide-gray-100, .divide-gray-200)${KEEP} > :not([hidden]) ~ :not([hidden]) { border-color: var(--mcv-line); }`);
out.push(`${S} :is(.ring-gray-200, .ring-gray-300, .ring-white)${KEEP} { --tw-ring-color: var(--mcv-line-strong); }`);
// Neutral gradients
for (const [c, v] of [["white", "var(--mcv-surface)"], ["gray-50", "var(--mcv-surface-sunk)"], ["gray-100", "var(--mcv-surface-2)"], ["gray-200", "var(--mcv-surface-3)"], ["slate-50", "var(--mcv-surface-sunk)"]]) {
  push(sel(["from-" + c]), `--tw-gradient-from: ${v} var(--tw-gradient-from-position); --tw-gradient-to: transparent var(--tw-gradient-to-position); --tw-gradient-stops: var(--tw-gradient-from), var(--tw-gradient-to);`);
  push(sel(["via-" + c]), `--tw-gradient-stops: var(--tw-gradient-from), ${v} var(--tw-gradient-via-position), var(--tw-gradient-to);`);
  push(sel(["to-" + c]), `--tw-gradient-to: ${v} var(--tw-gradient-to-position);`);
}

// Arbitrary hex utilities (bg-[#faf8f3]): classify by luminance.
const lum = (hex) => {
  const h = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const arb = { bg: [], bgH: [], text: [], border: [], borderH: [] };
for (const t of used) {
  const m = t.match(/^(hover:)?(bg|text|border)-\[#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\]$/);
  if (!m) continue;
  const L = lum(m[3]);
  if (m[2] === "bg" && L > 0.86) arb[m[1] ? "bgH" : "bg"].push(t);
  if (m[2] === "border" && L > 0.75) arb[m[1] ? "borderH" : "border"].push(t);
  if (m[2] === "text" && !m[1] && L < 0.22) arb.text.push(t);
}
push(sel(arb.bg), "background-color: var(--mcv-surface-2);");
if (arb.bgH.length) out.push(`${S} :is(${arb.bgH.map((c) => "." + esc(c) + ":hover").join(", ")})${KEEP} { background-color: var(--mcv-surface-3); }`);
push(sel(arb.border), "border-color: var(--mcv-line-strong);");
if (arb.borderH.length) out.push(`${S} :is(${arb.borderH.map((c) => "." + esc(c) + ":hover").join(", ")})${KEEP} { border-color: rgba(255,255,255,.35); }`);
push(sel(arb.text), "color: var(--mcv-text);");
console.log("arbitrary:", JSON.stringify(arb));

// Tinted light surfaces → dark tints; dark tinted text → light tints.
const HUES = {
  red: ["239 68 68", "#fca5a5", "#f87171"], rose: ["244 63 94", "#fda4af", "#fb7185"], pink: ["236 72 153", "#f9a8d4", "#f472b6"],
  orange: ["249 115 22", "#fdba74", "#fb923c"], amber: ["245 158 11", "#fcd34d", "#fbbf24"], yellow: ["234 179 8", "#fde047", "#facc15"],
  lime: ["132 204 22", "#bef264", "#a3e635"], green: ["34 197 94", "#86efac", "#4ade80"], emerald: ["16 185 129", "#6ee7b7", "#34d399"],
  teal: ["20 184 166", "#5eead4", "#2dd4bf"], cyan: ["6 182 212", "#67e8f9", "#22d3ee"], sky: ["14 165 233", "#7dd3fc", "#38bdf8"],
  blue: ["59 130 246", "#93c5fd", "#60a5fa"], indigo: ["99 102 241", "#a5b4fc", "#818cf8"], violet: ["139 92 246", "#c4b5fd", "#a78bfa"],
  purple: ["168 85 247", "#d8b4fe", "#c084fc"],
};
for (const [h, [rgb, light, mid]] of Object.entries(HUES)) {
  rule([`bg-${h}-50`], `background-color: rgb(${rgb} / 0.1);`);
  rule([`bg-${h}-100`], `background-color: rgb(${rgb} / 0.16);`);
  rule([`bg-${h}-200`], `background-color: rgb(${rgb} / 0.24);`);
  rule([`text-${h}-700`, `text-${h}-800`, `text-${h}-900`, `text-${h}-950`], `color: ${light};`);
  rule([`text-${h}-600`], `color: ${mid};`);
  rule([`border-${h}-100`, `border-${h}-200`, `border-${h}-300`], `border-color: rgb(${rgb} / 0.4);`);
  for (const n of ["50", "100", "200"]) {
    const a = n === "50" ? 0.1 : n === "100" ? 0.16 : 0.24;
    push(sel([`from-${h}-${n}`]), `--tw-gradient-from: rgb(${rgb} / ${a}) var(--tw-gradient-from-position); --tw-gradient-to: rgb(${rgb} / 0) var(--tw-gradient-to-position); --tw-gradient-stops: var(--tw-gradient-from), var(--tw-gradient-to);`);
    push(sel([`via-${h}-${n}`]), `--tw-gradient-stops: var(--tw-gradient-from), rgb(${rgb} / ${a}) var(--tw-gradient-via-position), var(--tw-gradient-to);`);
    push(sel([`to-${h}-${n}`]), `--tw-gradient-to: rgb(${rgb} / ${a}) var(--tw-gradient-to-position);`);
  }
}
// Exact classes (a substring match like [class*="bg-amber-5"] would also catch the pale bg-amber-50).
const SOLID_YELLOW = ["bg-yellow-300", "bg-yellow-400", "bg-yellow-500", "bg-amber-300", "bg-amber-400", "bg-amber-500", "from-yellow-400", "from-yellow-500", "from-amber-400"].map((c) => "." + c).join(", ");
// Solid yellow/amber chips keep dark text: they were designed for it.
out.push(`${S} :is(${SOLID_YELLOW}):is(.text-gray-900, .text-gray-800, .text-yellow-900, .text-yellow-950, .text-amber-900, .text-amber-950) { color: #1c1200; }`);
// Dark text INSIDE a solid yellow/amber surface (e.g. an upgrade banner whose text sits in child
// elements) must stay dark too — otherwise it is remapped to light yellow on yellow.
out.push(`${S} :is(${SOLID_YELLOW}) :is(.text-gray-900, .text-gray-800, .text-yellow-900, .text-yellow-950, .text-amber-900, .text-amber-950) { color: #1c1200; }`);

writeFileSync(new URL("../../client/src/styles/collector-theme.generated.css", import.meta.url),
  "/* GENERATED by scripts/dev/gen-collector-theme.mjs — do not edit by hand. */\n" + out.join("\n") + "\n");
console.log("rules:", out.length);
