// Reads the filled-in form fields of a PDF (an AcroForm): { fieldName: value }.
// Just enough PDF to find field names and values: objects (also inside compressed object streams),
// dictionaries, arrays, strings and names. No rendering, no fonts, no encryption. No DOM; runs in the
// browser and in Node (both have DecompressionStream).

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([..."()<>[]{}/%"].map((c) => c.charCodeAt(0)));

class Ref {
  constructor(num) { this.num = num; }
}

/** Parse one PDF value starting at bytes[pos]. Returns [value, nextPos]. */
function parseValue(b, pos) {
  const skip = () => {
    for (;;) {
      while (pos < b.length && WS.has(b[pos])) pos++;
      if (b[pos] === 37) { while (pos < b.length && b[pos] !== 10 && b[pos] !== 13) pos++; continue; } // % comment
      return;
    }
  };
  const word = () => {
    const s = pos;
    while (pos < b.length && !WS.has(b[pos]) && !DELIM.has(b[pos])) pos++;
    return String.fromCharCode(...b.subarray(s, pos));
  };
  const value = () => {
    skip();
    const c = b[pos];
    if (c === 60 && b[pos + 1] === 60) { // << dict >>
      pos += 2;
      const d = {};
      for (;;) {
        skip();
        if (b[pos] === 62 && b[pos + 1] === 62) { pos += 2; return d; }
        if (pos >= b.length) return d;
        const k = value();
        d[typeof k === "object" ? String(k?.name) : k] = value();
      }
    }
    if (c === 91) { // [ array ]
      pos++;
      const a = [];
      for (;;) {
        skip();
        if (b[pos] === 93) { pos++; return a; }
        if (pos >= b.length) return a;
        const v = value();
        // n g R
        if (v === "R" && a.length >= 2 && typeof a[a.length - 1] === "number" && typeof a[a.length - 2] === "number") {
          a.pop();
          a.push(new Ref(a.pop()));
        } else a.push(v);
      }
    }
    if (c === 47) { // /Name
      pos++;
      return { name: word().replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) };
    }
    if (c === 40) { // (literal string)
      pos++;
      const out = [];
      let depth = 1;
      while (pos < b.length) {
        let ch = b[pos++];
        if (ch === 92) {
          const e = b[pos++];
          const map = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
          if (e in map) out.push(map[e]);
          else if (e >= 48 && e <= 55) {
            let n = e - 48;
            for (let i = 0; i < 2 && b[pos] >= 48 && b[pos] <= 55; i++) n = n * 8 + (b[pos++] - 48);
            out.push(n & 255);
          } else if (e === 13) { if (b[pos] === 10) pos++; } else if (e !== 10) out.push(e);
          continue;
        }
        if (ch === 40) depth++;
        if (ch === 41 && --depth === 0) break;
        out.push(ch);
      }
      return { str: Uint8Array.from(out) };
    }
    if (c === 60) { // <hex string>
      pos++;
      let hex = "";
      while (pos < b.length && b[pos] !== 62) { if (!WS.has(b[pos])) hex += String.fromCharCode(b[pos]); pos++; }
      pos++;
      if (hex.length % 2) hex += "0";
      return { str: Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16)) };
    }
    const w = word();
    if (w === "") { pos++; return null; }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      // n g R (an indirect reference)
      const save = pos;
      skip();
      const s2 = pos;
      const g = word();
      if (/^\d+$/.test(g)) {
        skip();
        if (b[pos] === 82 && (pos + 1 >= b.length || WS.has(b[pos + 1]) || DELIM.has(b[pos + 1]))) { pos++; return new Ref(+w); }
      }
      pos = save;
      void s2;
      return +w;
    }
    if (w === "true") return true;
    if (w === "false") return false;
    if (w === "null") return null;
    return w; // a keyword (R, obj, stream…)
  };
  const v = value();
  return [v, pos];
}

/** A PDF string's text: UTF-16 with a byte-order mark, else PDFDocEncoding (close enough to Latin-1). */
export function pdfText(s) {
  const b = s?.str ?? s;
  if (!(b instanceof Uint8Array)) return "";
  if (b[0] === 0xfe && b[1] === 0xff) {
    let t = "";
    for (let i = 2; i + 1 < b.length; i += 2) t += String.fromCharCode((b[i] << 8) | b[i + 1]);
    return t;
  }
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b.subarray(3));
  return String.fromCharCode(...b);
}

