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
const FOOT = 56; // a strip along the bottom names each band's theme
const SH = H - FOOT; // height of the sheet renders
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// The bands, left to right: theme, light or dark, and the label on the card.
const BANDS = [
  { theme: "default", mode: "dark", label: "Sci-fi" },
  { theme: "fantasy", mode: "light", label: "Fantasy" },
  { theme: "frontier", mode: "light", label: "Frontier" },
];

// A level 5 wizard, filled in enough to show off the header, abilities and combat panels.
function character() {
  const spec = loadSpecFile(path.join(root, "systems/srd5e/system.toml"));
  const c = blankCharacter(spec);
  Object.assign(c, {
    name: "Wren Thistledown", classLevel: "Wizard (Evoker)", species: "Halfling", background: "Sage",
    alignment: "Neutral Good", level: 5, xp: 6500, gp: 112, ac: 15, speed: 30, hp: 22, hpMax: 27, spellMod: 4,
  });
  Object.assign(c.characteristics, { strength: 8, dexterity: 14, constitution: 13, intelligence: 18, wisdom: 12, charisma: 10 });
  c.skills = { intSave: 1, wisSave: 1, arcana: 2, history: 1, investigation: 1, perception: 1 };
  c.trackers = { ...c.trackers, hitDice: 1, inspiration: 1 };
  c.conditions = { concentrating: true };
  return c;
}

const server = spawn(process.execPath, [path.join(root, "tools/serve.mjs"), path.join(root, "dist"), String(PORT)], { stdio: "ignore" });
const browser = await chromium.launch({ executablePath: CHROME });
try {
  await new Promise((r) => setTimeout(r, 500));
  const shots = [];
  for (const band of BANDS) {
    const page = await browser.newPage({ viewport: { width: W, height: SH }, deviceScaleFactor: 2, colorScheme: band.mode });
    const store = { characters: { wren: { character: { ...character(), theme: band.theme, mode: band.mode }, updated: 1 } }, current: "wren" };
    await page.addInitScript((s) => localStorage.setItem("character-dossier:v1", s), JSON.stringify(store));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForSelector("#f-name");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    shots.push((await page.screenshot({ type: "png" })).toString("base64"));
    await page.close();
  }

  // Three full renders stacked; each shows through its own slanted band, with a thin rule between.
  const slant = 120; // how far each cut leans, in px
  const cuts = [0, W / 3, (2 * W) / 3, W];
  const poly = (i) => {
    const l = i === 0 ? -slant : cuts[i], r = i === BANDS.length - 1 ? W + slant : cuts[i + 1];
    return `polygon(${l + slant / 2}px 0, ${r + slant / 2}px 0, ${r - slant / 2}px ${SH}px, ${l - slant / 2}px ${SH}px)`;
  };
  const layers = BANDS.map((b, i) => `<img src="data:image/png;base64,${shots[i]}" style="clip-path:${poly(i)}">`).join("");
  const rules = `<svg width="${W}" height="${SH}">${cuts.slice(1, -1).map((x) => `<line x1="${x + slant / 2}" y1="-4" x2="${x - slant / 2}" y2="${SH + 4}"/>`).join("")}</svg>`;
  // Each label sits under the bottom edge of its band.
  const labels = BANDS.map((b, i) => `<b style="left:${(cuts[i] + cuts[i + 1]) / 2 - slant / 2 + (i === 0 ? slant / 4 : 0) - (i === BANDS.length - 1 ? slant / 4 : 0)}px">${b.label}</b>`).join("");
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative;background:#111;font:700 15px Inter,system-ui,sans-serif}
    img{position:absolute;left:0;top:0;width:${W}px;height:${SH}px}
    svg{position:absolute;left:0;top:0;filter:drop-shadow(0 0 6px rgba(0,0,0,.5))}
    line{stroke:#fff;stroke-width:4}
    footer{position:absolute;left:0;right:0;bottom:0;height:${FOOT}px;background:#0d0f10;border-top:4px solid #fff}
    b{position:absolute;bottom:${FOOT / 2 - 10}px;transform:translateX(-50%);color:#fff;letter-spacing:.18em;text-transform:uppercase;font-size:16px;line-height:20px}
  </style>${layers}${rules}<footer></footer>${labels}`;
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  await page.setContent(html);
  await page.waitForTimeout(300);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, await page.screenshot({ type: "jpeg", quality: 82 }));
  console.log(`Wrote ${path.relative(root, out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
} finally {
  await browser.close();
  server.kill();
}
