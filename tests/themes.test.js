import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { THEMES, themeId } from "../src/themes.js";
import { contrast, textOn, highlightTokens, TEXT_MIN } from "../src/color.js";

const css = fs.readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const block = (id) => {
  const sel = id === "default" ? ":root{" : `:root[data-theme=${id}]{`;
  const i = css.indexOf(sel);
  assert.ok(i >= 0, `styles.css has a block for theme "${id}"`);
  return css.slice(i, css.indexOf("}", i));
};
const token = (b, name) => {
  const m = b.match(new RegExp(`--${name}:light-dark\\((#\\w+),(#\\w+)\\)`));
  assert.ok(m, `--${name} in ${b.slice(0, 30)}`);
  return { light: m[1], dark: m[2] };
};

for (const [id, t] of Object.entries(THEMES)) {
  test(`theme "${id}": styles.css matches themes.js and reads well`, () => {
    const b = block(id);
    const [bg, panel, lead, onLead] = ["bg", "panel", "lead", "on-lead"].map((n) => token(b, n));
    const fill = t.fill ? token(b, "lead-fill") : lead; // the header band, behind on-lead text
    for (const mode of ["light", "dark"]) {
      assert.equal(bg[mode], t.surfaces[mode].bg, `${mode} bg`);
      assert.equal(panel[mode], t.surfaces[mode].panel, `${mode} panel`);
      assert.equal(lead[mode], t.lead[mode], `${mode} lead`);
      if (t.fill) assert.equal(fill[mode], t.fill[mode], `${mode} lead-fill`);
      assert.equal(onLead[mode], textOn(fill[mode], t.surfaces[mode].ink), `${mode} on-lead follows the contrast rule`);
      for (const s of [bg, panel]) assert.ok(contrast(lead[mode], s[mode]) >= TEXT_MIN, `${mode} lead text on ${s[mode]}`);
    }
  });
}

test("a picked highlight is checked against the theme's own surfaces", () => {
  const t = highlightTokens("#e9b81d", THEMES.frontier.surfaces);
  for (const mode of ["light", "dark"]) {
    for (const bg of Object.values(THEMES.frontier.surfaces[mode]).slice(0, 2)) assert.ok(contrast(t.lead[mode], bg) >= TEXT_MIN);
  }
});

test("unknown or missing themes fall back to the default", () => {
  assert.equal(themeId({ theme: "frontier" }), "frontier");
  assert.equal(themeId({ theme: "nope" }), "default");
  assert.equal(themeId({}), "default");
});
