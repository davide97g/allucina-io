import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { World, Snake, R, SEG, START_LEN, BOT_NAMES, CELL, GN, GO, radiusOf, type Ev, type Cause } from "./world";
import { SKINS, SKIN_DESC, foodColor, makeGround, makeWall, makeDecor, SnakeMesh, DotMesh, GlyphMesh, GlitchShader, makeLabel } from "./gfx";
import { initAudio, toggleMute, isMuted, sfx, boostSet, musicFull, beat } from "./audio";
import * as scores from "./scores";
import { Net, type EndInfo, type LobbyInfo, type RosterEntry } from "./net";

const qs = new URLSearchParams(location.search);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const AUTOPILOT = qs.has("bot"); // il mio serpente lo guida l'IA (test, video)
const N_BOTS = qs.has("bots") ? Math.max(0, Math.min(40, Number(qs.get("bots")) || 0)) : 14;
const CAM_ZOOM = Number(qs.get("zoom")) || 1;
const hasPad = matchMedia("(pointer: coarse)").matches || qs.has("touch");

// ---------- renderer ----------
const canvas = $<HTMLCanvasElement>("game");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !hasPad, preserveDrawingBuffer: qs.has("shot"), powerPreference: "high-performance" });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020406);
const camera = new THREE.PerspectiveCamera(50, 1, 1, 900);
scene.add(new THREE.HemisphereLight(0x9fdcff, 0x101018, 1.2));
const key = new THREE.DirectionalLight(0xc8f4ff, 2.2);
key.position.set(-40, 80, 30);
scene.add(key);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.45, 0.55);
composer.addPass(bloom);
const glitch = new ShaderPass(GlitchShader);
glitch.enabled = false;
composer.addPass(glitch);
composer.addPass(new OutputPass());

function resize() {
  const w = canvas.clientWidth || innerWidth;
  const h = canvas.clientHeight || innerHeight;
  const pr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.4e6 / (w * h)));
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(pr);
  composer.setSize(w, h);
  const bs = hasPad ? 0.25 : 0.5;
  bloom.resolution.set(w * pr * bs, h * pr * bs);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

// ---------- scena fissa ----------
const ground = makeGround();
scene.add(ground.mesh);
const wall = makeWall();
scene.add(wall.mesh);
const decor = makeDecor(7);
scene.add(decor.group);
const snakeMesh = new SnakeMesh(40000);
scene.add(snakeMesh.halo, snakeMesh.body);
const glyphMesh = new GlyphMesh(12000);
scene.add(glyphMesh.mesh);
document.fonts?.ready.then(() => glyphMesh.draw());
const foodMesh = new DotMesh(16000, false, 0);
scene.add(foodMesh.mesh);
const fxMesh = new DotMesh(6000, true, 3);
scene.add(fxMesh.mesh);

// colori lineari: pelli e cibo
const lin = (hex: number) => new THREE.Color(hex);
const skinC = SKINS.map((s) => lin(s.c));
const skinC2 = SKINS.map((s) => lin(s.c2));
const foodRGB: number[][] = [];
for (let c = 0; c < 8 + SKINS.length; c++) {
  const k = lin(foodColor(c));
  foodRGB.push([k.r, k.g, k.b]);
}

// ---------- stato ----------
type State = "title" | "play" | "dead" | "over" | "pause" | "lobby";
let state: State = "title";
let mode: "solo" | "online" = "solo";
let world = new World(1);
let me: Snake | null = null;
let follow: Snake | null = null;
let net: Net | null = null;
let startT = 0;
let overAt = 0;
let skin = 0;
try {
  skin = Math.max(0, Math.min(SKINS.length - 1, Number(localStorage.getItem("al-skin")) || 0));
} catch {
  /* niente */
}
if (qs.has("skin")) skin = Math.max(0, Math.min(SKINS.length - 1, Number(qs.get("skin")) || 0));

type View = { label: THREE.Sprite; name: string };
let views: View[] = [];
type Corpse = { pts: Float32Array; n: number; r: number; skin: number; seq: number; t: number };
const corpses: Corpse[] = [];
type Ghost = { x: number; y: number; c: number; big: number; size: number; id: number; t: number };
const ghosts: Ghost[] = [];
type Part = { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; r: number; g: number; b: number; gl: number };
const parts: Part[] = [];

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function myName() {
  return scores.player().nick || "Tu";
}

function buildViews() {
  for (const v of views) {
    scene.remove(v.label);
    v.label.material.map?.dispose();
    v.label.material.dispose();
  }
  views = world.snakes.map((s) => {
    const label = makeLabel(s.name, SKINS[s.skin].c, s === me);
    scene.add(label);
    return { label, name: s.name };
  });
}

function newWorld(withPlayer: boolean) {
  const seed = Number(qs.get("seed")) || Math.floor(Math.random() * 1e9);
  world = new World(seed);
  if (qs.has("overload")) world.ovNext = Number(qs.get("overload")) || 3; // test e video: sovraccarico dopo N secondi
  me = null;
  corpses.length = 0;
  ghosts.length = 0;
  parts.length = 0;
  if (withPlayer) {
    me = world.add(myName(), skin, true, AUTOPILOT, Number(qs.get("len")) || START_LEN);
    if (AUTOPILOT) me.ai = { ...world.makeAi(), skill: 1, aggr: 0.9 };
  }
  const names = shuffle(BOT_NAMES.slice());
  const skins = shuffle(SKINS.map((_, i) => i).filter((i) => i !== skin));
  for (let i = 0; i < N_BOTS; i++) world.add(names[i % names.length], skins[i % skins.length], false, true, START_LEN + Math.floor(world.rng() ** 2.5 * 900));
  world.events.length = 0;
  const t = Number(qs.get("t") || 0);
  for (let k = 0; k < t * 60; k++) {
    world.step(1 / 60);
    world.events.length = 0;
  }
  buildViews();
  follow = me ?? biggest();
  if (follow) camT.set(follow.x, 0, follow.y);
  placeCamera(100);
}

