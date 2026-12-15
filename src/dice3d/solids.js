// Geometry and motion for 3D dice, as plain math (no three.js) so it's tested in Node.
// The roll is decided first (engine/dice.js); this only works out how each die tumbles so that it
// comes to rest showing that face toward the camera (+Z).
// Vectors are [x, y, z]; quaternions are [x, y, z, w].

// ---------- vectors and quaternions ----------

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a) => scale(a, 1 / len(a));
const mean = (pts) => scale(pts.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]), 1 / pts.length);

export const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export function qAxisAngle(axis, angle) {
  const [x, y, z] = normalize(axis);
  const s = Math.sin(angle / 2);
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
}

/** Rotate vector v by unit quaternion q. */
export function qRotate(q, v) {
  const u = [q[0], q[1], q[2]];
  const t = scale(cross(u, v), 2);
  const r = cross(u, t);
  return [v[0] + q[3] * t[0] + r[0], v[1] + q[3] * t[1] + r[1], v[2] + q[3] * t[2] + r[2]];
}

/** The shortest rotation taking unit vector a to unit vector b. */
export function qFromUnitVectors(a, b) {
  const d = dot(a, b);
  if (d < -1 + 1e-9) {
    // Opposite: turn half way round any axis perpendicular to a.
    const axis = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    return qAxisAngle(axis, Math.PI);
  }
  const c = cross(a, b);
  const q = [c[0], c[1], c[2], 1 + d];
  const n = Math.hypot(...q);
  return q.map((x) => x / n);
}

// ---------- solids ----------

const PHI = (1 + Math.sqrt(5)) / 2;
// Every sign combination of a point, zeros once: signs(1, 0, 2) → [1, 0, 2], [1, 0, −2], [−1, 0, 2], [−1, 0, −2].
const signs = (...vals) => vals.reduce((acc, v) => acc.flatMap((p) => (v === 0 ? [[...p, 0]] : [[...p, v], [...p, -v]])), [[]]);

// Faces of a convex solid from its vertices: every plane through three vertices with all the others
// behind it. Each face lists its vertices counter-clockwise seen from outside.
function hullFaces(vertices) {
  const faces = [];
  const seen = new Set();
  const n = vertices.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    let normal = cross(sub(vertices[j], vertices[i]), sub(vertices[k], vertices[i]));
    if (len(normal) < 1e-9) continue;
    normal = normalize(normal);
    let d = dot(normal, vertices[i]);
    if (d < 0) { normal = scale(normal, -1); d = -d; }
    if (vertices.some((v) => dot(normal, v) > d + 1e-9)) continue;
    const idx = vertices.map((v, m) => [dot(normal, v), m]).filter(([x]) => d - x < 1e-9).map(([, m]) => m);
    const key = idx.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const c = mean(idx.map((m) => vertices[m]));
    const u = normalize(sub(vertices[idx[0]], c));
    const w = cross(normal, u);
    const angle = (m) => {
      const p = sub(vertices[m], c);
      return Math.atan2(dot(p, w), dot(p, u));
    };
    faces.push(idx.sort((x, y) => angle(x) - angle(y)));
  }
  return faces;
}

// Pentagonal trapezohedron (d10): two apexes and a zig-zag ring; each face is a kite. The apex height
// keeps each kite flat: h = a (1 + cos 36°) / (1 − cos 36°) for ring offsets ±a.
function trapezohedron() {
  const a = 0.105;
  const c36 = Math.cos(Math.PI / 5);
  const h = (a * (1 + c36)) / (1 - c36);
  const top = [0, 0, h];
  const bottom = [0, 0, -h];
  const upper = [0, 1, 2, 3, 4].map((i) => [Math.cos((i * 2 * Math.PI) / 5), Math.sin((i * 2 * Math.PI) / 5), a]);
  const lower = [0, 1, 2, 3, 4].map((i) => [Math.cos(((i + 0.5) * 2 * Math.PI) / 5), Math.sin(((i + 0.5) * 2 * Math.PI) / 5), -a]);
  const vertices = [top, bottom, ...upper, ...lower];
  const U = (i) => 2 + (i % 5);
  const L = (i) => 7 + ((i + 5) % 5);
  const faces = [];
  // Apex first: the number on a d10 reads toward the apex of its kite.
  for (let i = 0; i < 5; i++) faces.push([0, U(i), L(i), U(i + 1)]);
  for (let i = 0; i < 5; i++) faces.push([1, L(i + 1), U(i + 1), L(i)]);
  return { vertices, faces };
}

