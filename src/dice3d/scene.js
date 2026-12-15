// The 3D dice tray: three.js meshes for each die, a throw animation that lands on the rolled faces,
// and impact sounds. The build bundles this module with three.js; the app imports it only when
// someone first rolls, so the sheet itself never loads WebGL code.
import {
  WebGLRenderer, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, BufferGeometry, Float32BufferAttribute,
  Mesh, MeshStandardMaterial, MeshBasicMaterial, PlaneGeometry, CanvasTexture, SRGBColorSpace, Quaternion,
} from "three";
import { solid, planThrow, pose, throwLength, soundEvents, scatter, restHeight } from "./solids.js";
import { textOn, mix, isHex } from "../color.js";
import { audioContext, diceSounds } from "./sound.js";

// Size of each kind of die relative to a d6, so they read as a set (all scaled to circumradius 1).
const SIZE = { 4: 1.8, 6: 1.35, 8: 1.5, 10: 1.5, 12: 1.45, 20: 1.55 };
const CELL = 128;
const FOV = 30;
// Looking down at the table from about 28° off straight down, so faces turned toward the player (a
// d4's sides) read as well as faces turned up. Same distance as straight above would be.
const CAMERA = [0, -8.7, 16.4];
const SOUND_DICE = 24; // most dice a throw plays sounds for

// ---------- textures ----------

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Each face is drawn in its own cell of one texture: the face's outline with a darker rim, and its
// label centered. UVs map the face's real shape into the cell, so labels aren't stretched.
function faceAtlas(s, labels, color, font) {
  const n = s.faces.length;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const canvas = document.createElement("canvas");
  canvas.width = cols * CELL;
  canvas.height = rows * CELL;
  const g = canvas.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, canvas.width, canvas.height);

  const local = (f, v) => {
    const p = [v[0] - f.center[0], v[1] - f.center[1], v[2] - f.center[2]];
    return [p[0] * f.right[0] + p[1] * f.right[1] + p[2] * f.right[2], p[0] * f.up[0] + p[1] * f.up[1] + p[2] * f.up[2]];
  };
  const extent = Math.max(...s.faces.flatMap((f) => f.verts.map((i) => local(f, s.vertices[i])).flat().map(Math.abs)));
  const k = (0.46 * CELL) / extent;
  const ink = textOn(color);
  const rim = mix(color, "#000000", 0.28);
  const underline = labels.includes("6") && labels.includes("9");
  const uvs = [];

  s.faces.forEach((f, i) => {
    const cx = ((i % cols) + 0.5) * CELL;
    const cy = (Math.floor(i / cols) + 0.5) * CELL;
    const px = f.verts.map((v) => {
      const [x, y] = local(f, s.vertices[v]);
      return [cx + x * k, cy - y * k];
    });
    uvs.push(px.map(([x, y]) => [x / canvas.width, 1 - y / canvas.height]));
    g.beginPath();
    px.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.lineJoin = "round";
    g.lineWidth = CELL * 0.07;
    g.strokeStyle = rim;
    g.stroke();

    // A d4: each corner's number by that corner, its top toward the point, so the three faces
    // around the top point all show the result there.
    if (s.read === "vertex") {
      g.fillStyle = ink;
      g.textAlign = "center";
      g.textBaseline = "middle";
      f.verts.forEach((v, j) => {
        const text = labels[v] ?? "";
        if (!text) return;
        const [vx, vy] = px[j];
        const size = Math.hypot(vx - cx, vy - cy) * 0.42;
        g.save();
        g.translate(cx + (vx - cx) * 0.52, cy + (vy - cy) * 0.52);
        g.rotate(Math.atan2(vx - cx, -(vy - cy)));
        g.font = `700 ${size}px ${font}`;
        g.fillText(text, 0, size * 0.04);
        g.restore();
      });
      return;
    }
    const label = labels[i] ?? "";
    if (!label) return;
    // Largest circle around the center that stays inside the face: the label fits in it.
    let inner = Infinity;
    for (let j = 0; j < px.length; j++) {
      const [ax, ay] = px[j];
      const [bx, by] = px[(j + 1) % px.length];
      const d = Math.abs((bx - ax) * (ay - cy) - (ax - cx) * (by - ay)) / Math.hypot(bx - ax, by - ay);
      inner = Math.min(inner, d);
    }
    let size = inner * 1.15;
    g.font = `700 ${size}px ${font}`;
    const w = g.measureText(label).width;
    if (w > inner * 1.7) size *= (inner * 1.7) / w;
    g.font = `700 ${size}px ${font}`;
    g.fillStyle = ink;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(label, cx, cy + size * 0.04);
    if (underline && (label === "6" || label === "9")) g.fillRect(cx - size * 0.28, cy + size * 0.42, size * 0.56, size * 0.08);
  });

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return { texture, uvs };
}

// A die's mesh: each face fanned into triangles, flat normals, UVs into its atlas cell.
function dieGeometry(s, uvs) {
  const pos = [];
  const nor = [];
  const uv = [];
  s.faces.forEach((f, i) => {
    for (let j = 1; j < f.verts.length - 1; j++) {
      for (const k of [0, j, j + 1]) {
        pos.push(...s.vertices[f.verts[k]]);
        nor.push(...f.normal);
        uv.push(...uvs[i][k]);
      }
    }
  });
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  return geo;
}

function shadowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.5)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

// ---------- the tray ----------

/**
 * A 3D dice tray drawing into `canvas`. Throws WebGL errors from the constructor so the caller can
 * fall back to showing results without it.
 */