// sul titolo la camera segue un serpente "anteprima" vestito con la pelle scelta
let preview: Snake | null = null;
function setPreview() {
  if (state !== "title") return;
  if (!preview || !preview.alive || preview.human) preview = biggest();
  if (!preview) return;
  if (preview.skin !== skin) {
    preview.skin = skin;
    const i = world.snakes.indexOf(preview);
    const v = views[i];
    if (v) {
      scene.remove(v.label);
      v.label.material.map?.dispose();
      v.label.material.dispose();
      v.label = makeLabel(preview.name, SKINS[skin].c, false);
      scene.add(v.label);
    }
  }
  follow = preview;
}

function biggest(): Snake | null {
  let b: Snake | null = null;
  for (const s of world.snakes) if (s.alive && (!b || s.L > b.L)) b = s;
  return b;
}

// ---------- partite ----------
function play() {
  leaveNet();
  mode = "solo";
  initAudio();
  hideScreens();
  newWorld(true);
  begin();
}

function begin() {
  state = "play";
  startT = world.t;
  musicFull(true);
  milestone = 0;
  lastRank = 99;
  glitchAmt = 0;
  $("feed").innerHTML = "";
  $("live").hidden = false;
  $("stats").hidden = false;
  $("minimap").hidden = false;
  sfx.go();
  showToast("VIA!");
}

function hideScreens() {
  for (const id of ["title", "over", "pause", "lobby"]) $(id).hidden = true;
}

function leaveNet() {
  if (net) net.close();
  net = null;
}

function playOnline() {
  leaveNet();
  mode = "online";
  initAudio();
  sfx.select();
  hideScreens();
  $("lobby").hidden = false;
  $("lobby-status").textContent = "Mi collego…";
  $("lobby-status").classList.remove("go");
  $("lobby-count").textContent = "";
  $("lobby-list").innerHTML = "";
  state = "lobby";
  const p = scores.player();
  const n = new Net(p.id, p.nick || "", skin);
  net = n;
  n.onLobby = (l) => n === net && showLobby(l);
  n.onStart = (you, seed, roster, ev) => n === net && startOnline(n, you, seed, roster, ev);
  n.onEnd = (e) => n === net && endOnline(e);
  n.onError = (msg) => {
    if (n !== net) return;
    leaveNet();
    if (state === "lobby") toTitle();
    showToast(msg);
  };
  n.onClose = () => {
    if (n !== net) return;
    net = null;
    if (state === "lobby") {
      toTitle();
      showToast("Server non raggiungibile");
    } else if (state === "play" || state === "dead") overOnline("CONNESSIONE PERSA", "Il server non risponde più", false);
  };
}

function showLobby(l: LobbyInfo) {
  if (state !== "lobby") return;
  const n = l.players.length;
  const missing = Math.max(0, l.min - n);
  $("lobby-status").textContent = l.left !== null ? `Si parte tra ${l.left}…` : missing === 1 ? "Manca 1 giocatore" : `Mancano ${missing} giocatori`;
  $("lobby-status").classList.toggle("go", l.left !== null);
  $("lobby-count").textContent = `${n}/${l.max} · minimo ${l.min} veri, il resto bot`;
  const list = $("lobby-list");
  list.innerHTML = "";
  for (const pl of l.players) {
    const li = document.createElement("li");
    const c = document.createElement("i");
    c.className = "swatch";
    c.style.setProperty("--c", `#${new THREE.Color(SKINS[pl.skin]?.c ?? 0xffffff).getHexString()}`);
    li.append(c, document.createTextNode(pl.nick || "senza nick"));
    list.append(li);
  }
  for (let i = n; i < l.max; i++) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = i < l.min ? "in attesa…" : "bot";
    list.append(li);
  }
  if (l.left !== null && l.left <= 3) sfx.select();
}

function startOnline(n: Net, you: number, seed: number, roster: RosterEntry[], ev: Ev[]) {
  hideScreens();
  world = new World(seed, { mirror: true });
  me = null;
  corpses.length = 0;
  ghosts.length = 0;
  parts.length = 0;
  for (const r of roster) {
    const s = world.add(r.name, r.skin, !r.bot, false);
    if (r.id === you) me = s;
  }
  n.attach(world);
  for (const e of ev) world.replay(e);
  world.events.length = 0;
  buildViews();
  follow = me ?? biggest();
  if (follow) camT.set(follow.x, 0, follow.y);
  placeCamera(100);
  begin();
}

