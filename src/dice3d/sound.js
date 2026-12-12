// Dice sounds, modelled rather than recorded: no audio files to load or license.
//
// A die hitting a wooden table is a sharp click (the contact), the die itself ringing at a few
// high, inharmonic frequencies for a few hundredths of a second (small dice higher), and the
// table answering with a low, short thump. Each of those is synthesized once into a small bank of
// variations with an OfflineAudioContext; a roll then just plays bank entries (cheap even for a
// big pool) with a little pitch, loudness and stereo variation, through a short room reverb.
// Every function takes any BaseAudioContext, so a roll can also be rendered offline to a file.

const SIZES = [0, 0.5, 1]; // small (d4/d6) … large (d12/d20) dice
const VARIANTS = 4;

/** The shared live AudioContext, created and resumed on first use (call from a click). */
let live = null;
export function audioContext() {
  const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AC) return null;
  live ??= new AC();
  if (live.state === "suspended") live.resume();
  return live;
}

// Small seeded generator so each variation is distinct but the bank is the same every time.
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => ((x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

// One impact, synthesized offline. kind "hit" is a die landing; "tick" is an edge touching
// down while it tumbles (lighter contact, less table).
async function renderImpact(sampleRate, kind, size, seed) {
  const r = rng(seed);
  const hit = kind === "hit";
  const length = Math.ceil(sampleRate * 0.3);
  const ac = new OfflineAudioContext(1, length, sampleRate);
  const out = ac.createGain();
  out.connect(ac.destination);

  // Contact click: a few milliseconds of decaying noise, high-passed.
  const clickLen = Math.ceil(sampleRate * (hit ? 0.006 : 0.003));
  const noise = ac.createBuffer(1, clickLen, sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < clickLen; i++) d[i] = (r() * 2 - 1) * Math.exp((-i / clickLen) * 5);
  const click = ac.createBufferSource();
  click.buffer = noise;
  const hp = ac.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 1200 + 800 * r();
  const clickGain = ac.createGain();
  clickGain.gain.value = hit ? 0.55 : 0.4;
  click.connect(hp).connect(clickGain).connect(out);
  click.start(0);

  // A ringing mode: a sine that starts at once and dies away exponentially.
  const mode = (freq, gain, decay, at = 0) => {
    const osc = ac.createOscillator();
    osc.frequency.value = freq;
    const env = ac.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(gain, at + 0.0006);
    env.gain.setTargetAtTime(0, at + 0.0006, decay);
    osc.connect(env).connect(out);
    osc.start(at);
    osc.stop(at + decay * 8);
  };

  // The die: inharmonic modes of a small hard plastic body.
  const f0 = (3100 - 1300 * size) * (0.94 + 0.12 * r());
  const ratios = [1, 1.47, 1.94, 2.51, 3.08, 3.71];
  ratios.forEach((k, i) => {
    const freq = f0 * k * (0.96 + 0.08 * r());
    if (freq > sampleRate / 2.2) return;
    const gain = (hit ? 0.22 : 0.16) * (0.5 + r()) / (1 + i * 0.6);
    mode(freq, gain, (0.028 - 0.003 * i) * (0.8 + 0.4 * r()) * (hit ? 1 : 0.7));
  });

  // The table: a short low thump with a woody knock above it.
  const body = hit ? 1 : 0.35;
  mode((105 + 40 * r()) * (1 - 0.15 * size), 0.5 * body, 0.045);
  mode((230 + 60 * r()), 0.22 * body, 0.03);
  mode((480 + 140 * r()), 0.12 * body, 0.018);

  const buffer = await ac.startRendering();
  // Normalize so loudness is set only at playback.
  const data = buffer.getChannelData(0);
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < data.length; i++) data[i] *= 0.9 / peak;
  return buffer;
}

// A small wooden room: stereo noise decaying over about half a second, darker as it fades.
function roomImpulse(ac) {
  const length = Math.ceil(ac.sampleRate * 0.5);
  const ir = ac.createBuffer(2, length, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / ac.sampleRate;
      const a = 0.25 + 0.7 * (t / 0.5); // more smoothing (darker) later on
      lp = lp * a + (Math.random() * 2 - 1) * (1 - a);
      d[i] = lp * Math.exp(-t / 0.09) * 2;
    }
  }
  return ir;
}

const banks = new WeakMap();

/**
 * Sounds for an audio context: resolves to { play(kind, when, strength, size, pan) }.
 * The bank is built once per context (a few dozen short renders, well under a second).
 */
export function diceSounds(ac) {
  if (banks.has(ac)) return banks.get(ac);
  const ready = (async () => {
    const bank = { hit: [], tick: [] };
    let seed = 1;
    for (const kind of ["hit", "tick"]) {
      for (const size of SIZES) {
        const set = [];
        for (let v = 0; v < VARIANTS; v++) set.push(await renderImpact(ac.sampleRate, kind, size, seed++ * 7919));
        bank[kind].push(set);
      }
    }
    // bus → (dry + room) → compressor → out
    const bus = ac.createGain();
    const room = ac.createConvolver();
    room.buffer = roomImpulse(ac);
    const wet = ac.createGain();
    wet.gain.value = 0.22;
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.attack.value = 0.002;
    comp.release.value = 0.12;
    const master = ac.createGain();
    master.gain.value = 1.1;
    bus.connect(comp);
    bus.connect(room).connect(wet).connect(comp);
    comp.connect(master).connect(ac.destination);

    return {
      /** Play one impact at audio time `when`; size 0 (small die) … 1 (large); pan −1 … 1. */
      play(kind, when, strength, size = 0.5, pan = 0) {
        if (strength < 0.01) return;
        const sizes = bank[kind];
        const set = sizes[Math.round(Math.min(1, Math.max(0, size)) * (sizes.length - 1))];
        const src = ac.createBufferSource();
        src.buffer = set[Math.floor(Math.random() * set.length)];
        src.playbackRate.value = 0.95 + Math.random() * 0.1;
        const g = ac.createGain();
        g.gain.value = Math.min(1, strength) * (0.85 + Math.random() * 0.3);
        let node = src.connect(g);
        if (ac.createStereoPanner) {
          const p = ac.createStereoPanner();
          p.pan.value = Math.max(-1, Math.min(1, pan));
          node = node.connect(p);
        }
        node.connect(bus);
        src.start(Math.max(when, ac.currentTime));
      },
    };
  })();
  banks.set(ac, ready);
  return ready;
}
