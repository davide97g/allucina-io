// Musica e effetti generati con Web Audio: nessun file audio.
// Musica: synthwave scura a 118 BPM (cassa, hi-hat, basso arpeggiato in La minore, pad), più piena in partita.
// Effetti: token mangiati (scala che sale se mangi di fila), scatto (soffio filtrato), allucinazione (glitch),
// colpo a segno quando qualcuno muore contro di te.

let ctx: AudioContext | null = null;
let master: GainNode;
let musicBus: GainNode;
let sfxBus: GainNode;
let noiseBuf: AudioBuffer;
let muted = false;
let full = false;
try {
  muted = localStorage.getItem("al-muted") === "1" || new URLSearchParams(location.search).has("muto");
} catch {
  /* niente */
}

export const BPM = 118;
const BEAT = 60 / BPM;

export function initAudio() {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (nav.audioSession) nav.audioSession.type = "playback"; // iPhone: suona anche col silenzioso
  if (ctx) {
    if (ctx.state === "suspended") void ctx.resume();
    return;
  }
  ctx = new AudioContext();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.6;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  musicBus = ctx.createGain();
  musicBus.gain.value = 0.16;
  musicBus.connect(master);
  sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.7;
  sfxBus.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  // buffer muto dentro il gesto: sblocca l'audio su iOS
  const s = ctx.createBufferSource();
  s.buffer = ctx.createBuffer(1, 1, 22050);
  s.connect(ctx.destination);
  s.start();
  nextNote = ctx.currentTime + 0.1;
  setInterval(schedule, 25);
}

export function toggleMute() {
  muted = !muted;
  try {
    localStorage.setItem("al-muted", muted ? "1" : "0");
  } catch {
    /* niente */
  }
  if (ctx) master.gain.setTargetAtTime(muted ? 0 : 0.6, ctx.currentTime, 0.02);
  return muted;
}
export const isMuted = () => muted;

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

function tone(bus: GainNode, type: OscillatorType, f0: number, f1: number, t: number, dur: number, vol: number, attack = 0.005) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(bus);
  o.start(t);
  o.stop(t + dur + 0.03);
}

function noise(bus: GainNode, t: number, dur: number, vol: number, type: BiquadFilterType, freq: number, q = 0.7, f1 = freq) {
  if (!ctx) return;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (f1 !== freq) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(bus);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.03);
}

// ---------- musica ----------
let nextNote = 0;
let step16 = 0;
let beatAt = 0;
// basso: La minore, Fa, Do, Sol (un accordo ogni battuta)
const ROOTS = [45, 41, 48, 43];
const ARP = [0, 12, 7, 12, 3, 12, 7, 15];
const PAD = [
  [57, 60, 64],
  [53, 57, 60],
  [55, 60, 64],
  [55, 59, 62],
];
function schedule() {
  if (!ctx) return;
  while (nextNote < ctx.currentTime + 0.12) {
    const t = nextNote;
    const bar = Math.floor(step16 / 16) % 4;
    const s = step16 % 16;
    if (s % 4 === 0) {
      beatAt = t;
      if (full || s === 0) {
        tone(musicBus, "sine", 140, 42, t, 0.32, full ? 1.0 : 0.6);
        noise(musicBus, t, 0.03, 0.15, "highpass", 3000);
      }
    }
    if (full) {
      if (s % 2 === 0) noise(musicBus, t, s % 4 === 2 ? 0.09 : 0.03, s % 4 === 2 ? 0.22 : 0.1, "highpass", 8000);
      if (s === 4 || s === 12) noise(musicBus, t, 0.18, 0.35, "bandpass", 1800, 0.8);
    }
    // basso arpeggiato (filtrato, più aperto in partita)
    const n = ROOTS[bar] + ARP[s % 8] - (s % 8 === 0 ? 0 : 12);
    bass(t, hz(n), full ? 1 : 0.55);
    if (s === 0) for (const p of PAD[bar]) pad(t, hz(p));
    step16++;
    nextNote += BEAT / 4;
  }
}
function bass(t: number, f: number, k: number) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.value = f;
  const fl = ctx.createBiquadFilter();
  fl.type = "lowpass";
  fl.Q.value = 6;
  fl.frequency.setValueAtTime(300 + 1400 * k, t);
  fl.frequency.exponentialRampToValueAtTime(180, t + 0.12);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.32 * k, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  o.connect(fl).connect(g).connect(musicBus);
  o.start(t);
  o.stop(t + 0.18);
}
function pad(t: number, f: number) {
  if (!ctx) return;
  const dur = BEAT * 4;
  for (const det of [-6, 6]) {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = f;
    o.detune.value = det;
    const fl = ctx.createBiquadFilter();
    fl.type = "lowpass";
    fl.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.6);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(fl).connect(g).connect(musicBus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
}
export function musicFull(on: boolean) {
  full = on;
}
// 0..1: quanto siamo vicini all'ultimo battito (per far pulsare la scheda)
export function beat(): number {
  if (!ctx) return 0;
  const d = ctx.currentTime - beatAt;
  return d < 0 ? 0 : Math.max(0, 1 - d / 0.25);
}

// ---------- scatto: soffio continuo ----------
let boostNode: { g: GainNode; f: BiquadFilterNode; o: OscillatorNode } | null = null;
export function boostSet(on: boolean) {
  if (!ctx) return;
  if (!boostNode) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.value = 0;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 55;
    const og = ctx.createGain();
    og.gain.value = 0.25;
    o.connect(og).connect(f);
    s.connect(f).connect(g).connect(sfxBus);
    s.start();
    o.start();
    boostNode = { g, f, o };
  }
  const t = ctx.currentTime;
  boostNode.g.gain.setTargetAtTime(on ? 0.22 : 0, t, on ? 0.03 : 0.08);
  boostNode.f.frequency.setTargetAtTime(on ? 2400 : 700, t, 0.15);
  boostNode.o.frequency.setTargetAtTime(on ? 82 : 55, t, 0.2);
}

