// Is a schema change compatible? `breakingChanges(old, next)` lists what in `next` would reject a
// document `old` accepted, or drop an id readers rely on: a property removed or renamed, a type narrowed, a const changed, an enum value
// dropped, a range tightened, a pattern changed, a new required key, extra keys no longer allowed.
// Additions (a new optional property, a looser rule) aren't breaking. Used by tools/check-schemas.mjs,
// which a pull request's check runs against the schemas main publishes.

const types = (s) => (s?.type == null ? null : [].concat(s.type));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function breakingChanges(old, next, path = "") {
  const out = [];
  if (!old || typeof old !== "object" || !next || typeof next !== "object") return out;
  const at = (what) => out.push(`${path || "(root)"}: ${what}`);

  const ot = types(old), nt = types(next);
  if (ot && nt) {
    const lost = ot.filter((t) => !nt.includes(t) && !(t === "integer" && nt.includes("number")));
    if (lost.length) at(`no longer accepts ${lost.join(", ")}`);
  } else if (!ot && nt) at(`now must be ${nt.join(" or ")}`);
  if ("const" in old ? !same(old.const, next.const) : "const" in next) at(`const ${JSON.stringify(old.const)} → ${JSON.stringify(next.const)}`);
  if (next.enum) {
    if (!old.enum) at("now limited to listed values");
    else for (const v of old.enum) if (!next.enum.some((w) => same(v, w))) at(`no longer allows ${JSON.stringify(v)}`);
  }
  for (const k of ["minimum", "minLength", "minItems"]) {
    if (next[k] != null && (old[k] == null || next[k] > old[k])) at(`${k} ${old[k] ?? "none"} → ${next[k]}`);
  }
  for (const k of ["maximum", "maxLength", "maxItems"]) {
    if (next[k] != null && (old[k] == null || next[k] < old[k])) at(`${k} ${old[k] ?? "none"} → ${next[k]}`);
  }
  if (next.pattern != null && next.pattern !== old.pattern) at(`pattern ${old.pattern ?? "none"} → ${next.pattern}`);
  for (const r of next.required ?? []) if (!(old.required ?? []).includes(r)) at(`now requires ${r}`);
  if (next.uniqueItems && !old.uniqueItems) at("items must now be unique");

  // Properties: a named one removed (or renamed) is breaking even where extra keys are still
  // allowed: files keep validating, but the id readers look for is gone.
  const oldProps = old.properties ?? {}, nextProps = next.properties ?? {};
  for (const [k, v] of Object.entries(oldProps)) {
    if (k in nextProps) out.push(...breakingChanges(v, nextProps[k], `${path}.${k}`));
    else at(`property ${k} removed`);
  }
  if (old.additionalProperties !== false && next.additionalProperties === false) at("extra keys no longer allowed");
  else if (typeof old.additionalProperties === "object" && typeof next.additionalProperties === "object") {
    out.push(...breakingChanges(old.additionalProperties, next.additionalProperties, `${path}.*`));
  }
  if (old.items && next.items) out.push(...breakingChanges(old.items, next.items, `${path}[]`));
  (old.oneOf ?? []).forEach((o, i) => next.oneOf?.[i] && out.push(...breakingChanges(o, next.oneOf[i], `${path}|${i}`)));
  return out;
}

/** The versions a schema carries: a breaking change is allowed only when one of them goes up. */
export const versionsOf = (schema) => ({
  format: schema["x-format"] ?? null,
  sheet: schema["x-sheet-version"] ?? null,
  broadcast: schema.properties?.version?.const ?? null,
});

/** Did any version go up between two schemas? */
export function versionBumped(old, next) {
  const a = versionsOf(old), b = versionsOf(next);
  return Object.keys(a).some((k) => a[k] != null && b[k] != null && b[k] > a[k]);
}
