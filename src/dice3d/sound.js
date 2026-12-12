// Dice sounds, modelled rather than recorded: no audio files to load or license.
//
// The model is fitted to a recording of a real d6 rolled onto a hollow plywood game board. A
// landing there is a bright plastic clack (most of its energy at 2–5 kHz, at a few resonances
// of the die) over a short ~165 Hz thump from the hollow board, which is the "thock"; it falls
// 20 dB in about 20 ms. Contacts while the die tumbles are lighter and more mid-range, with less
// board. Each kind of impact is a list of parts (PARTS) synthesized once into a small bank of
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
  // iOS treats web audio as ambient by default, so the ring/silent switch mutes it. The dice have
  // their own sound button, so ask for a playback session, which the switch doesn't mute (Safari
  // 16.4+; other browsers ignore it). Set before the context starts, so it takes effect.
  const session = globalThis.navigator?.audioSession;
  if (session && session.type !== "playback") {
    try {
      session.type = "playback";
    } catch {
      // Not allowed here: keep the default.
    }
  }
  live ??= new AC();
  if (live.state === "suspended") live.resume();
  return live;
}

// Small seeded generator so each variation is distinct but the bank is the same every time.
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => ((x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

/**
 * The parts of each kind of impact: "hit" is a die landing, "tick" an edge touching down as it
 * tumbles. Each part is either
 *   { f, ring, gain, board? }  a resonance at f Hz ringing for about `ring` seconds, or
 *   { f, q, decay, gain }      noise through a band-pass at f Hz, dying away with time constant
 *                              `decay` seconds.
 * `board` parts belong to the board (same pitch whatever the die); the rest are the die's and sit
 * a little lower for bigger dice. Frequencies come from the recording; gains and times were
 * fitted to it (energy per octave, and 20 dB of fade in about 20 ms). Exported so the fit can be
 * re-run.
 */
export const PARTS = {
  hit: [
    { f: 165, ring: 0.022, gain: 0.32, board: true }, // the hollow board's thump: the "thock"
    { f: 600, q: 3, decay: 0.0131, gain: 1.88 },
    { f: 1100, q: 3, decay: 0.0131, gain: 1.15 },
    // The die's clack: broad bands of noise around its resonances. (As narrow ringing tones,
    // these sounded like tin: plastic is too damped to ring that purely.)
    { f: 2050, q: 10, decay: 0.0131, gain: 2.24 },
    { f: 2650, q: 10, decay: 0.0109, gain: 1.55 },
    { f: 3300, q: 10, decay: 0.00879, gain: 1.44 },
    { f: 4200, q: 3, decay: 0.00657, gain: 1.87 }, // the sharp edge of the contact
  ],
  tick: [
    { f: 165, ring: 0.02, gain: 0.207, board: true },
    { f: 650, q: 2.5, decay: 0.0142, gain: 2.53 },
    { f: 1050, q: 2.5, decay: 0.0142, gain: 1.31 },
    { f: 2000, q: 9, decay: 0.0115, gain: 1.65 },
    { f: 3200, q: 2, decay: 0.00713, gain: 0.787 },
  ],
};

// One impact, synthesized offline.
async function renderImpact(sampleRate, kind, size, seed) {
  const r = rng(seed);
  const ac = new OfflineAudioContext(1, Math.ceil(sampleRate * 0.12), sampleRate);
  const out = ac.createBiquadFilter();
  out.type = "lowpass";
  out.frequency.value = 6000; // the recording has almost nothing above 6 kHz
  out.connect(ac.destination);
  const dieScale = (1.08 - 0.25 * size) * (0.95 + 0.1 * r()); // bigger dice a little lower

  // What sets a part going. The board's resonance is struck by a short smooth pulse (noise that
  // short would carry a random amount of low end); the die's by a 1 ms tick of noise. Noise parts
  // are noise dying away with time constant `decay`.
  const pulse = (ms) => {
    const n = Math.max(2, Math.ceil((sampleRate * ms) / 1000));
    const buf = ac.createBuffer(1, n, sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.sin((Math.PI * i) / n);
    return buf;
  };
  const noise = (decay) => {
    const n = Math.max(2, Math.ceil(sampleRate * decay * 5));
    const buf = ac.createBuffer(1, n, sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (r() * 2 - 1) * Math.exp(-i / (sampleRate * decay));
    return buf;
  };

  for (const part of PARTS[kind]) {
    const f = part.f * (part.board ? 0.98 + 0.04 * r() : dieScale);
    const src = ac.createBufferSource();
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = f;
    const g = ac.createGain();
    const vary = 0.85 + 0.3 * r();
    if (part.ring) {
      src.buffer = part.board ? pulse(1.5) : noise(0.0003);
      bp.Q.value = Math.PI * f * part.ring; // rings for about `ring` seconds
      g.gain.value = part.gain * vary * Math.sqrt(bp.Q.value); // narrow bands pass less: make up for it
    } else {
      src.buffer = noise(part.decay);
      bp.Q.value = part.q;
      g.gain.value = part.gain * vary;
    }
    src.connect(bp).connect(g).connect(out);
    src.start(0);
  }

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
    wet.gain.value = 0.12;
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

    const playing = new Set(); // scheduled or sounding, so a skipped throw can be silenced
    return {
      /** Stop every impact that is playing or scheduled. */
      stopAll() {
        for (const src of playing) {
          try {
            src.stop();
          } catch {
            // already stopped
          }
        }
        playing.clear();
      },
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
        playing.add(src);
        src.onended = () => playing.delete(src);
        src.start(Math.max(when, ac.currentTime));
      },
    };
  })();
  banks.set(ac, ready);
  return ready;
}