export function createTray(canvas) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 2, 0.1, 100);
  camera.position.set(...CAMERA);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  scene.add(new HemisphereLight(0xffffff, 0x8a8070, 1.6));
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(-5, 4, 12);
  scene.add(sun);
  const shadowMap = shadowTexture();
  const atlases = new Map();
  let objects = [];
  let frame = 0;
  let finish = null;

  function clear() {
    cancelAnimationFrame(frame);
    finish?.();
    finish = null;
    for (const o of objects) {
      scene.remove(o.mesh, o.shadow);
      o.mesh.geometry.dispose();
      o.mesh.material.dispose();
      o.shadow.geometry.dispose();
      o.shadow.material.dispose();
    }
    objects = [];
  }

  // `zoom` pulls the camera back (1 = normal) so a big throw fits without shrinking the dice.
  function size(zoom = 1) {
    const w = canvas.clientWidth || 600;
    const h = canvas.clientHeight || 240;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.set(...CAMERA.map((c) => c * zoom));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const halfH = Math.tan((FOV * Math.PI) / 360) * Math.hypot(...CAMERA) * zoom;
    return { halfW: halfH * camera.aspect, halfH };
  }

  function place(o, t) {
    const p = pose(o.plan, t);
    const h = p.position[2];
    o.mesh.position.set(p.position[0], p.position[1], h + o.rest);
    o.mesh.quaternion.copy(new Quaternion(...p.quaternion));
    o.shadow.position.set(p.position[0] + h * 0.15, p.position[1] - h * 0.1, 0.01);
    const spread = 1 + h * 0.25;
    o.shadow.scale.set(o.scale * 2.4 * spread, o.scale * 2.4 * spread, 1);
    o.shadow.material.opacity = 0.9 / (spread * spread);
    return p.done;
  }

  /**
   * Throw dice. `dice` is [{ key, faceCount, labels, color, face }] where `face` is the rolled face
   * index. Resolves when every die has stopped. `motion: false` places them at rest at once;
   * `sound: false` keeps quiet; `zoom` (> 1) pulls the camera back for a big throw.
   */
  async function roll(dice, { motion = true, sound = true, zoom = 1, font = cssVar("--font-ui") || "sans-serif" } = {}) {
    clear();
    await document.fonts?.load?.(`700 40px ${font}`).catch(() => {});
    const { halfW, halfH } = size(zoom);
    const { spots, scale } = scatter(dice.length, halfW, halfH);
    const from = [-halfW - 3, -halfH - 1.5];
    dice.forEach((d, i) => {
      const s = solid(d.faceCount);
      const color = isHex(d.color) ? d.color : "#888888";
      const key = `${d.key}|${color}|${font}`;
      if (!atlases.has(key)) atlases.set(key, faceAtlas(s, d.labels, color, font));
      const { texture, uvs } = atlases.get(key);
      const mesh = new Mesh(dieGeometry(s, uvs), new MeshStandardMaterial({ map: texture, roughness: 0.5, metalness: 0.05, flatShading: true }));
      const dieScale = scale * (SIZE[d.faceCount] ?? 1);
      mesh.scale.setScalar(dieScale);
      const shadow = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false }));
      const plan = planThrow(s, d.face, spots[i], {
        // Not all at once, and not in a neat ripple; a big throw still leaves the hand within ~0.6 s.
        delay: i * Math.min(0.04, 0.6 / dice.length) + Math.random() * 0.18,
        from: [from[0] - spots[i][0] * 0.35, from[1] - spots[i][1] * 0.2],
        height: 3 + Math.random(),
      });
      const o = { mesh, shadow, plan, scale: dieScale, rest: dieScale * restHeight(s, d.face) };
      scene.add(shadow, mesh);
      objects.push(o);
    });

    const end = throwLength(objects.map((o) => o.plan));
    if (!motion) {
      objects.forEach((o) => place(o, end));
      renderer.render(scene, camera);
      return;
    }
    if (sound) {
      // Wait for the sound bank (built when the roller opened, so normally ready) so sound and
      // motion start together.
      const ac = audioContext();
      const sounds = ac && (await diceSounds(ac).catch(() => null));
      if (sounds) {
        const t0 = ac.currentTime + 0.03;
        // A big throw plays a sample of its dice: a hundred sets of clacks at once would be mush.
        const heard = objects.length > SOUND_DICE ? [...objects].sort(() => Math.random() - 0.5).slice(0, SOUND_DICE) : objects;
        for (const e of soundEvents(heard.map((o) => o.plan), halfW)) sounds.play(e.kind, t0 + e.at, e.strength, e.size, e.pan);
      }
    }
    const start = performance.now() + 30;
    await new Promise((resolve) => {
      finish = resolve;
      const tick = () => {
        const t = (performance.now() - start) / 1000;
        const done = objects.map((o) => place(o, t)).every(Boolean);
        renderer.render(scene, camera);
        if (done) {
          finish = null;
          resolve();
        } else frame = requestAnimationFrame(tick);
      };
      tick();
    });
  }

  /** End a throw now: every die drops straight onto its final face, and the sounds stop. */
  function skip() {
    const ac = audioContext();
    if (ac) diceSounds(ac).then((s) => s.stopAll()).catch(() => {});
    if (!finish) return;
    cancelAnimationFrame(frame);
    const end = throwLength(objects.map((o) => o.plan));
    objects.forEach((o) => place(o, end));
    renderer.render(scene, camera);
    const done = finish;
    finish = null;
    done();
  }

  return {
    roll,
    skip,
    /** Build the sound bank ahead of the first roll (call from a click: browsers need one). */
    warmUp: () => {
      const ac = audioContext();
      if (ac) diceSounds(ac).catch(() => {});
    },
    clear: () => {
      clear();
      renderer.render(scene, camera);
    },
  };
}
