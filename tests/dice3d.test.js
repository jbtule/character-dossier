import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";
import { dieFaces } from "../src/engine/dice.js";
import {
  SHAPED, solid, restingQuat, planThrow, pose, throwLength, bounceHeight, IMPACTS, TUMBLE, rollTicks, soundEvents, scatter, gridLayout,
  qRotate, qMul, qAxisAngle, qFromUnitVectors, dot, cross,
} from "../src/dice3d/solids.js";

const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const closeVec = (a, b, eps = 1e-9) => a.every((x, i) => close(x, b[i], eps));
const spec = (id) => loadSpecFile(fileURLToPath(new URL(`../systems/${id}/system.toml`, import.meta.url)));

// Deterministic stand-in for Math.random.
function lcg(seed) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

test("quaternion helpers", () => {
  const q = qAxisAngle([0, 0, 1], Math.PI / 2);
  assert.ok(closeVec(qRotate(q, [1, 0, 0]), [0, 1, 0]));
  assert.ok(closeVec(qRotate(qMul(q, q), [1, 0, 0]), [-1, 0, 0]));
  for (const [a, b] of [[[1, 0, 0], [0, 0, 1]], [[0, 0, -1], [0, 0, 1]], [[0, 0, 1], [0, 0, 1]], [[0.6, 0, 0.8], [0, -1, 0]]]) {
    assert.ok(closeVec(qRotate(qFromUnitVectors(a, b), a), b), `${a} → ${b}`);
  }
});

test("every solid is a closed convex polyhedron with flat, outward faces", () => {
  for (const n of SHAPED) {
    const s = solid(n);
    assert.equal(s.faces.length, n, `d${n} face count`);
    // Euler: V − E + F = 2
    const edges = new Set();
    for (const f of s.faces) f.verts.forEach((v, i) => edges.add([v, f.verts[(i + 1) % f.verts.length]].sort((a, b) => a - b).join("-")));
    assert.equal(s.vertices.length - edges.size + s.faces.length, 2, `d${n} Euler`);
    for (const f of s.faces) {
      assert.ok(f.inradius > 0, `d${n} face points outward`);
      for (const v of f.verts) assert.ok(close(dot(s.vertices[v], f.normal), f.inradius, 1e-9), `d${n} face is flat`);
      for (const v of s.vertices) assert.ok(dot(v, f.normal) <= f.inradius + 1e-9, `d${n} is convex`);
      // Vertices wind counter-clockwise seen from outside.
      const [a, b, c] = f.verts.map((i) => s.vertices[i]);
      assert.ok(dot(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]), f.normal) > 0, `d${n} winding`);
      assert.ok(close(dot(f.up, f.normal), 0) && close(dot(f.right, f.normal), 0) && close(dot(f.up, f.right), 0), `d${n} label axes`);
    }
    // All faces of a fair die are the same distance from its center.
    assert.ok(s.faces.every((f) => close(f.inradius, s.faces[0].inradius, 1e-9)), `d${n} faces equidistant`);
  }
  assert.equal(solid(7), null);
});

test("every die in the shipped specs has a 3D shape", () => {
  for (const s of [spec("eote"), spec("deadlands")]) {
    for (const [id, die] of Object.entries(s.dice)) assert.ok(SHAPED.includes(dieFaces(die).length), `${s.id} ${id}`);
  }
});

// What a die shows: the face toward the camera, or for a d4 (read at a vertex) the point straight up.
const shows = (s, q, i) =>
  s.read === "vertex"
    ? closeVec(qRotate(q, s.vertices[i]), [0, 0, 1], 1e-9)
    : closeVec(qRotate(q, s.faces[i].normal), [0, 0, 1], 1e-9);

test("a d4 rests on a face with the rolled point straight up, its number by that point on every other face", async () => {
  const { restHeight } = await import("../src/dice3d/solids.js");
  const s = solid(4);
  assert.equal(s.read, "vertex");
  for (let i = 0; i < 4; i++) {
    const q = restingQuat(s, i, 0.2);
    assert.ok(shows(s, q, i), `point ${i} up`);
    // The face it lies on is the one without that point, facing straight down.
    const bottom = s.faces.find((f) => !f.verts.includes(i));
    assert.ok(closeVec(qRotate(q, bottom.normal), [0, 0, -1], 1e-9));
    assert.ok(close(restHeight(s, i), bottom.inradius, 1e-12));
    // The three faces in view all have that point as a corner.
    assert.equal(s.faces.filter((f) => f.verts.includes(i)).length, 3);
    // One of them looks toward the player (−Y), give or take the tilt.
    const toward = s.faces.filter((f) => f.verts.includes(i)).map((f) => qRotate(q, f.normal)).map((n) => Math.atan2(n[1], n[0]));
    assert.ok(toward.some((a) => Math.abs(a - (-Math.PI / 2 + 0.2)) < 1e-9), `point ${i} faces the player`);
  }
});