function endOnline(e: EndInfo) {
  net?.flush();
  for (const ev of world.events) handle(ev);
  world.events.length = 0;
  if (state === "over" && $("retry").textContent === "RINASCI") {
    // ero già morto: la stanza ha chiuso, rinascere non si può più
    $("retry").textContent = "NUOVA PARTITA";
  }
  if (state !== "play" || !me) return;
  const top = e.top[0];
  const w = top ? world.snakes[top.id - 1] : null;
  const won = w === me;
  overOnline(won ? "SEI IL MODELLO PIÙ GRANDE!" : "TEMPO SCADUTO", w ? `Il più lungo: ${w.name}` : "Partita finita", false);
  if (won) sfx.record();
}

function overOnline(reason: string, why: string, canRespawn: boolean) {
  if (!me) return;
  state = "over";
  overAt = performance.now();
  boostSet(false);
  $("reason").textContent = reason;
  $("why").textContent = why;
  $("retry").textContent = canRespawn ? "RINASCI" : "NUOVA PARTITA";
  finish();
}

function retry() {
  if (mode === "online") {
    if (net && $("retry").textContent === "RINASCI") {
      net.respawn();
      hideScreens();
      state = "play";
      startT = world.t;
      milestone = 0;
      return;
    }
    playOnline();
  } else play();
}

function toTitle() {
  leaveNet();
  mode = "solo";
  musicFull(false);
  boostSet(false);
  hideScreens();
  $("title").hidden = false;
  $("live").hidden = true;
  $("stats").hidden = true;
  $("minimap").hidden = true;
  state = "title";
  preview = null;
  newWorld(false);
  setPreview();
  refreshSkin();
  loadBoard($("board-title-list"));
}

// ---------- eventi: effetti, notizie, fine ----------
let glitchAmt = 0;
let slowUntil = 0;
let shake = 0;
let milestone = 0;
let lastRank = 99;
const MILESTONES = [100, 250, 500, 1000, 2500, 5000, 10000];

function causeText(cause: Cause, by: Snake | null) {
  if (cause === "border") return "è uscito dal chip";
  if (cause === "quit") return "si è scollegato";
  return by ? `ha allucinato contro <b>${esc(by.name)}</b>` : "ha allucinato";
}

let overT = 0; // 0..1, quanto è acceso il sovraccarico (la grafica lo segue piano)
function handle(e: Ev) {
  if (e.type === "overload") {
    if (state === "title" || state === "lobby") return;
    sfx.overload(!!e.on);
    if (e.on) {
      showToast("CHIP OVERLOAD");
      glitchAmt = Math.max(glitchAmt, 0.7);
      feed("<b>CHIP OVERLOAD</b>: la scheda scarica token grossi, mangia!");
    } else feed("Sovraccarico finito");
    return;
  }
  if (e.type === "eat") {
    const s = world.snakes[e.id - 1];
    if (s && inView(e.x, e.y, 4)) ghosts.push({ x: e.x, y: e.y, c: e.c, big: e.big, size: foodSize(e.v, e.big), id: e.id, t: 0 });
    if (s === me) sfx.eat(!!e.big);
    return;
  }
  if (e.type === "spawn") {
    const s = world.snakes[e.id - 1];
    if (s && inView(e.x, e.y, 10)) burst(e.x, e.y, s.skin, 40, 0.5);
    return;
  }
  if (e.type !== "death") return;
  const s = world.snakes[e.id - 1];
  if (!s) return;
  const by = e.by && e.by !== e.id ? world.snakes[e.by - 1] : null;
  // il corpo si sfalda: copia dei punti per l'animazione
  const n = s.n;
  const pts = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) (pts[i * 2] = s.px(i)), (pts[i * 2 + 1] = s.py(i));
  corpses.push({ pts, n, r: s.r, skin: s.skin, seq: s.seq, t: 0 });
  const near = inView(s.x, s.y, 12);
  if (near) {
    for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 70))) burst(s.px(i), s.py(i), s.skin, 3, 1);
    burst(s.x, s.y, s.skin, 40, 1.4);
  }
  if (s === me) feed(causeText(e.cause, by).replace(/^ha /, "Hai ").replace(/^è /, "Sei ").replace(/^si è/, "Ti sei"));
  else if (state === "play" || state === "dead") feed(`<b>${esc(s.name)}</b> ${causeText(e.cause, by)}`);
  if (state !== "play") return;
  if (s === me) return meDied(e.cause, by);
  if (me && by === me) {
    sfx.kill();
    hype("ALLUCINAZIONE INDOTTA!");
    hype(`${s.name} è giù`, true);
    shake = 0.5;
    glitchAmt = Math.max(glitchAmt, 0.35);
  } else if (me && near) sfx.far(Math.hypot(s.x - me.x, s.y - me.y));
}

function meDied(cause: Cause, by: Snake | null) {
  if (!me) return;
  state = "dead";
  sfx.die();
  boostSet(false);
  glitchAmt = 1.3;
  shake = 1.2;
  slowUntil = performance.now() + 900;
  const why = cause === "border" ? "Sei uscito dal chip." : by ? `Hai toccato ${by.name}.` : "Hai toccato un altro serpente.";
  setTimeout(() => {
    if (state !== "dead") return;
    state = "over";
    overAt = performance.now();
    $("reason").textContent = "HAI ALLUCINATO!";
    $("why").textContent = why;
    $("retry").textContent = mode === "online" ? "RINASCI" : "RIPROVA";
    finish();
    // pilota automatico (video, prove lunghe): si riparte da solo
    if (AUTOPILOT && mode === "solo" && !qs.has("stop")) setTimeout(() => state === "over" && play(), 3000);
  }, 1400);
}

