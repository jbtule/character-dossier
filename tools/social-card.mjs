// Renders the social card (src/social/card.jpg, 1200×630): one Fifth Edition character shown in
// three sheet themes, cut into diagonal bands. Links to the app unfurl with it (og:image in index.html).
// Run after a build, with Chrome installed (CHROME=/path/to/chrome to point elsewhere):
//   npm run build && node tools/social-card.mjs
// The JPEG is committed, so building the site doesn't need Chrome.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { blankCharacter } from "../src/engine/sheet.js";
import { loadSpecFile } from "./spec-file.mjs";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "src/social/card.jpg");
const W = 1200, H = 630, PORT = 8097;
const FOOT = 136; // the title bar along the bottom: app icon, name and tagline
const SH = H - FOOT; // height of the sheet renders
// The sheet is laid out at 1360 px wide (its full width, so the name stays on one line) and scaled to fit.
const ZOOM = W / 1360;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// The bands, left to right: theme, and light or dark.
const BANDS = [
  { theme: "fantasy", mode: "light" },
  { theme: "default", mode: "dark" },
  { theme: "frontier", mode: "light" },
];
const TAGLINE = "Spec-driven character sheets for tabletop RPGs";

// Card-only CSS: pins the geometry so every theme puts each element in the same place; only fonts,
// colors and borders differ. Not used by the app.
const ALIGN_CSS = `
  .app-name{display:none}
  .top{box-sizing:border-box;height:330px}
  .top .wrap{display:block;position:relative;height:250px}
  .who:has(.portrait){grid-template-columns:128px minmax(0,1fr)}
  .who-name{padding-right:0 !important}
  .top h1{height:60px;font-size:46px !important;line-height:60px !important;white-space:nowrap;overflow:visible}
  .top h1 textarea.wrap{height:60px;line-height:60px;white-space:nowrap;overflow:visible}
  .ids{grid-template-columns:repeat(2,230px);gap:12px 24px;margin-top:10px}
  .ids label{height:18px;line-height:18px;font-size:13px;margin:0;white-space:nowrap}
  .ids textarea.wrap{height:34px;line-height:30px;font-size:20px;white-space:nowrap;overflow:visible;padding:2px 0}
  .xp{position:absolute;top:170px;right:0;flex-wrap:nowrap;gap:10px}
  .xp>div{box-sizing:border-box;width:140px;height:88px;padding:10px 6px}
  .xp input,.xp output{width:100%;height:38px;line-height:38px;font-size:26px}
  .xp small{height:20px;line-height:20px;font-size:14px;white-space:nowrap}
  .panel{box-sizing:border-box}
  .panel h2{height:34px;line-height:34px;font-size:24px;margin:0 0 14px;white-space:nowrap}
  .dial{box-sizing:border-box;width:112px;max-width:112px;border-width:6px}
  .cmod{height:28px;line-height:28px}
`;

// Text that can be cut by a seam. Each theme keeps its own letter spacing, but a word crossing a seam
// is shifted sideways in the band to the right so its letters pick up where the band to the left
// left off: the word carries on in the next theme's font with no doubled or missing letter.
const TEXT = ["#f-name", ".ids label", ".ids textarea", ".xp input", ".xp output", ".xp small", "#sec-characteristics h2", ".dial input", ".cmod", ".ch > span"];