// ---------- effetti ----------
const PENTA = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24];
let lastEat = 0;
let eatRun = 0;
let eatBudget = 0;
export const sfx = {
  eat(big: boolean) {
    if (!ctx) return;
    const t = ctx.currentTime;
    if (t - lastEat > 0.6) eatRun = 0;
    // al massimo ~22 suoni al secondo, anche se ne mangi 100 in un colpo
    eatBudget = Math.min(4, eatBudget + (t - lastEat) * 22);
    lastEat = t;
    if (eatBudget < 1) return;
    eatBudget -= 1;
    const n = 72 + PENTA[Math.min(PENTA.length - 1, eatRun >> 1)];
    eatRun++;
    tone(sfxBus, big ? "square" : "triangle", hz(n), hz(n + 12), t, big ? 0.09 : 0.06, big ? 0.07 : 0.1);
  },
  die() {
    if (!ctx) return;
    const t = ctx.currentTime;
    // allucinazione: blip a caso sempre più bassi, rumore spezzato, poi il crollo
    for (let i = 0; i < 14; i++) {
      const tt = t + i * 0.035;
      tone(sfxBus, "square", 200 + Math.random() * 1800 * (1 - i / 14), 80 + Math.random() * 400, tt, 0.04, 0.16);
      if (i % 3 === 0) noise(sfxBus, tt, 0.03, 0.4, "bandpass", 500 + Math.random() * 4000, 3);
    }
    tone(sfxBus, "sawtooth", 400, 30, t + 0.4, 0.9, 0.25);
    noise(sfxBus, t + 0.4, 0.9, 0.3, "lowpass", 3000, 1, 80);
  },
  far(dist: number) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const v = Math.max(0, 1 - dist / 40) * 0.12;
    if (v < 0.01) return;
    for (let i = 0; i < 5; i++) tone(sfxBus, "square", 300 + Math.random() * 1200, 120, t + i * 0.04, 0.035, v);
  },
  kill() {
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const n of [57, 64, 69, 72]) tone(sfxBus, "sawtooth", hz(n), hz(n), t, 0.5, 0.06, 0.01);
    tone(sfxBus, "sine", 160, 40, t, 0.4, 0.5);
    noise(sfxBus, t, 0.5, 0.25, "highpass", 5000, 0.7, 12000);
    for (let i = 0; i < 6; i++) tone(sfxBus, "triangle", hz(84 + PENTA[i * 2 % PENTA.length]), hz(84), t + 0.08 + i * 0.05, 0.08, 0.06);
  },
  boostTick() {
    if (!ctx) return;
    noise(sfxBus, ctx.currentTime, 0.05, 0.05, "highpass", 6000);
  },
  select() {
    if (!ctx) return;
    const t = ctx.currentTime;
    tone(sfxBus, "square", hz(76), hz(76), t, 0.05, 0.08);
    tone(sfxBus, "square", hz(83), hz(83), t + 0.05, 0.07, 0.08);
  },
  go() {
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 4; i++) tone(sfxBus, "sawtooth", hz(57 + i * 7), hz(57 + i * 7), t + i * 0.06, 0.2, 0.07);
    noise(sfxBus, t, 0.6, 0.2, "bandpass", 400, 1, 6000);
  },
  overload(on: boolean) {
    if (!ctx) return;
    const t = ctx.currentTime;
    if (on) {
      // sovraccarico: sirena che sale, scarica elettrica, accordo pieno sul colpo
      tone(sfxBus, "sawtooth", 60, 900, t, 1.1, 0.08, 0.4);
      tone(sfxBus, "square", 90, 1400, t + 0.1, 1.0, 0.04, 0.4);
      noise(sfxBus, t, 1.2, 0.18, "bandpass", 300, 1.5, 9000);
      tone(sfxBus, "sine", 140, 35, t + 1.1, 0.7, 0.6);
      for (const n of [45, 52, 57, 64, 69]) tone(sfxBus, "sawtooth", hz(n), hz(n), t + 1.1, 0.9, 0.05, 0.01);
      noise(sfxBus, t + 1.1, 0.5, 0.3, "highpass", 4000, 0.7, 12000);
    } else {
      tone(sfxBus, "sawtooth", 700, 50, t, 0.9, 0.07, 0.01);
      noise(sfxBus, t, 0.6, 0.12, "lowpass", 6000, 0.7, 200);
    }
  },
  record() {
    if (!ctx) return;
    const t = ctx.currentTime;
    [72, 76, 79, 84].forEach((n, i) => tone(sfxBus, "square", hz(n), hz(n), t + i * 0.08, 0.14, 0.08));
  },
};