test("a resting die shows the rolled face to the camera, label upright within its tilt", () => {
  for (const n of SHAPED.filter((n) => solid(n).read === "face")) {
    const s = solid(n);
    for (let i = 0; i < n; i++) {
      for (const tilt of [0, 0.3, -0.3]) {
        const q = restingQuat(s, i, tilt);
        assert.ok(closeVec(qRotate(q, s.faces[i].normal), [0, 0, 1], 1e-9), `d${n} face ${i}`);
        const up = qRotate(q, s.faces[i].up);
        assert.ok(close(Math.atan2(-up[0], up[1]), tilt, 1e-9), `d${n} face ${i} tilt`);
        // It's the only face toward the camera.
        const shown = s.faces.map((f) => qRotate(q, f.normal)[2]);
        assert.equal(shown.indexOf(Math.max(...shown)), i);
      }
    }
  }
});

test("a throw ends exactly at rest on the rolled face, on the table, at its spot", () => {
  const random = lcg(1);
  for (const n of SHAPED) {
    const s = solid(n);
    for (let i = 0; i < n; i++) {
      const plan = planThrow(s, i, [i, -i], { random, delay: 0.1 });
      const end = pose(plan, plan.delay + plan.duration);
      assert.ok(end.done);
      assert.ok(closeVec(end.position, [i, -i, 0], 1e-9));
      assert.ok(shows(s, end.quaternion, i), `d${n} face ${i}`);
      assert.ok(closeVec(pose(plan, 99).quaternion, end.quaternion));
      // Before its delay the die waits at the start, high up.
      const before = pose(plan, 0);
      assert.ok(!before.done);
      assert.ok(closeVec(before.position, [...plan.start, plan.height], 1e-9));
    }
  }
});

test("bounces: continuous, never below the table, losing height each time", () => {
  let prev = bounceHeight(0);
  assert.equal(prev, 1);
  for (let k = 1; k <= 1000; k++) {
    const h = bounceHeight(k / 1000);
    assert.ok(h >= 0 && h <= 1);
    assert.ok(Math.abs(h - prev) < 0.02, `jump at ${k / 1000}`);
    prev = h;
  }
  for (const im of IMPACTS) assert.ok(close(bounceHeight(im.at), 0, 1e-9));
  assert.ok(IMPACTS.every((im, i) => i === 0 || (im.at > IMPACTS[i - 1].at && im.strength < IMPACTS[i - 1].strength)));
  assert.equal(bounceHeight(1), 0);
});

test("throwLength is when the last die stops", () => {
  const s = solid(6);
  const plans = [planThrow(s, 0, [0, 0], { delay: 0 }), planThrow(s, 1, [2, 0], { delay: 0.2, duration: 1 })];
  assert.equal(throwLength(plans), Math.max(plans[0].duration, 1.2));
  assert.equal(throwLength([]), 0);
});

test("a throw lasts long enough to watch, tumbling after the bounces", () => {
  const plan = planThrow(solid(6), 0, [0, 0], { random: lcg(3) });
  assert.ok(plan.duration >= 2);
  // On the table (no height) but still turning between the last bounce and the settle.
  const a = pose(plan, (TUMBLE.from + 0.05) * plan.duration);
  const b = pose(plan, (TUMBLE.from + 0.15) * plan.duration);
  assert.equal(a.position[2], 0);
  assert.ok(Math.abs(a.quaternion[3] - b.quaternion[3]) + Math.abs(a.quaternion[0] - b.quaternion[0]) > 0.01);
  // Settling: the rock dies away into the exact resting orientation (no jump at the end).
  const near = pose(plan, 0.999 * plan.duration).quaternion;
  const end = pose(plan, plan.duration).quaternion;
  assert.ok(near.every((x, i) => Math.abs(x - end[i]) < 0.01));
});