// In the page: each matched element's letters as [{ ch, x, w }] in page coordinates, plus its box.
function measureText(selectors) {
  const out = {};
  const probe = (el, text) => {
    const cs = getComputedStyle(el);
    const span = document.createElement("span");
    span.textContent = text;
    Object.assign(span.style, { position: "absolute", left: "0", top: "0", whiteSpace: "pre", font: cs.font, letterSpacing: cs.letterSpacing, textTransform: cs.textTransform, fontVariant: cs.fontVariant });
    document.body.append(span);
    const node = span.firstChild, base = span.getBoundingClientRect().left, total = span.getBoundingClientRect().width;
    const r = document.createRange();
    const chars = [...text].map((ch, i) => { r.setStart(node, i); r.setEnd(node, i + 1); const b = r.getBoundingClientRect(); return { ch, x: b.left - base, w: b.width }; });
    span.remove();
    return { chars, total };
  };
  for (const sel of selectors) {
    document.querySelectorAll(sel).forEach((el, k) => {
      const box = el.getBoundingClientRect(), cs = getComputedStyle(el);
      const form = el.matches("input, textarea, output");
      const text = form ? (el.value ?? el.textContent) : [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
      if (!text) return;
      const m = probe(el, text);
      let origin;
      if (form) {
        const left = box.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
        const width = box.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
        origin = cs.textAlign === "center" ? left + (width - m.total) / 2 : left;
      } else {
        const r = document.createRange();
        const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        r.setStart(node, node.textContent.indexOf(text[0]));
        r.setEnd(node, node.textContent.indexOf(text[0]) + 1);
        origin = r.getBoundingClientRect().left;
      }
      out[`${sel}#${k}`] = { text, y: box.top + box.height / 2 + scrollY, chars: m.chars.map((c) => ({ ...c, x: c.x + origin + scrollX })) };
    });
  }
  return out;
}

// In the page: hide each element's own text and redraw its letters shifted by dx[key] (0 if none).
function placeText([selectors, dx]) {
  const own = measureText(selectors);
  const layer = document.createElement("div");
  Object.assign(layer.style, { position: "absolute", left: "0", top: "0", pointerEvents: "none" });
  document.body.append(layer);
  for (const sel of selectors) {
    document.querySelectorAll(sel).forEach((el, k) => {
      const key = `${sel}#${k}`, mine = own[key];
      if (!mine || !dx[key]) return;
      const cs = getComputedStyle(el), box = el.getBoundingClientRect();
      const form = el.matches("input, textarea, output");
      const top = box.top + scrollY + (form ? parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth) : 0);
      const lh = cs.lineHeight === "normal" ? `${box.height}px` : cs.lineHeight;
      mine.chars.forEach((c) => {
        const span = document.createElement("span");
        span.textContent = c.ch;
        Object.assign(span.style, { position: "absolute", left: `${c.x + dx[key]}px`, top: `${top}px`, lineHeight: lh, whiteSpace: "pre", font: cs.font, lineHeight: lh, color: cs.color, textTransform: cs.textTransform, fontVariant: cs.fontVariant });
        layer.append(span);
      });
      el.style.setProperty("color", "transparent", "important"); // a theme's ::before flourish keeps its own color
      if (form) el.style.setProperty("-webkit-text-fill-color", "transparent", "important");
    });
  }
}

// A level 5 wizard with a portrait, filled in enough to show off the header, abilities and combat panels.
function character() {
  const spec = loadSpecFile(path.join(root, "systems/srd5e/system.toml"));
  const c = blankCharacter(spec);
  Object.assign(c.fields, {
    name: "Wren Thistledown", classLevel: "Wizard (Evoker)", species: "Halfling", background: "Sage",
    alignment: "Neutral Good", level: 5, xp: 6500, gp: 112, ac: 15, speed: 30, hp: 22, hpMax: 27, spellMod: 4,
  });
  Object.assign(c.characteristics, { strength: 8, dexterity: 14, constitution: 13, intelligence: 18, wisdom: 12, charisma: 10 });
  c.skills = { intSave: 1, wisSave: 1, arcana: 2, history: 1, investigation: 1, perception: 1 };
  c.trackers = { ...c.trackers, hitDice: 1, inspiration: 1 };
  c.conditions = { concentrating: true };
  // Made with Image Playground (512 px JPEG), shown in the header like any portrait.
  c.portrait = `data:image/jpeg;base64,${fs.readFileSync(path.join(root, "design/social/wren-portrait.jpg")).toString("base64")}`;
  return c;
}