async function finish() {
  if (!me) return;
  hideScreens();
  $("over").hidden = false;
  $("retry-hint").hidden = hasPad;
  const peak = Math.floor(me.peak);
  const secs = Math.round(world.t - startT);
  $("final").textContent = String(peak);
  $("final-sub").textContent = `token di lunghezza massima · ${me.kills} ${me.kills === 1 ? "allucinazione indotta" : "allucinazioni indotte"} · ${secs}s`;
  let best = 0;
  try {
    best = Number(localStorage.getItem("al-best")) || 0;
  } catch {
    /* niente */
  }
  const rec = peak > best;
  if (rec) {
    try {
      localStorage.setItem("al-best", String(peak));
    } catch {
      /* niente */
    }
    best = peak;
    sfx.record();
  }
  const fb = $("final-best");
  fb.textContent = rec ? `NUOVO RECORD!` : `Record ${best}`;
  fb.classList.toggle("record", rec);
  $("rank").textContent = "";
  $("board-over").innerHTML = "";
  if (AUTOPILOT || qs.has("noscore")) return loadBoard($("board-over"));
  const rank = await scores.submit(peak, me.kills, secs);
  if (rank) $("rank").textContent = `Sei ${rank}° in classifica`;
  loadBoard($("board-over"));
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
async function loadBoard(el: HTMLElement) {
  const b = await scores.board(5);
  if (!b) {
    el.innerHTML = `<li class="empty">classifica non raggiungibile</li>`;
    return;
  }
  if (!b.rows.length) {
    el.innerHTML = `<li class="empty">ancora nessuno: sii il primo</li>`;
    return;
  }
  el.innerHTML = b.rows.map((r) => `<li class="${r.me ? "me" : ""}"><span>${r.rank}</span><em>${r.me ? "TU" : esc(scores.displayName(r))}</em><b>${r.score}</b></li>`).join("");
  if (b.me && b.me.rank && !b.rows.some((r) => r.me)) el.innerHTML += `<li class="me"><span>${b.me.rank}</span><em>TU</em><b>${b.me.score}</b></li>`;
}

function hype(text: string, small = false) {
  const box = $("hypes");
  for (const old of box.querySelectorAll(small ? ".hype.small" : ".hype:not(.small)")) old.remove();
  const d = document.createElement("div");
  d.className = small ? "hype small" : "hype";
  d.textContent = text;
  box.append(d);
  setTimeout(() => d.remove(), 1700);
}

function feed(html: string) {
  const ul = $("feed");
  const li = document.createElement("li");
  li.innerHTML = html;
  ul.append(li);
  while (ul.children.length > (hasPad ? 2 : 4)) ul.firstElementChild!.remove();
  setTimeout(() => li.classList.add("out"), 3500);
  setTimeout(() => li.remove(), 4000);
}

function showToast(text: string) {
  const t = $("toast");
  t.textContent = text;
  t.classList.remove("go");
  void t.offsetWidth;
  t.classList.add("go");
}

// ---------- camera ----------
const camT = new THREE.Vector3();
let camH = 30;
const FOV_T = Math.tan(((50 / 2) * Math.PI) / 180);
function viewHeight(s: Snake | null) {
  const r = s ? s.r : radiusOf(START_LEN);
  const grow = 1 + (r / radiusOf(START_LEN) - 1) * 0.85;
  const halfH = 12;
  const halfW = 14;
  return Math.max(halfH / FOV_T, halfW / (FOV_T * camera.aspect)) * grow * CAM_ZOOM * (state === "title" ? 1.25 : 1);
}
function placeCamera(dt: number) {
  const f = follow && (follow.alive || state === "dead" || state === "over") ? follow : null;
  if (state === "title" && (!follow || !follow.alive)) follow = biggest();
  const k = 1 - Math.exp(-dt * 7);
  if (f) {
    const lead = state === "play" ? 1.5 : 0;
    camT.x += (f.x + Math.cos(f.a) * lead - camT.x) * k;
    camT.z += (f.y + Math.sin(f.a) * lead - camT.z) * k;
  }
  const want = viewHeight(f);
  camH += (want - camH) * (1 - Math.exp(-dt * 2));
  let sx = 0;
  let sz = 0;
  if (shake > 0) {
    sx = (Math.random() - 0.5) * shake;
    sz = (Math.random() - 0.5) * shake;
    shake = Math.max(0, shake - dt * 2);
  }
  camera.position.set(camT.x + sx, camH, camT.z + camH * 0.24 + sz);
  camera.lookAt(camT.x + sx, 0, camT.z + sz);
}

// rettangolo visibile (con margine): niente segmenti e token fuori schermo
let vx0 = 0;
let vx1 = 0;
let vz0 = 0;
let vz1 = 0;
function updateBounds() {
  const hh = camH * FOV_T * 1.25 + 4;
  const hw = hh * camera.aspect + 4;
  vx0 = camT.x - hw;
  vx1 = camT.x + hw;
  vz0 = camT.z - hh;
  vz1 = camT.z + hh + camH * 0.1;
}
const inView = (x: number, z: number, m = 0) => x > vx0 - m && x < vx1 + m && z > vz0 - m && z < vz1 + m;

// ---------- disegno ----------
const foodSize = (v: number, big: number) => (big ? 0.5 + Math.sqrt(v) * 0.28 : 0.3 + v * 0.14);

function burst(x: number, z: number, sk: number, n: number, power: number) {
  const c = skinC[sk];
  const c2 = skinC2[sk];
  for (let i = 0; i < n && parts.length < 5500; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = (1 + Math.random() * 7) * power;
    const k = Math.random();
    const glitchy = Math.random() < 0.3;
    const col = glitchy ? (Math.random() < 0.5 ? [1, 0.2, 0.9] : [0.2, 1, 1]) : k < 0.5 ? [c.r, c.g, c.b] : [c2.r, c2.g, c2.b];
    parts.push({
      x,
      y: 0.2,
      z,
      vx: Math.cos(a) * sp,
      vy: 2 + Math.random() * 6 * power,
      vz: Math.sin(a) * sp,
      life: 0,
      max: 0.5 + Math.random() * 0.8,
      size: 0.12 + Math.random() * 0.3,
      r: col[0] * 1.6,
      g: col[1] * 1.6,
      b: col[2] * 1.6,
      gl: glitchy ? 1 : 0,
    });
  }
}

function drawSnake(s: Snake, isMe: boolean) {
  const r = s.r;
  const n = s.n;
  const c = skinC[s.skin];
  const c2 = skinC2[s.skin];
  const light = s.boosting ? 1 : isMe ? 0.35 : 0.2;
  const step = Math.max(1, Math.floor((r / SEG) * 0.45));
  const tail = Math.max(4, n * 0.18);
  const gStep = step * Math.max(1, Math.round((r * 1.5) / (SEG * step)));
  for (let i = n - 1; i >= 0; i--) {
    if ((s.seq - i) % step) continue;
    const x = s.px(i);
    const z = s.py(i);
    if (!inView(x, z, r)) continue;
    const taper = i > n - tail ? 0.55 + 0.45 * ((n - i) / tail) : 1;
    snakeMesh.push(x, z, r * taper, 0, c, c2, s.seq - i, light, 0, 1);
    // un token ogni diametro, col suo carattere, a partire dalla testa (il primo è sotto il muso)
    const q = s.seq - i;
    if (q % gStep === 0 && i > gStep) glyphMesh.push(x, z, r * taper * 0.62, ((q / gStep) * 7 + s.id * 13) % 64, 0.0, 0.01, 0.02, 0.55);
  }
  if (inView(s.x, s.y, r)) snakeMesh.push(s.x, s.y, r * 1.1, 1, c, c2, s.seq + 1, light + 0.3, s.a, 1);
}

function drawWorld(dt: number) {
  updateBounds();
  snakeMesh.begin();
  glyphMesh.begin();
  // corpi che si sfaldano
  for (let k = corpses.length - 1; k >= 0; k--) {
    const cp = corpses[k];
    cp.t += dt;
    if (cp.t > 0.75) {
      corpses.splice(k, 1);
      continue;
    }
    const a = 1 - cp.t / 0.75;
    const c = skinC[cp.skin];
    const c2 = skinC2[cp.skin];
    const tick = Math.floor(cp.t * 30);
    const step = Math.max(1, Math.floor((cp.r / SEG) * 0.45));
    for (let i = cp.n - 1; i >= 0; i -= step) {
      const row = Math.floor(cp.pts[i * 2 + 1] * 1.5);
      const jit = Math.sin(row * 12.9 + tick * 7.1) > 0.4 ? Math.sin(row * 3.3 + tick) * cp.t * 4 : 0;
      snakeMesh.push(cp.pts[i * 2] + jit, cp.pts[i * 2 + 1], cp.r * (1 + cp.t * 0.6), 0, c, c2, cp.seq - i, 1.5, 0, a * (Math.sin(i * 1.7 + tick) > -0.3 ? 1 : 0.2));
    }
  }
  // prima gli altri (dal più piccolo), io sopra a tutti
  const order = world.snakes.filter((s) => s.alive && s !== me).sort((a, b) => a.L - b.L);
  for (const s of order) drawSnake(s, false);
  if (me && me.alive) drawSnake(me, true);
  snakeMesh.end();
  glyphMesh.end();

  // cibo: solo le celle visibili
  foodMesh.begin();
  const w = world;
  const gx0 = Math.max(0, Math.floor((vx0 - GO) / CELL));
  const gx1 = Math.min(GN - 1, Math.floor((vx1 - GO) / CELL));
  const gz0 = Math.max(0, Math.floor((vz0 - GO) / CELL));
  const gz1 = Math.min(GN - 1, Math.floor((vz1 - GO) / CELL));
  for (let cz = gz0; cz <= gz1; cz++)
    for (let cx = gx0; cx <= gx1; cx++)
      for (const f of w.fcell[cz * GN + cx]) {
        const rgb = foodRGB[w.fc[f]];
        const big = w.fbig[f];
        foodMesh.push(w.fx[f], w.fy[f], foodSize(w.fv[f], big), 0.03, rgb[0], rgb[1], rgb[2], big, w.fphase[f]);
      }
  // token mangiati: volano in bocca
  for (let k = ghosts.length - 1; k >= 0; k--) {
    const g = ghosts[k];
    g.t += dt * 6;
    const s = world.snakes[g.id - 1];
    if (g.t >= 1 || !s) {
      ghosts.splice(k, 1);
      continue;
    }
    const e = g.t * g.t;
    const x = g.x + (s.x - g.x) * e;
    const z = g.y + (s.y - g.y) * e;
    const rgb = foodRGB[g.c];
    foodMesh.push(x, z, g.size * (1 - g.t * 0.7), 0.05, rgb[0] * 1.5, rgb[1] * 1.5, rgb[2] * 1.5, g.big, 0);
  }
  foodMesh.end();

  // particelle e scintille dello scatto
  for (const s of world.snakes) {
    if (!s.alive || !s.boosting || !inView(s.x, s.y)) continue;
    if (Math.random() < 0.6) {
      const i = Math.max(0, s.n - 1 - Math.floor(Math.random() * 4));
      const c = skinC[s.skin];
      parts.push({ x: s.px(i), y: 0.2, z: s.py(i), vx: (Math.random() - 0.5) * 2, vy: 1 + Math.random() * 2, vz: (Math.random() - 0.5) * 2, life: 0, max: 0.4, size: 0.12 + s.r * 0.15, r: c.r * 2, g: c.g * 2, b: c.b * 2, gl: 0 });
    }
  }
  fxMesh.begin();
  for (let k = parts.length - 1; k >= 0; k--) {
    const p = parts[k];
    p.life += dt;
    if (p.life >= p.max) {
      parts[k] = parts[parts.length - 1];
      parts.pop();
      continue;
    }
    p.vy -= 14 * dt;
    p.x += p.vx * dt;
    p.y = Math.max(0.05, p.y + p.vy * dt);
    p.z += p.vz * dt;
    p.vx *= 1 - dt * 2;
    p.vz *= 1 - dt * 2;
    const a = 1 - p.life / p.max;
    fxMesh.push(p.x, p.z, p.size * (0.5 + a * 0.5), p.y, p.r * a, p.g * a, p.b * a, p.gl, k * 0.13);
  }
  fxMesh.end();

  // nomi sopra le teste
  const lh = (2 * camH * FOV_T * (hasPad ? 15 : 17)) / Math.max(200, canvas.clientHeight); // ~17 px sullo schermo
  for (let i = 0; i < views.length; i++) {
    const v = views[i];
    const s = world.snakes[i];
    const on = !!s && s.alive && inView(s.x, s.y) && state !== "title" && state !== "lobby";
    v.label.visible = on;
    if (!on) continue;
    v.label.position.set(s.x, 0.5, s.y - s.r - lh * 0.9);
    v.label.scale.set(lh * v.label.userData.aspect, lh, 1);
  }
}

// ---------- HUD ----------
let hudT = 0;
const mini = $<HTMLCanvasElement>("minimap");
const mctx = mini.getContext("2d")!;
function rankOf(s: Snake) {
  let r = 1;
  for (const o of world.snakes) if (o.alive && o !== s && o.L > s.L) r++;
  return r;
}
function updateHud(dt: number) {
  hudT -= dt;
  if (hudT > 0 || state === "title") return;
  hudT = 0.12;
  if (me) {
    const L = Math.floor(me.alive ? me.L : me.peak);
    $("len").innerHTML = `${L}<small>TOKEN</small>`;
    const alive = world.snakes.filter((s) => s.alive).length;
    const rk = me.alive ? rankOf(me) : 0;
    $("sub").textContent = me.alive ? `${rk}° di ${alive} · ${me.kills} ${me.kills === 1 ? "allucinazione" : "allucinazioni"}` : "allucinato";
    if (state === "play" && me.alive) {
      while (milestone < MILESTONES.length && me.L >= MILESTONES[milestone]) {
        hype(`${MILESTONES[milestone]} TOKEN`);
        sfx.record();
        milestone++;
      }
      if (rk === 1 && lastRank > 1 && alive > 3 && world.t - startT > 3) hype("SEI IL MODELLO PIÙ GRANDE", true);
      lastRank = rk;
    }
  }
  // classifica live
  const rows = world.snakes.filter((s) => s.alive).sort((a, b) => b.L - a.L);
  let html = `<span class="head">CLASSIFICA LIVE</span>`;
  rows.slice(0, 10).forEach((s, i) => {
    html += `<li class="${s === me ? "me" : ""}"><span>${i + 1}</span><em>${esc(s.name)}</em><b>${Math.floor(s.L)}</b></li>`;
  });
  if (me && me.alive) {
    const i = rows.indexOf(me);
    if (i >= 10) html += `<li class="me"><span>${i + 1}</span><em>${esc(me.name)}</em><b>${Math.floor(me.L)}</b></li>`;
  }
  $("live").innerHTML = html;
  drawMinimap();
}

function drawMinimap() {
  const W = mini.width;
  const c = W / 2;
  const k = (W / 2 - 6) / R;
  mctx.clearRect(0, 0, W, W);
  mctx.fillStyle = "rgba(4, 16, 20, 0.72)";
  mctx.beginPath();
  mctx.arc(c, c, W / 2 - 4, 0, Math.PI * 2);
  mctx.fill();
  mctx.strokeStyle = "rgba(255, 51, 85, 0.85)";
  mctx.lineWidth = 3;
  mctx.stroke();
  mctx.strokeStyle = "rgba(46, 242, 255, 0.18)";
  mctx.lineWidth = 1;
  mctx.strokeRect(c - 24 * k, c - 24 * k, 48 * k, 48 * k);
  for (const s of world.snakes) {
    if (!s.alive) continue;
    const isMe = s === me;
    mctx.strokeStyle = isMe ? "#ffffff" : `#${SKINS[s.skin] ? new THREE.Color(SKINS[s.skin].c).getHexString() : "ffffff"}`;
    mctx.globalAlpha = isMe ? 1 : 0.75;
    mctx.lineWidth = Math.max(2, s.r * 2 * k * 3) + (isMe ? 1 : 0);
    mctx.lineCap = "round";
    mctx.beginPath();
    mctx.moveTo(c + s.x * k, c + s.y * k);
    for (let i = 0; i < s.n; i += 12) mctx.lineTo(c + s.px(i) * k, c + s.py(i) * k);
    mctx.stroke();
  }
  mctx.globalAlpha = 1;
  if (me && me.alive) {
    mctx.fillStyle = "#fff";
    mctx.beginPath();
    mctx.arc(c + me.x * k, c + me.y * k, 5, 0, Math.PI * 2);
    mctx.fill();
  }
}

// ---------- input ----------
const keys = new Set<string>();
let mouseX = -1;
let mouseY = -1;
let mouseMoved = false;
let mouseBoost = false;
let padDir: number | null = null;
let padBoost = false;
const headScreen = new THREE.Vector3();

function steer(dt: number) {
  if (!me || !me.alive || me.bot || state !== "play") return;
  let side = 0;
  if (keys.has("ArrowLeft") || keys.has("KeyA")) side -= 1;
  if (keys.has("ArrowRight") || keys.has("KeyD")) side += 1;
  if (side) {
    me.want = me.a + side * 1.2;
    mouseMoved = false;
  } else if (padDir !== null) me.want = padDir;
  else if (mouseMoved && mouseX >= 0) {
    headScreen.set(me.x, 0, me.y).project(camera);
    const r = canvas.getBoundingClientRect();
    const hx = ((headScreen.x + 1) / 2) * r.width + r.left;
    const hy = ((1 - headScreen.y) / 2) * r.height + r.top;
    if (Math.hypot(mouseX - hx, mouseY - hy) > 4) me.want = Math.atan2(mouseY - hy, mouseX - hx);
  }
  void dt;
  me.boost = mouseBoost || padBoost || keys.has("Space") || keys.has("ArrowUp") || keys.has("KeyW") || keys.has("ShiftLeft");
}

canvas.addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse") return;
  mouseX = e.clientX;
  mouseY = e.clientY;
  mouseMoved = true;
});
canvas.addEventListener("pointerdown", (e) => {
  initAudio();
  if (e.pointerType === "mouse" && e.button === 0) mouseBoost = true;
});
window.addEventListener("pointerup", (e) => {
  if (e.pointerType === "mouse") mouseBoost = false;
});
window.addEventListener("blur", () => {
  mouseBoost = false;
  keys.clear();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

window.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") {
    if (e.key === "Enter") {
      e.preventDefault();
      startFromTitle();
    }
    return;
  }
  keys.add(e.code);
  if (e.code.startsWith("Arrow") || e.code === "Space") e.preventDefault();
  if (e.code === "KeyM") muteToggle();
  if (e.code === "KeyO" && state === "title") $("online").click();
  if (e.code === "Escape" && state === "lobby") toTitle();
  if ((e.code === "KeyP" || e.code === "Escape") && (state === "play" || state === "pause")) togglePause();
  if ((e.code === "Space" || e.code === "Enter") && !e.repeat) {
    if ((e.target as HTMLElement).tagName === "BUTTON") return;
    if (state === "over" && performance.now() - overAt > 700) retry();
    else if (state === "title") startFromTitle();
  }
  if (state === "title" && (e.code === "ArrowLeft" || e.code === "ArrowRight")) changeSkin(e.code === "ArrowLeft" ? -1 : 1);
});
window.addEventListener("keyup", (e) => keys.delete(e.code));