const hull = (vertices, extra) => ({ vertices, faces: hullFaces(vertices), ...extra });

const SOLIDS = {
  // A d4 is read at its top point, not a face: result i is vertex i pointing up, and every face
  // carries three numbers, one by each corner (see `read`).
  4: () => hull([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]], { read: "vertex" }),
  6: () => hull(signs(1, 1, 1), { up: "edge" }),
  8: () => hull([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]),
  10: trapezohedron,
  12: () => hull([...signs(1, 1, 1), ...signs(0, 1 / PHI, PHI), ...signs(1 / PHI, PHI, 0), ...signs(PHI, 0, 1 / PHI)]),
  20: () => hull([...signs(0, 1, PHI), ...signs(1, PHI, 0), ...signs(PHI, 0, 1)]),
};

/** How far a resting die's center sits above the table, at circumradius 1: the face it lies on. */
export const restHeight = (s, index) =>
  s.read === "vertex" ? s.faces.find((f) => !f.verts.includes(index)).inradius : s.faces[index].inradius;

/** Face counts with a 3D shape. Other dice show their result without the 3D roll. */
export const SHAPED = Object.keys(SOLIDS).map(Number);

const cache = new Map();

/**
 * A solid with `faceCount` faces, scaled to circumradius 1:
 * { vertices, faces: [{ verts, normal, center, up, right, inradius }] }.
 * `up` and `right` lie in the face plane: the direction a label's top points, and its right.
 */