const server = spawn(process.execPath, [path.join(root, "tools/serve.mjs"), path.join(root, "dist"), String(PORT)], { stdio: "ignore" });
const browser = await chromium.launch({ executablePath: CHROME });
try {
  await new Promise((r) => setTimeout(r, 500));
  const open = async (band) => {
    const page = await browser.newPage({ viewport: { width: Math.round(W / ZOOM), height: Math.round(SH / ZOOM) }, deviceScaleFactor: 2 * ZOOM, colorScheme: band.mode });
    const store = { characters: { wren: { character: { ...character(), theme: band.theme, mode: band.mode }, updated: 1 } }, current: "wren" };
    await page.addInitScript((s) => localStorage.setItem("character-dossier:v1", s), JSON.stringify(store));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForSelector("#f-name");
    await page.addStyleTag({ content: ALIGN_CSS });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    return page;
  };
  const slant = 120; // how far each cut leans, in px
  const cuts = [0, W / 3, (2 * W) / 3, W];
  // Where each theme naturally puts every letter (the geometry is pinned, so only letters differ).
  const natural = [];
  for (const band of BANDS) {
    const page = await open(band);
    natural.push(await page.evaluate(`(${measureText})(${JSON.stringify(TEXT)})`));
    await page.close();
  }
  // Seam i (between band i and i+1) in page pixels: x at a given page y.
  const seamX = (i, y) => (cuts[i + 1] + slant / 2 - (slant * Math.min(y * ZOOM, SH)) / SH) / ZOOM;
  // Shift each band's copy of a word so the first letter past the seam lines up with the band before.
  const shifts = BANDS.map(() => ({}));
  for (let b = 1; b < BANDS.length; b++) {
    for (const [key, mine] of Object.entries(natural[b])) {
      const prev = natural[b - 1][key];
      if (!prev || prev.text !== mine.text) continue;
      const y = mine.y;
      const before = prev.chars.map((c) => c.x + (shifts[b - 1][key] ?? 0));
      const k = before.findIndex((x, i) => x + prev.chars[i].w / 2 > seamX(b - 1, y));
      if (k > 0) shifts[b][key] = before[k] - mine.chars[k].x;
    }
  }

  const shots = [];
  for (const band of BANDS) {
    const page = await open(band);
    await page.evaluate(`const measureText = ${measureText}; (${placeText})(${JSON.stringify([TEXT, shifts[BANDS.indexOf(band)]])})`);
    await page.waitForTimeout(200);
    if (process.env.CARD_DEBUG) {
      console.log(band.theme, JSON.stringify(await page.evaluate(() => ["#f-name", ".portrait", "#f-classLevel", "#f-alignment", ".xp>div:nth-child(1)", ".xp>div:nth-child(4)", ".top", ".chars .ch:nth-child(2) .dial", ".chars .ch:nth-child(3) .dial", ".chars .ch:nth-child(4) .dial", ".chars .ch:nth-child(5) .dial"].map((q) => { const b = document.querySelector(q)?.getBoundingClientRect(); return b ? `${q} ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}×${Math.round(b.height)}` : `${q} missing`; }))));
    }
    shots.push((await page.screenshot({ type: "png" })).toString("base64"));
    await page.close();
  }

  // Three full renders stacked; each shows through its own slanted band, with a thin rule between.
  const poly = (i) => {
    const l = i === 0 ? -slant : cuts[i], r = i === BANDS.length - 1 ? W + slant : cuts[i + 1];
    return `polygon(${l + slant / 2}px 0, ${r + slant / 2}px 0, ${r - slant / 2}px ${SH}px, ${l - slant / 2}px ${SH}px)`;
  };
  const layers = BANDS.map((b, i) => `<img src="data:image/png;base64,${shots[i]}" style="clip-path:${poly(i)}">`).join("");
  const rules = `<svg width="${W}" height="${SH}">${cuts.slice(1, -1).map((x) => `<line x1="${x + slant / 2}" y1="-4" x2="${x - slant / 2}" y2="${SH + 4}"/>`).join("")}</svg>`;
  const icon = fs.readFileSync(path.join(root, "src/icons/icon-192.png")).toString("base64");
  const html = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@700&family=Inter:wght@400&display=swap"><style>
    body{margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative;background:#111;font:700 15px Inter,system-ui,sans-serif}
    img{position:absolute;left:0;top:0;width:${W}px;height:${SH}px}
    svg{position:absolute;left:0;top:0;filter:drop-shadow(0 0 6px rgba(0,0,0,.5))}
    line{stroke:#fff;stroke-width:4}
    footer{position:absolute;left:0;right:0;bottom:0;height:${FOOT}px;box-sizing:border-box;display:flex;align-items:center;gap:22px;padding:0 44px;background:#0d0f10;border-top:4px solid #fff;color:#fff}
    footer img{position:static;width:88px;height:88px}
    h1{margin:0;font:700 50px/1 "Chakra Petch",Inter,sans-serif;letter-spacing:-.01em}
    p{margin:8px 0 0;font:400 20px/1.2 Inter,system-ui,sans-serif;color:#c9c4b8}
  </style>${layers}${rules}<footer><img src="data:image/png;base64,${icon}" alt=""><div><h1>Character Dossier</h1><p>${TAGLINE}</p></div></footer>`;
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, await page.screenshot({ type: "jpeg", quality: 82 }));
  console.log(`Wrote ${path.relative(root, out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
} finally {
  await browser.close();
  server.kill();
}
