// Builds the static site into dist/.
// Assets go in a folder named after the commit (dist/v-<sha>/) so every deploy gets fresh URLs:
// the browser can't serve a stale app.js, engine module or spec after an update.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { findSpecFile, loadSpecFile } from "./spec-file.mjs";
import { characterSchema, broadcastSchema, schemaDocs } from "./schemas.mjs";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "dist");

const git = (...args) => {
  try { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); } catch { return ""; }
};

const sha = process.env.GITHUB_SHA || git("rev-parse", "HEAD") || "dev";
const shortSha = sha === "dev" ? "dev" : sha.slice(0, 7);
const repoUrl = process.env.GITHUB_REPOSITORY
  ? `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${process.env.GITHUB_REPOSITORY}`
  : git("remote", "get-url", "origin").replace(/^git@github\.com:/, "https://github.com/").replace(/\.git$/, "") || "#";
const assets = `v-${shortSha}`;
// The site's address, for the social card's absolute links (og:image needs one). The Pages workflow
// passes it; a local build leaves the links relative. Pages may report a custom domain as http://
// even though it's served over https, and some link previews won't load an http:// image.
const siteUrl = process.env.SITE_URL ? process.env.SITE_URL.replace(/^http:\/\//, "https://").replace(/\/?$/, "/") : "";
const assetDir = path.join(out, assets);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(assetDir, { recursive: true });

// App and engine
for (const entry of fs.readdirSync(path.join(root, "src"))) {
  if (entry === "index.html") continue;
  fs.cpSync(path.join(root, "src", entry), path.join(assetDir, entry), { recursive: true });
}

// 3D dice: bundle the scene with the parts of three.js it uses into one minified module, loaded
// only when someone rolls. It replaces the unbundled copy of src/dice3d/scene.js.
const bundle = await build({
  entryPoints: [path.join(root, "src/dice3d/scene.js")],
  outfile: path.join(assetDir, "dice3d/scene.js"),
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  legalComments: "eof",
  allowOverwrite: true,
  metafile: true,
  logLevel: "warning",
});
const bundleBytes = Object.values(bundle.metafile.outputs)[0].bytes;
fs.rmSync(path.join(assetDir, "dice3d", "sound.js")); // only the bundle uses it; app.js imports solids.js itself

// Filtrex (single self-contained ES module, MIT). Its built file carries no notice, so it gets one.
fs.mkdirSync(path.join(assetDir, "vendor"));
fs.writeFileSync(path.join(assetDir, "vendor/filtrex.mjs"),
  `/*! Filtrex ${pkgVersion("filtrex")} · MIT License · ${firstCopyright("node_modules/filtrex/LICENSE")} · see ../THIRD-PARTY-NOTICES.txt */\n` +
  fs.readFileSync(path.join(root, "node_modules/filtrex/dist/esm/filtrex.mjs"), "utf8"));
// QR codes for ⋯ → Share app (one self-contained ES module, MIT; loaded only when the panel opens)
fs.copyFileSync(path.join(root, "node_modules/qrcode-generator/dist/qrcode.mjs"), path.join(assetDir, "vendor/qrcode.mjs"));

// Third-party notices: each bundled library's license in full (MIT asks that it travel with the
// code), and the fonts the themes load from Google Fonts. Linked from the app's footer.
fs.writeFileSync(path.join(assetDir, "THIRD-PARTY-NOTICES.txt"), thirdPartyNotices());

// Systems: convert each spec (TOML or JSON) to JSON and write an index for the system picker
const systems = [];
const specs = []; // for the schemas
for (const id of fs.readdirSync(path.join(root, "systems")).sort()) {
  const dir = path.join(root, "systems", id);
  if (!fs.statSync(dir).isDirectory()) continue;
  const file = findSpecFile(dir);
  if (!file) continue;
  const spec = loadSpecFile(file);
  if (spec.id !== id) throw new Error(`${path.relative(root, file)} has id "${spec.id}"; it must match the folder name`);
  fs.mkdirSync(path.join(assetDir, "systems", id), { recursive: true });
  fs.writeFileSync(path.join(assetDir, "systems", id, "system.json"), JSON.stringify(spec) + "\n");
  specs.push(spec);
  systems.push({ id, name: spec.name, ...(spec.forUseWith && { forUseWith: spec.forUseWith }), ...(spec.disclaimer && { disclaimer: spec.disclaimer }), ...(spec.theme && { theme: spec.theme }), ...(spec.formerIds?.length && { formerIds: spec.formerIds }), path: `${id}/system.json` });
}
fs.writeFileSync(path.join(assetDir, "systems", "index.json"), JSON.stringify(systems, null, 2) + "\n");

// Schemas: the character file for each game and the Broadcast JSON events, generated from the specs,
// at stable addresses (/schemas/, not the versioned asset folder) with a reference page.
const schemaDir = path.join(out, "schemas");
fs.mkdirSync(schemaDir, { recursive: true });
for (const spec of specs) fs.writeFileSync(path.join(schemaDir, `character-${spec.id}.schema.json`), JSON.stringify(characterSchema(spec, siteUrl), null, 2) + "\n");
fs.writeFileSync(path.join(schemaDir, "broadcast.schema.json"), JSON.stringify(broadcastSchema(siteUrl), null, 2) + "\n");
fs.writeFileSync(path.join(schemaDir, "index.html"), schemaDocs(specs, siteUrl));

// Page
const html = fs.readFileSync(path.join(root, "src/index.html"), "utf8")
  .replaceAll("%ASSETS%", assets)
  .replaceAll("%SHORT_SHA%", shortSha)
  .replaceAll("%SHA%", sha)
  .replaceAll("%REPO_URL%", repoUrl)
  .replaceAll("%SITE_URL%", siteUrl);
fs.writeFileSync(path.join(out, "index.html"), html);
fs.writeFileSync(path.join(out, ".nojekyll"), "");

console.log(`Built dist/ (${assets}, ${systems.length} system${systems.length === 1 ? "" : "s"}: ${systems.map((s) => s.id).join(", ")}; 3D dice ${Math.round(bundleBytes / 1024)} KB)`);

// ---------- third-party notices ----------

function pkgVersion(name) {
  return JSON.parse(fs.readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).version;
}
function firstCopyright(file) {
  return fs.readFileSync(path.join(root, file), "utf8").split("\n").find((l) => /copyright/i.test(l))?.trim() ?? "";
}

// The standard MIT text, for a package that ships only a copyright line (qrcode-generator).
function MIT(copyright) {
  return `MIT License

${copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
}

function thirdPartyNotices() {
  const libs = [
    { name: "three.js", pkg: "three", url: "https://threejs.org", use: "the 3D dice (bundled into dice3d/scene.js)", text: fs.readFileSync(path.join(root, "node_modules/three/LICENSE"), "utf8") },
    { name: "Filtrex", pkg: "filtrex", url: "https://github.com/m93a/filtrex", use: "spec formulas (vendor/filtrex.mjs)", text: fs.readFileSync(path.join(root, "node_modules/filtrex/LICENSE"), "utf8") },
    { name: "QR Code Generator", pkg: "qrcode-generator", url: "https://github.com/kazuhikoarase/qrcode-generator", use: "the Share app QR code (vendor/qrcode.mjs)", text: MIT("Copyright (c) 2009 Kazuhiko Arase") },
  ];
  // Every family the page and the themes load (index.html and src/themes.js), by name.
  const sources = fs.readFileSync(path.join(root, "src/index.html"), "utf8") + fs.readFileSync(path.join(root, "src/themes.js"), "utf8");
  const families = [...new Set([...sources.matchAll(/fonts\.googleapis\.com\/css2\?[^"'\s]+/g)]
    .flatMap((m) => [...m[0].matchAll(/family=([^:&]+)/g)].map((f) => decodeURIComponent(f[1].replace(/\+/g, " ")))))].sort();
  const rule = "-".repeat(72);
  return [
    "Character Dossier: third-party notices",
    "",
    "Character Dossier itself is (c) James Tuley, under the PolyForm Noncommercial License 1.0.0.",
    "It includes the software below, each under its own license, reproduced in full.",
    "",
    ...libs.flatMap((l) => [rule, `${l.name} ${pkgVersion(l.pkg)} (${l.url})`, `Used for ${l.use}.`, "", l.text.trim(), ""]),
    rule,
    "Fonts",
    "",
    "The themes load these font families from Google Fonts (https://fonts.google.com); they are not",
    "bundled with the app. Each is licensed under the SIL Open Font License 1.1",
    "(https://openfontlicense.org), as listed on its Google Fonts page.",
    "",
    ...families.map((f) => `- ${f}: https://fonts.google.com/specimen/${f.replace(/ /g, "+")}`),
    "",
  ].join("\n");
}