const padbar = $("padbar");
const stickzone = $("stickzone");
const stick = $("stick");
const knob = $("knob");
const boostBtn = $("boost");
if (hasPad) {
  document.body.classList.add("has-pad");
  padbar.hidden = false;
  $("how").textContent = "Joystick per guidare · tieni premuto SCATTO per correre (costa lunghezza)";
}
function padMove(e: PointerEvent) {
  const r = stick.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const dx = e.clientX - cx;
  const dy = e.clientY - cy;
  const l = Math.hypot(dx, dy);
  const max = r.width * 0.32;
  const k = l > max ? max / l : 1;
  knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  if (l > 6) padDir = Math.atan2(dy, dx);
}
let stickId = -1;
stickzone.addEventListener("pointerdown", (e) => {
  initAudio();
  stickId = e.pointerId;
  stickzone.setPointerCapture(e.pointerId);
  padMove(e);
});
stickzone.addEventListener("pointermove", (e) => {
  if (e.pointerId === stickId) padMove(e);
});
const stickUp = (e: PointerEvent) => {
  if (e.pointerId !== stickId) return;
  stickId = -1;
  knob.style.transform = "";
  // la direzione resta: il serpente continua dritto dove l'hai lasciato
};
stickzone.addEventListener("pointerup", stickUp);
stickzone.addEventListener("pointercancel", stickUp);
boostBtn.addEventListener("pointerdown", (e) => {
  initAudio();
  boostBtn.setPointerCapture(e.pointerId);
  padBoost = true;
  boostBtn.classList.add("on");
});
const boostUp = () => {
  padBoost = false;
  boostBtn.classList.remove("on");
};
boostBtn.addEventListener("pointerup", boostUp);
boostBtn.addEventListener("pointercancel", boostUp);
boostBtn.addEventListener("contextmenu", (e) => e.preventDefault());

