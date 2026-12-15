// Lists a PDF's form fields, for writing a spec's [pdfImport] rules: name, type, current value,
// checkbox "on" states, page and position. Usage: node tools/pdf-fields.mjs sheet.pdf [--json]
// Fields are sorted by page, then top to bottom and left to right, like reading the sheet.
import fs from "node:fs";
import { readPdfFieldInfo } from "../src/engine/pdfform.js";

const [file, flag] = process.argv.slice(2);
if (!file) {
  console.error("Usage: node tools/pdf-fields.mjs sheet.pdf [--json]");
  process.exit(1);
}
const fields = (await readPdfFieldInfo(fs.readFileSync(file))).sort((a, b) =>
  (a.page ?? 0) - (b.page ?? 0) || (b.rect?.[3] ?? 0) - (a.rect?.[3] ?? 0) || (a.rect?.[0] ?? 0) - (b.rect?.[0] ?? 0));
if (flag === "--json") console.log(JSON.stringify(fields, null, 2));
else {
  for (const f of fields) {
    const where = f.rect ? `p${f.page ?? "?"} @${f.rect[0]},${f.rect[1]}` : "";
    const extra = [f.value !== "" && `= ${JSON.stringify(f.value)}`, f.states.length && `on: ${f.states.join("/")}`].filter(Boolean).join("  ");
    console.log(`${f.type ?? "?"}\t${where}\t${f.name}${extra ? `\t${extra}` : ""}`);
  }
  console.log(`${fields.length} fields`);
}