async function inflate(bytes) {
  const ds = new DecompressionStream("deflate");
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

const indexOf = (b, needle, from) => {
  const n = [...needle].map((c) => c.charCodeAt(0));
  outer: for (let i = from; i <= b.length - n.length; i++) {
    for (let j = 0; j < n.length; j++) if (b[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
};

/** Every object in the file, later definitions (incremental updates) winning: Map num → value. */
async function readObjects(b) {
  const objects = new Map();
  const streams = [];
  const text = new TextDecoder("latin1").decode(b);
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text))) {
    const num = +m[1];
    let [v, pos] = parseValue(b, m.index + m[0].length);
    // A stream: the dictionary is followed by "stream" and the data.
    const after = text.slice(pos, pos + 20);
    const sm = /^\s*stream\r?\n/.exec(after);
    if (sm && v && typeof v === "object") {
      const start = pos + sm[0].length;
      // Trust /Length when "endstream" follows it; otherwise find "endstream" and drop the line break before it.
      const len = typeof v.Length === "number" ? v.Length : -1;
      let end = len >= 0 && /^\s*endstream/.test(text.slice(start + len, start + len + 12)) ? start + len : -1;
      if (end < 0) {
        end = indexOf(b, "endstream", start);
        if (end < 0) end = b.length;
        if (b[end - 1] === 10) end--;
        if (b[end - 1] === 13) end--;
      }
      v = { ...v, __stream: b.subarray(start, end) };
      streams.push(v);
      re.lastIndex = end;
    } else re.lastIndex = pos;
    objects.set(num, v);
  }
  // Objects packed inside object streams.
  for (const s of streams) {
    if (s.Type?.name !== "ObjStm") continue;
    const filter = Array.isArray(s.Filter) ? s.Filter.map((f) => f.name) : [s.Filter?.name].filter(Boolean);
    if (filter.some((f) => f !== "FlateDecode")) continue;
    let data = s.__stream;
    try { if (filter.length) data = await inflate(data); } catch { continue; }
    let [, p] = [null, 0];
    const head = [];
    for (let i = 0; i < 2 * s.N; i++) { const [n, q] = parseValue(data, p); head.push(n); p = q; }
    for (let i = 0; i < s.N; i++) {
      const num = head[2 * i];
      if (objects.has(num) && !(objects.get(num)?.__fromStream)) continue; // a plain object defined later wins
      const [v] = parseValue(data, s.First + head[2 * i + 1]);
      objects.set(num, v && typeof v === "object" && !Array.isArray(v) ? Object.assign(v, { __fromStream: true }) : v);
    }
  }
  return objects;
}

/**
 * The form fields of a PDF: { "Full.Name": value }. Text fields give their text; checkboxes and
 * radio buttons the chosen state's name ("Yes", "Off", or whatever the form calls it); list fields
 * their selection, joined with ", ". Throws if the file isn't a PDF or is encrypted.
 */
/**
 * Every form field with what a spec author needs to map it: [{ name, type, value, states, page, rect }].
 * `type` is Tx (text), Btn (checkbox/radio), Ch (choice) or Sig; `states` are a checkbox's "on" state
 * names; `page` (1-based) and `rect` ([x1, y1, x2, y2], PDF points from the bottom left) say where it
 * sits, which matters for forms whose fields are named "Check Box 11". Used by tools/pdf-fields.mjs.
 */
export async function readPdfFieldInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (indexOf(b.subarray(0, 1024), "%PDF", 0) < 0) throw new Error("This isn't a PDF.");
  const objects = await readObjects(b);
  const get = (v) => (v instanceof Ref ? objects.get(v.num) : v);
  const values = await readPdfFields(b);
  // Pages in order, for each widget's page number.
  const pageNum = new Map();
  const walk = (node, guard = 0) => {
    node = get(node);
    if (!node || guard > 20) return;
    if (node.Type?.name === "Page") return void pageNum.set(node, pageNum.size + 1);
    for (const k of node.Kids ?? []) walk(k, guard + 1);
  };
  for (const v of objects.values()) if (v?.Type?.name === "Catalog") walk(v.Pages);
  const out = new Map();
  for (const d of objects.values()) {
    if (!d || typeof d !== "object" || Array.isArray(d) || (!d.T && !d.Parent)) continue;
    if (d.Kids && !d.Rect) continue; // a parent; its widgets are listed
    let field = d;
    if (!d.T) field = get(d.Parent); // a widget of a named parent (radio buttons, repeated fields)
    if (!field?.T) continue;
    const parts = [];
    let type = null;
    for (let n = field, guard = 0; n && guard < 50; n = get(n.Parent), guard++) {
      if (n.T) parts.unshift(pdfText(n.T));
      type ??= n.FT?.name ?? null;
    }
    const name = parts.join(".");
    // A checkbox's normal appearances are a dictionary of states; a text field's is a single stream.
    const normal = get(get(d.AP)?.N);
    const states = normal && !normal.__stream ? Object.keys(normal).filter((k) => k !== "Off" && !k.startsWith("__")) : [];
    const rect = Array.isArray(d.Rect) ? d.Rect.map((x) => Math.round(+get(x))) : null;
    const prev = out.get(name);
    const entry = prev ?? { name, type, value: values[name] ?? "", states: [], page: pageNum.get(get(d.P)) ?? null, rect };
    for (const s of states) if (!entry.states.includes(s)) entry.states.push(s);
    out.set(name, entry);
  }
  return [...out.values()];
}

export async function readPdfFields(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (indexOf(b.subarray(0, 1024), "%PDF", 0) < 0) throw new Error("This isn't a PDF.");
  const objects = await readObjects(b);
  const get = (v) => (v instanceof Ref ? objects.get(v.num) : v);
  if (indexOf(b, "/Encrypt", 0) >= 0) throw new Error("This PDF is encrypted, so its form fields can't be read.");
  const fields = {};
  const nameOf = (d) => {
    const parts = [];
    for (let n = d, guard = 0; n && guard < 50; n = get(n.Parent), guard++) if (n.T) parts.unshift(pdfText(n.T));
    return parts.join(".");
  };
  const valueOf = (v) => {
    v = get(v);
    if (v == null) return null;
    if (v.str) return pdfText(v);
    if (v.name != null) return v.name;
    if (Array.isArray(v)) return v.map(valueOf).filter((x) => x != null).join(", ");
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    return null;
  };
  for (const d of objects.values()) {
    if (!d || typeof d !== "object" || Array.isArray(d) || !d.T) continue;
    // A field's value can sit on it or, for widgets of one field, on its parent.
    let v = valueOf(d.V);
    if (v == null) {
      // A checkbox widget whose appearance state says which way it's set.
      if (d.AS?.name != null && !d.Kids) v = d.AS.name;
    }
    const name = nameOf(d);
    if (v != null && name) fields[name] = v;
    else if (name && !(name in fields)) fields[name] = "";
  }
  return fields;
}