function muteToggle() {
  initAudio();
  const m = toggleMute();
  $("mute").textContent = m ? "AUDIO OFF" : "AUDIO ON";
  $("mute").setAttribute("aria-pressed", String(m));
}
$("mute").textContent = isMuted() ? "AUDIO OFF" : "AUDIO ON";
$("mute").addEventListener("click", (e) => {
  muteToggle();
  (e.currentTarget as HTMLElement).blur();
});

function togglePause() {
  if (mode === "online") return;
  if (state === "play") {
    state = "pause";
    $("pause").hidden = false;
    boostSet(false);
  } else if (state === "pause") {
    state = "play";
    $("pause").hidden = true;
  }
}
$("resume").addEventListener("click", togglePause);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "play") togglePause();
});

function refreshSkin() {
  const k = SKINS[skin];
  const sn = $("skin-name");
  sn.textContent = k.name;
  sn.style.color = `#${new THREE.Color(k.c).getHexString()}`;
  $("skin-desc").textContent = SKIN_DESC[skin];
}
function changeSkin(d: number) {
  skin = (skin + d + SKINS.length) % SKINS.length;
  try {
    localStorage.setItem("al-skin", String(skin));
  } catch {
    /* niente */
  }
  initAudio();
  sfx.select();
  refreshSkin();
  setPreview();
}
$("skin-prev").addEventListener("click", () => changeSkin(-1));
$("skin-next").addEventListener("click", () => changeSkin(1));

