// Dice sounds, modelled rather than recorded: no audio files to load or license.
//
// A die hitting a wooden table is a muffled click (the contact), the die's dull tock, the
// rounded "thock" of its mass knocking the wood (small dice a little higher), and the hollow
// table ringing briefly at its own resonances. Each of those is synthesized once into a small
// bank of variations with an OfflineAudioContext; a roll then just plays bank entries (cheap even
// for a big pool) with a little pitch, loudness and stereo variation, through a short room reverb.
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

// The table: a hollow wooden one. Its top and the air inside ring briefly (wood is well damped)
// at a few fixed low-mid frequencies; every die lands on the same table, so every hit excites the same ones (which is
// what makes it read as one hollow table and not a pitch). [frequency Hz, decay s, weight]
const TABLE = [[92, 0.015, 0.6], [118, 0.018, 1], [186, 0.03, 1], [263, 0.025, 0.85], [342, 0.02, 0.7], [455, 0.016, 0.55], [590, 0.013, 0.4]];
const TABLE_HIT = 0.013;
const TABLE_TICK = 0.0045;

// One impact, synthesized offline. kind "hit" is a die landing; "tick" is an edge touching
// down while it tumbles (lighter contact, less table).
//
// The die is plastic, heavily damped: bursts of noise through low-Q filters, gone in a few
// milliseconds. Only the hollow table rings, briefly, at several low-mid resonances at once.
// (Long high tones are what make an impact sound like metal; a single low pitched thump makes it
// sound like a rubber ball.)
async function renderImpact(sampleRate, kind, size, seed) {
  const r = rng(seed);
  const hit = kind === "hit";
  const length = Math.ceil(sampleRate * 0.12);
  const ac = new OfflineAudioContext(1, length, sampleRate);
  const out = ac.createBiquadFilter();
  out.type = "lowpass";
  out.frequency.value = 2600; // muffle the attack: a thock, not a click
  out.connect(ac.destination);

  // A burst of noise lasting `ms`, decaying fast, through a band-pass filter.
  const burst = (ms, freq, q, gain, at = 0) => {
    const n = Math.ceil((sampleRate * ms) / 1000);
    const buf = ac.createBuffer(1, n, sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (r() * 2 - 1) * Math.exp((-i / n) * 6);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = ac.createGain();
    g.gain.value = gain;
    src.connect(bp).connect(g).connect(out);
    src.start(at);
  };

  // The die: a hard, bright click with two damped body colours (smaller dice brighter).
  const f0 = (700 - 250 * size) * (0.9 + 0.2 * r());
  burst(hit ? 3 : 2, 1500 + 500 * r(), 0.9, hit ? 0.2 : 0.16);
  burst(hit ? 24 : 13, f0, 2.5 + 1.5 * r(), hit ? 1.1 : 0.85);
  burst(hit ? 16 : 9, f0 * (1.55 + 0.2 * r()), 3 + 2 * r(), hit ? 0.4 : 0.28);

  // The thock: the die's mass knocking into the wood, a short rounded low-mid body. Its pitch
  // falls fast (from about 1.6× to its own) and it's gone in a few tens of milliseconds; a pitch
  // that held or ran long would boing like a rubber ball instead.
  const fk = (300 - 45 * size) * (0.92 + 0.16 * r());
  const knock = ac.createOscillator();
  knock.type = "sine";
  knock.frequency.setValueAtTime(fk * 1.6, 0);
  knock.frequency.exponentialRampToValueAtTime(fk, 0.008);
  const kenv = ac.createGain();
  kenv.gain.setValueAtTime(0, 0);
  kenv.gain.linearRampToValueAtTime(hit ? 0.08 : 0.04, 0.0015);
  kenv.gain.setTargetAtTime(0, 0.0015, hit ? 0.006 : 0.004);
  knock.connect(kenv).connect(out);
  knock.start(0);
  knock.stop(0.1);
  // The wood itself: a dry, noisy knock in the mids where wood is loudest. Noise, not a tone, so
  // it sounds like wood rather than ringing.
  burst(hit ? 14 : 8, 430 + 180 * r(), 1.3, hit ? 1.1 : 0.65);
  burst(hit ? 8 : 5, 850 + 250 * r(), 1.8, hit ? 0.25 : 0.18);

  // The table answers: its hollow body rings briefly at its own few resonances (see TABLE).
  // Struck by a short smooth pulse (the die's weight arriving), not noise: noise that short
  // carries a random, often tiny, amount of low end, so the table would come and go.
  const exc = ac.createBuffer(1, Math.ceil(sampleRate * 0.0015), sampleRate);
  const e = exc.getChannelData(0);
  const push = 0.9 + 0.2 * r();
  for (let i = 0; i < e.length; i++) e[i] = push * Math.sin((Math.PI * i) / e.length);
  const amount = hit ? TABLE_HIT : TABLE_TICK;
  for (const [freq, decay, weight] of TABLE) {
    const src = ac.createBufferSource();
    src.buffer = exc;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq * (0.99 + 0.02 * r());
    bp.Q.value = Math.PI * freq * decay; // rings for about `decay` seconds
    const g = ac.createGain();
    g.gain.value = amount * weight * Math.sqrt(bp.Q.value); // narrow bands pass less: make up for it
    src.connect(bp).connect(g).connect(out);
    src.start(0);
  }
  // A landing often clicks twice (a corner, then a face): a quieter second contact.
  if (hit && r() < 0.6) burst(3, f0 * 1.2, 2.5, 0.45, 0.008 + 0.012 * r());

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
      d[i] = lp * Math.exp(-t / 0.05) * 2;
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
    wet.gain.value = 0.07;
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