test("tumble ticks: during the tumble, slowing down, more for dice with more faces", () => {
  const random = lcg(5);
  const count = {};
  for (const n of SHAPED) {
    const plan = planThrow(solid(n), 0, [0, 0], { random });
    plan.spin = 8 * Math.PI; // same spin and slow-down for a fair comparison
    plan.ease = 2;
    const ticks = rollTicks(plan);
    count[n] = ticks.length;
    assert.ok(ticks.length >= 3, `d${n}: ${ticks.length} ticks`);
    for (let i = 0; i < ticks.length; i++) {
      assert.ok(ticks[i].at > TUMBLE.from && ticks[i].at < TUMBLE.to);
      if (i) {
        assert.ok(ticks[i].at - ticks[i - 1].at > ticks[1].at - ticks[0].at - 1e-9, "gaps widen as it slows");
        assert.ok(ticks[i].strength < ticks[i - 1].strength, "ticks fade");
      }
    }
  }
  assert.ok(count[20] > count[6] && count[6] >= count[4] && count[20] > count[4]);
});

test("sound events: a hit per bounce and ticks per die, in time order, quieter in a crowd", () => {
  const s = solid(6);
  const one = [planThrow(s, 0, [-4, 0], { random: lcg(7) })];
  const ev = soundEvents(one, 8);
  assert.equal(ev.filter((e) => e.kind === "hit").length, IMPACTS.length);
  assert.equal(ev.filter((e) => e.kind === "tick").length, rollTicks(one[0]).length);
  assert.ok(ev.every((e, i) => i === 0 || e.at >= ev[i - 1].at));
  assert.ok(ev.every((e) => e.pan === -0.5 && e.size === 0.125));
  assert.ok(ev.at(-1).at <= throwLength(one));
  const many = Array.from({ length: 10 }, (_, i) => planThrow(s, 0, [i, 0], { random: lcg(i) }));
  assert.ok(soundEvents(many)[0].strength < ev[0].strength);
});

test("dice roll forward along their path, not backwards", () => {
  const random = lcg(11);
  for (const n of SHAPED) {
    for (const end of [[0, 0], [4, 2], [-3, 1]]) {
      const plan = planThrow(solid(n), 0, end, { random });
      const dir = [plan.end[0] - plan.start[0], plan.end[1] - plan.start[1], 0];
      // Rolling forward along dir turns the die about cross(up, dir): its top moves ahead.
      const forward = cross([0, 0, 1], dir);
      for (const s of [0.1, 0.4, 0.6]) {
        const a = pose(plan, s * plan.duration).quaternion;
        const b = pose(plan, (s + 0.01) * plan.duration).quaternion;
        // Rotation from a to b: b · a⁻¹; its axis (times sin of half the angle) is the vector part.
        const step = qMul(b, [-a[0], -a[1], -a[2], a[3]]);
        const sign = step[3] < 0 ? -1 : 1;
        const axis = [step[0] * sign, step[1] * sign, step[2] * sign];
        assert.ok(dot(axis, forward) > 0, `d${n} to ${end} at ${s}: turning backwards`);
      }
    }
  }
});

test("dice in one throw don't spin in lockstep", () => {
  const random = lcg(21);
  const plans = Array.from({ length: 6 }, (_, i) => planThrow(solid(6), 0, [i * 3, 0], { random }));
  // How fast each die is turning (radians per second) at the same moment in the tumble.
  const rate = (p, t) => {
    const a = pose(p, t).quaternion;
    const b = pose(p, t + 0.01).quaternion;
    return (2 * Math.acos(Math.min(1, Math.abs(qMul(b, [-a[0], -a[1], -a[2], a[3]])[3])))) / 0.01;
  };
  const rates = plans.map((p) => rate(p, 1.2));
  assert.ok(Math.max(...rates) > 1.4 * Math.min(...rates), `rates ${rates.map((r) => r.toFixed(1))}`);
  const lengths = plans.map((p) => p.duration);
  assert.ok(Math.max(...lengths) - Math.min(...lengths) > 0.2);
  assert.ok(lengths.every((d) => d >= 2.1 && d <= 2.8));
});