export function solid(faceCount) {
  if (cache.has(faceCount)) return cache.get(faceCount);
  const make = SOLIDS[faceCount];
  if (!make) return null;
  const raw = make();
  const r = Math.max(...raw.vertices.map(len));
  const vertices = raw.vertices.map((v) => scale(v, 1 / r));
  const faces = raw.faces.map((f0) => {
    const verts = [...f0];
    const pts = verts.map((i) => vertices[i]);
    const center = mean(pts);
    let normal = normalize(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
    if (dot(normal, center) < 0) {
      normal = scale(normal, -1);
      verts.reverse();
      verts.unshift(verts.pop()); // keep the first vertex first
    }
    const toward = raw.up === "edge" ? mean([vertices[verts[0]], vertices[verts[1]]]) : vertices[verts[0]];
    const up = normalize(sub(toward, center));
    return { verts, normal, center, up, right: cross(up, normal), inradius: dot(center, normal) };
  });
  const s = { faceCount, vertices, faces, read: raw.read ?? "face" };
  cache.set(faceCount, s);
  return s;
}

/**
 * The orientation that rests a solid's face `index` toward the camera (+Z) with its label's top
 * turned `tilt` radians from straight up the screen (+Y). A die read at a vertex (d4) rests with
 * vertex `index` straight up instead, the face opposite it flat on the table, turned `tilt`.
 */
export function restingQuat(s, index, tilt = 0) {
  if (s.read === "vertex") {
    // Point up, then turned so one of the faces around it looks toward the player (−Y, where the
    // camera is), give or take `tilt`: the number by the point is on a face you can read.
    const align = qFromUnitVectors(normalize(s.vertices[index]), [0, 0, 1]);
    const n = qRotate(align, s.faces.find((f) => f.verts.includes(index)).normal);
    const turn = -Math.PI / 2 - Math.atan2(n[1], n[0]) + tilt;
    return qMul(qAxisAngle([0, 0, 1], turn), align);
  }
  const f = s.faces[index];
  const align = qFromUnitVectors(f.normal, [0, 0, 1]);
  const up = qRotate(align, f.up);
  const turn = tilt - Math.atan2(-up[0], up[1]);
  return qMul(qAxisAngle([0, 0, 1], turn), align);
}

// ---------- motion ----------

// A throw, as fractions of its duration:
//   0 – 0.36   a fall from full height, then two small hops (each arc's peak height); the end
//              of each arc is an impact. Dice barely bounce: their edges turn the fall into a
//              tumble, so after the landing it's mostly rolling, not bouncing.
//   0.36 – 1   tumbling across the table, the spin winding down; each edge the die tips over
//              is a small tick (rollTicks).
//   0.86 – 1   a last rock back and forth as it settles.
// `strength` is how hard each landing hits, from a recording of a real d6: the second contact
// (a corner, then the die slapping down onto a face) is nearly as loud as the first.
const ARCS = [
  { end: 0.22, height: 1, strength: 1 },
  { end: 0.31, height: 0.13, strength: 0.85 },
  { end: 0.36, height: 0.035, strength: 0.4 },
];
export const TUMBLE = { from: ARCS.at(-1).end, to: 0.96 };
const SETTLE = 0.86;
// How sharply a die slows down (bigger: more of its travel early). Each die gets its own, so dice
// in one throw don't move in lockstep. Travel and spin share it: a rolling die turns as far as it
// moves, so it stops turning when it stops moving.
const EASE = [1.7, 2.5];
// About how far a die's center sits above the table (world units): rolling a distance d turns
// it d / ROLL_RADIUS radians.
const ROLL_RADIUS = 0.9;

/** Height above the floor at progress s ∈ [0, 1], as a fraction of the throw height. */
export function bounceHeight(s) {
  if (s <= 0) return 1;
  if (s < ARCS[0].end) return 1 - (s / ARCS[0].end) ** 2; // the first fall
  for (let i = 1; i < ARCS.length; i++) {
    if (s < ARCS[i].end) {
      const u = (s - ARCS[i - 1].end) / (ARCS[i].end - ARCS[i - 1].end);
      return ARCS[i].height * 4 * u * (1 - u);
    }
  }
  return 0;
}

/** When each impact happens (progress) and how hard (0–1). */
export const IMPACTS = ARCS.map((a) => ({ at: a.end, strength: a.strength }));

const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Travel (and spin) still to come at progress s, as a fraction of the whole.
const spinLeft = (plan, s) => (1 - s) ** plan.ease;

/**
 * Plan one die's throw. `random` returns numbers in [0, 1) (Math.random is fine: the face is
 * already decided, this only varies the look). Positions are in world units on the table (z up).
 */
export function planThrow(s, faceIndex, end, { random = Math.random, delay = 0, duration = 2.1 + random() * 0.7, from = [-7, -4], height = 3 } = {}) {
  const tilt = (random() - 0.5) * 0.7;
  // Each die comes in at its own angle (up to ±20° off the shared throw), so paths aren't parallel.
  const veer = (random() - 0.5) * 0.7;
  const fromVeered = [from[0] * Math.cos(veer) - from[1] * Math.sin(veer), from[0] * Math.sin(veer) + from[1] * Math.cos(veer)];
  const start = [end[0] + fromVeered[0] + (random() - 0.5) * 1.5, end[1] + fromVeered[1] + (random() - 0.5) * 1.5];
  const dir = normalize([end[0] - start[0], end[1] - start[1], 0]);
  const across = cross([0, 0, 1], dir);
  // How it moves: most dice tumble end over end (spin about the axis across their path), some
  // roll with a twist. All roll forward along the path.
  const twist = random() < 0.7 ? 0.2 : 0.6;
  const sideways = (random() - 0.5) * 0.9;
  const spinAxis = normalize([
    across[0] + dir[0] * sideways,
    across[1] + dir[1] * sideways,
    (random() < 0.5 ? -1 : 1) * twist * (0.4 + random() * 0.6),
  ]);
  return {
    faceIndex,
    faceCount: s.faces.length,
    rest: restingQuat(s, faceIndex, tilt),
    spinAxis,
    // The spin axis drifts round as the die goes (up to ±0.6 rad), so it doesn't turn like a wheel.
    precess: (random() - 0.5) * 1.2,
    // As far as rolling the distance would turn it, plus up to 60% more from the tumble in the air.
    spin: (Math.hypot(end[0] - start[0], end[1] - start[1]) / ROLL_RADIUS) * (1 + random() * 0.6),
    ease: EASE[0] + random() * (EASE[1] - EASE[0]),
    rockAxis: normalize([dir[0] + (random() - 0.5) * 0.5, dir[1] + (random() - 0.5) * 0.5, 0]),
    rock: 0.12 + random() * 0.16,
    start,
    end,
    height: height * (0.7 + random() * 0.6),
    delay,
    duration,
  };
}

/** Where a planned die is at time t (seconds): { position: [x, y, z], quaternion, done }. */
export function pose(plan, t) {
  const s = clamp01((t - plan.delay) / plan.duration);
  const travel = 1 - spinLeft(plan, s);
  const x = plan.start[0] + (plan.end[0] - plan.start[0]) * travel;
  const y = plan.start[1] + (plan.end[1] - plan.start[1]) * travel;
  const z = plan.height * bounceHeight(s);
  // Spin winds down to nothing, so the die finishes exactly at its resting orientation… The
  // angle still to turn shrinks over time, so it's measured backwards (−) from rest: that way the
  // die turns forward about spinAxis, rolling the way it travels.
  const axis = plan.precess ? qRotate(qAxisAngle([0, 0, 1], plan.precess * s), plan.spinAxis) : plan.spinAxis;
  let quaternion = qMul(qAxisAngle(axis, -plan.spin * spinLeft(plan, s)), plan.rest);
  // …after rocking a little as it settles (the rock also dies away to nothing).
  if (s > SETTLE && s < 1) {
    const u = (s - SETTLE) / (1 - SETTLE);
    quaternion = qMul(qAxisAngle(plan.rockAxis, plan.rock * Math.sin(3 * Math.PI * u) * (1 - u) ** 2), quaternion);
  }
  return { position: [x, y, z], quaternion, done: s >= 1 };
}

/**
 * The ticks of a die tumbling on the table: each time it turns far enough to tip over an edge
 * (further for dice with fewer, larger faces), from the last bounce until it stops.
 * Returns [{ at: progress, strength: 0–1 }], fading as it slows.
 */
export function rollTicks(plan) {
  const step = (Math.PI / 2) * Math.sqrt(6 / plan.faceCount);
  const e = plan.ease;
  const turned = (s) => plan.spin * (1 - spinLeft(plan, s));
  const ticks = [];
  const first = turned(TUMBLE.from);
  const speed0 = e * (1 - TUMBLE.from) ** (e - 1);
  for (let k = Math.ceil(first / step); k * step < turned(TUMBLE.to); k++) {
    // Solve turned(s) = k·step for s.
    const at = 1 - (1 - (k * step) / plan.spin) ** (1 / e);
    if (at <= TUMBLE.from) continue;
    const speed = e * (1 - at) ** (e - 1);
    ticks.push({ at, strength: 0.38 * (speed / speed0) }); // real clatter: 0.2–0.4 of a landing
  }
  return ticks;
}

/** Seconds until every die in a set of plans has stopped. */
export const throwLength = (plans) => Math.max(0, ...plans.map((p) => p.delay + p.duration));

/**
 * Every sound a throw makes, in seconds from its start: a hit at each bounce and a tick at each
 * edge while tumbling, quieter for bigger pools (they overlap) and panned by where each die lands
 * (`halfWidth` is the table's half width). Size runs 0 (d4) … 1 (d20) and sets the pitch.
 */
export function soundEvents(plans, halfWidth = 8) {
  const crowd = 1 / Math.sqrt(1 + plans.length / 5);
  return plans.flatMap((p) => {
    const size = Math.min(1, Math.max(0, (p.faceCount - 4) / 16));
    const pan = Math.max(-0.8, Math.min(0.8, p.end[0] / halfWidth));
    const at = (s) => p.delay + s * p.duration;
    return [
      ...IMPACTS.map((im) => ({ kind: "hit", at: at(im.at), strength: im.strength * crowd, size, pan })),
      ...rollTicks(p).map((tk) => ({ kind: "tick", at: at(tk.at), strength: tk.strength * crowd, size, pan })),
    ];
  }).sort((a, b) => a.at - b.at);
}

// ---------- where dice come to rest ----------

/** Resting spots in neat rows across the table (the fallback when a throw is too crowded). */
export function gridLayout(count, halfW, halfH) {
  for (let scale = 1; ; scale *= 0.88) {
    const gap = 3.6 * scale;
    const cols = Math.max(1, Math.floor((2 * halfW - 0.6) / gap));
    const rows = Math.ceil(count / cols);
    if (rows * gap <= 2 * halfH - 0.4 || scale < 0.3) {
      const spots = [];
      for (let i = 0; i < count; i++) {
        const r = Math.floor(i / cols);
        const inRow = Math.min(cols, count - r * cols);
        const c = i % cols;
        spots.push([(c - (inRow - 1) / 2) * gap, ((rows - 1) / 2 - r) * gap]);
      }
      return { spots, scale };
    }
  }
}

// Closest two dice may rest, center to center, at full size (a die is about 2.7 units across).
const MIN_GAP = 2.9;

/**
 * Where dice come to rest: scattered in a loose cluster, not a grid. The cluster grows with the
 * number of dice and sits somewhere a little different each throw; each die lands at a random spot
 * at least MIN_GAP from the others, so none overlap. Crowded throws shrink the dice a little, and
 * fall back to the grid if even that doesn't fit. Returns { spots: [[x, y]], scale }.
 */
export function scatter(count, halfW, halfH, random = Math.random) {
  if (count <= 0) return { spots: [], scale: 1 };
  for (let scale = 1; scale >= 0.3; scale *= 0.88) {
    const gap = MIN_GAP * scale;
    // Keep every die inside the table, with a margin for its size.
    const maxX = halfW - 1.5 * scale;
    const maxY = halfH - 1.4 * scale;
    if (maxX <= 0 || maxY <= 0) continue;
    // A cluster about big enough for the dice; it widens a few times if they won't fit.
    const size = gap * (0.35 + 0.5 * Math.sqrt(count));
    let rx = Math.min(maxX, size * 1.1);
    let ry = Math.min(maxY, size * 0.75);
    for (let attempt = 0; attempt < 6; attempt++) {
      const cx = (random() - 0.5) * 2 * (maxX - rx) * 0.6;
      const cy = (random() - 0.5) * 2 * (maxY - ry) * 0.6;
      const spots = [];
      for (let i = 0; i < count; i++) {
        let placed = false;
        for (let tries = 0; tries < 120 && !placed; tries++) {
          const x = cx + (random() * 2 - 1) * rx;
          const y = cy + (random() * 2 - 1) * ry;
          if (spots.every(([px, py]) => Math.hypot(px - x, py - y) >= gap)) {
            spots.push([x, y]);
            placed = true;
          }
        }
        if (!placed) break;
      }
      if (spots.length === count) return { spots, scale };
      rx = Math.min(maxX, rx * 1.2);
      ry = Math.min(maxY, ry * 1.2);
    }
  }
  return gridLayout(count, halfW, halfH);
}
