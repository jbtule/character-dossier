// Dice sounds, synthesized with Web Audio: no audio files to load or license.
// Each impact is a short burst of filtered noise (the click of plastic on wood) over a brief
// low knock; smaller dice click higher.

let ctx = null;
let noise = null;

/** The shared AudioContext, created and resumed on first use (call from a click). */
export function audioContext() {
  const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function noiseBuffer(ac) {
  if (noise) return noise;
  const length = Math.floor(ac.sampleRate * 0.12);
  noise = ac.createBuffer(1, length, ac.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return noise;
}

/**
 * Schedule one impact at audio time `when`. `strength` 0–1 sets loudness; `size` 0 (small die)
 * to 1 (large) sets pitch.
 */
export function clack(ac, when, strength, size = 0.5) {
  const gain = 0.5 * strength;
  if (gain < 0.01) return;
  const jitter = 0.85 + Math.random() * 0.3;

  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac);
  const band = ac.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = (3400 - 1600 * size) * jitter;
  band.Q.value = 1.4;
  const env = ac.createGain();
  env.gain.setValueAtTime(0, when);
  env.gain.linearRampToValueAtTime(gain, when + 0.002);
  env.gain.exponentialRampToValueAtTime(0.001, when + 0.045 + 0.03 * size);
  src.connect(band).connect(env).connect(ac.destination);
  src.start(when, Math.random() * 0.05, 0.09);

  const knock = ac.createOscillator();
  knock.type = "triangle";
  knock.frequency.setValueAtTime((520 - 260 * size) * jitter, when);
  knock.frequency.exponentialRampToValueAtTime((300 - 160 * size) * jitter, when + 0.05);
  const kenv = ac.createGain();
  kenv.gain.setValueAtTime(0, when);
  kenv.gain.linearRampToValueAtTime(gain * 0.35, when + 0.003);
  kenv.gain.exponentialRampToValueAtTime(0.001, when + 0.07);
  knock.connect(kenv).connect(ac.destination);
  knock.start(when);
  knock.stop(when + 0.08);
}