test("throws vary: tumbling, twisting and spinning dice on different paths", () => {
  const random = lcg(33);
  const plans = Array.from({ length: 40 }, () => planThrow(solid(6), 0, [0, 0], { random }));
  const upright = plans.map((p) => Math.abs(p.spinAxis[2]));
  assert.ok(upright.some((z) => z < 0.3), "some tumble end over end");
  assert.ok(upright.some((z) => z > 0.35), "some roll with a twist");
  const heading = plans.map((p) => Math.atan2(p.end[1] - p.start[1], p.end[0] - p.start[0]));
  assert.ok(Math.max(...heading) - Math.min(...heading) > 0.4, "paths aren't parallel");
  const spins = plans.map((p) => p.spin);
  assert.ok(Math.max(...spins) > 1.3 * Math.min(...spins));
  assert.ok(plans.some((p) => Math.abs(p.precess) > 0.3));
});

test("dice turn only as they move: no spinning in place", () => {
  const random = lcg(44);
  for (const n of SHAPED) {
    const plan = planThrow(solid(n), 0, [1, 2], { random });
    const total = Math.hypot(plan.end[0] - plan.start[0], plan.end[1] - plan.start[1]);
    // Up to the settle (where it rocks a little), the spin still to come is the spin times the
    // share of the path still to cover, so it stops turning exactly when it stops moving.
    for (const s of [0.1, 0.3, 0.5, 0.7, 0.8, 0.85]) {
      const p = pose(plan, s * plan.duration);
      const left = Math.hypot(plan.end[0] - p.position[0], plan.end[1] - p.position[1]) / total;
      const q = p.quaternion;
      const r = plan.rest;
      const offRest = qMul(q, [-r[0], -r[1], -r[2], r[3]]); // rotation still to undo
      assert.ok(close(Math.abs(offRest[3]), Math.abs(Math.cos((plan.spin * left) / 2)), 1e-6), `d${n} at ${s}`);
    }
    // No more turning than rolling the distance would give, plus the tumble in the air.
    assert.ok(plan.spin <= (total / 0.9) * 1.6 + 1e-9);
  }
});

test("dice come to rest scattered, not in a grid: on the table and never overlapping", () => {
  const random = lcg(77);
  for (const [count, halfW, halfH] of [[1, 11, 5], [2, 11, 5], [5, 11, 5], [8, 8.6, 4.9], [30, 30, 13], [150, 44, 20]]) {
    for (let trial = 0; trial < 20; trial++) {
      const { spots, scale } = scatter(count, halfW, halfH, random);
      assert.equal(spots.length, count);
      const gap = 2.9 * scale;
      for (const [x, y] of spots) {
        assert.ok(Math.abs(x) <= halfW - 1.5 * scale + 1e-9 && Math.abs(y) <= halfH - 1.4 * scale + 1e-9, `${count} dice: off the table`);
      }
      for (let i = 0; i < spots.length; i++) {
        for (let j = i + 1; j < spots.length; j++) {
          assert.ok(Math.hypot(spots[i][0] - spots[j][0], spots[i][1] - spots[j][1]) >= gap - 1e-9, `${count} dice: overlap`);
        }
      }
    }
  }
});

test("scatter: no rows, a loose cluster for a few dice, and different each throw", () => {
  const random = lcg(5);
  const a = scatter(6, 11, 5, random).spots;
  const b = scatter(6, 11, 5, random).spots;
  // No two dice share a row or column, as they would in a grid.
  const distinct = (v) => new Set(v.map((n) => n.toFixed(3))).size;
  assert.equal(distinct(a.map((p) => p[0])), 6);
  assert.equal(distinct(a.map((p) => p[1])), 6);
  assert.notDeepEqual(a, b);
  // Two dice land near each other, not at opposite ends of the table.
  for (let t = 0; t < 20; t++) {
    const [p, q] = scatter(2, 11, 5, random).spots;
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 9, "two dice flung apart");
  }
  // Seeded: the same throw twice.
  assert.deepEqual(scatter(10, 11, 5, lcg(9)), scatter(10, 11, 5, lcg(9)));
});

test("scatter falls back to the grid when even smaller dice can't be scattered", () => {
  // 200 dice on a tiny table: no random arrangement fits.
  assert.deepEqual(scatter(200, 6, 3, lcg(1)), gridLayout(200, 6, 3));
  assert.deepEqual(scatter(0, 6, 3), { spots: [], scale: 1 });
});