const nickInput = $<HTMLInputElement>("nick-input");
nickInput.value = scores.player().nick || "";
function startFromTitle() {
  scores.setNick(nickInput.value);
  nickInput.blur();
  play();
}
$("play").addEventListener("click", startFromTitle);
$("nick").addEventListener("submit", (e) => {
  e.preventDefault();
  startFromTitle();
});
$("retry").addEventListener("click", retry);
$("online").addEventListener("click", () => {
  scores.setNick(nickInput.value);
  nickInput.blur();
  playOnline();
});
$("lobby-exit").addEventListener("click", toTitle);
$("menu").addEventListener("click", toTitle);

// ---------- loop ----------
let last = performance.now();
let clock = 0;
let fps = 60;
let wasBoosting = false;
function frame(now: number) {
  requestAnimationFrame(frame);
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(1e-3, realDt) - fps) * 0.05;
  const dt = now < slowUntil ? realDt * 0.35 : realDt;
  clock += dt;
  if (state !== "pause") {
    steer(dt);
    if (net && net.world === world) {
      if (me && me.alive && state === "play") net.input(me.want, me.boost);
      net.render(now);
      for (const e of world.events) handle(e);
      world.events.length = 0;
    } else {
      const n = Math.max(1, Math.ceil(dt / (1 / 60) - 1e-6));
      for (let k = 0; k < n; k++) {
        world.step(dt / n);
        for (const e of world.events) handle(e);
        world.events.length = 0;
      }
    }
  }
  const boosting = !!me && me.alive && me.boosting && state === "play";
  if (boosting !== wasBoosting) boostSet(boosting);
  wasBoosting = boosting;
  if (state === "title" && (!follow || !follow.alive || follow !== preview)) setPreview();
  placeCamera(realDt);
  const b = beat();
  ground.uniforms.uTime.value = clock;
  ground.uniforms.uBeat.value = b;
  overT += ((world.overloading ? 1 : 0) - overT) * (1 - Math.exp(-realDt * (world.overloading ? 3 : 1.2)));
  ground.uniforms.uOver.value = overT;
  wall.uniforms.uTime.value = clock;
  snakeMesh.uniforms.uTime.value = clock;
  foodMesh.uniforms.uTime.value = clock;
  fxMesh.uniforms.uTime.value = clock;
  for (let i = 0; i < decor.leds.length; i++) decor.leds[i].visible = Math.sin(clock * (1 + (i % 5)) + i) > -0.4;
  drawWorld(state === "pause" ? 0 : dt);
  glitchAmt = Math.max(0, glitchAmt - realDt * 1.4);
  glitch.enabled = glitchAmt > 0.01;
  glitch.uniforms.uAmt.value = Math.min(1, glitchAmt);
  glitch.uniforms.uTime.value = clock;
  bloom.strength = 0.7 + b * 0.1 + (boosting ? 0.12 : 0) + overT * 0.2;
  updateHud(realDt);
  composer.render();
}

// per i test headless
(window as unknown as { __al: unknown }).__al = {
  state: () => state,
  mode: () => mode,
  me: () => (me ? { id: me.id, alive: me.alive, L: me.L, peak: me.peak, x: me.x, y: me.y, a: me.a, kills: me.kills, n: me.n } : null),
  snakes: () => world.snakes.map((s) => ({ id: s.id, name: s.name, alive: s.alive, L: Math.round(s.L), x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10 })),
  food: () => world.foodCount,
  t: () => world.t,
  fps: () => Math.round(fps),
  want: (a: number) => me && (me.want = a),
  boost: (b: boolean) => me && (me.boost = b),
  drain: () => net?.flush(),
  play,
  online: playOnline,
  respawn: () => retry(),
};

window.addEventListener("resize", resize);
resize();
toTitle();
if (qs.has("play")) play();
requestAnimationFrame(frame);
