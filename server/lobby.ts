// allucina.io online: lobby a riempimento e partite giocate dal server (niente database, tutto in memoria).
// Stesso schema di tagliaerba.io (prato-matto/server/lobby.ts).
//
// Lobby: una sola aperta alla volta, fino a MAX posti. Quando ci sono almeno MIN_REAL giocatori veri parte il
// conto alla rovescia (COUNTDOWN); intanto possono entrare altri, fino a MAX. Se si scende sotto MIN_REAL il conto
// si ferma. Allo zero la lobby diventa una partita: i posti vuoti li prendono i bot, e chi arriva dopo apre la
// lobby successiva.
//
// Partita: server autorevole. World (src/world.ts) gira a 60 Hz; ogni TICK (20 Hz) parte a tutti un'istantanea
// (testa, direzione, lunghezza, stato di ogni serpente) e gli eventi (nascite, morti, token comparsi e mangiati).
// I corpi non viaggiano mai: ogni client li ricostruisce dalla strada della testa, come fa il server.
// I giocatori mandano solo direzione voluta e scatto. Chi muore può rinascere nella stessa stanza (RINASCI);
// i bot rinascono da soli. Fine: nessun giocatore vero collegato, o MAX_MATCH (vince il più lungo).
//
// `bun run server:build` → lobby/allucina.js (un file solo, da far girare con bun come il servizio "lobby" del
// sito). In locale: `bun run server` (porta 8797).

import { BOT_NAMES, SKINS_N, START_LEN, World, type Ev, type Snake } from "../src/world";

const PORT = Number(process.env.PORT || 8797);
const HOST = process.env.HOST || "127.0.0.1";
const PATH = "/lobby/allucina";
const PROTO = 1; // client con un protocollo diverso non entrano
const MAX = 10; // posti per partita (giocatori + bot)
const MIN_REAL = Math.max(1, Number(process.env.LOBBY_MIN || 3)); // giocatori veri per far partire il conto
const COUNTDOWN = Number(process.env.LOBBY_COUNTDOWN || 15) * 1000;
const FULL_COUNTDOWN = 3000; // a lobby piena si parte quasi subito
const SIM = 1 / 60;
const TICK = 50; // ms tra un invio e l'altro (20 Hz), 3 passi di simulazione l'uno
const MAX_MATCH = Number(process.env.MATCH_MIN || 12) * 60_000;
const MAX_MATCHES = 20;
const MAX_PER_IP = 12;
const FOOD = 2600; // un po' meno cibo che da soli: 10 serpenti invece di 15, e meno byte all'inizio
const RESPAWN_AFTER = 1.2; // s dopo la morte
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAUSE = { body: 0, border: 1, quit: 2 } as const;

type Human = {
  id: string; // segreto (localStorage vg-player): non esce mai
  nick: string;
  skin: number;
  ws: Bun.ServerWebSocket<Sock> | null;
  snake: Snake | null;
  want: number;
  boost: boolean;
};
type Lobby = { humans: Human[]; startAt: number | null; timer: ReturnType<typeof setTimeout> | null };
type Match = {
  world: World;
  humans: Human[];
  timer: ReturnType<typeof setInterval>;
  started: number;
  over: boolean;
};
type Sock = { human: Human | null; lobby: Lobby | null; match: Match | null; ip: string; msgs: number; window: number };

let lobby: Lobby = newLobby();
const matches = new Set<Match>();
const perIp = new Map<string, number>();

function newLobby(): Lobby {
  return { humans: [], startAt: null, timer: null };
}

function cleanNick(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .normalize("NFC")
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 16);
}

function send(h: Human, msg: unknown) {
  const ws = h.ws;
  if (!ws) return;
  try {
    ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
  } catch {
    /* socket chiuso */
  }
}

// ---------- lobby ----------
function lobbyState(l: Lobby) {
  return {
    t: "lobby",
    players: l.humans.map((h) => ({ nick: h.nick, skin: h.skin })),
    min: MIN_REAL,
    max: MAX,
    left: l.startAt === null ? null : Math.max(0, Math.ceil((l.startAt - Date.now()) / 1000)),
  };
}

function lobbyBroadcast(l: Lobby) {
  const msg = JSON.stringify(lobbyState(l));
  for (const h of l.humans) send(h, msg);
}

function lobbyCheck(l: Lobby) {
  const n = l.humans.length;
  if (n < MIN_REAL) {
    if (l.timer) clearTimeout(l.timer);
    l.timer = null;
    l.startAt = null;
  } else {
    const want = n >= MAX ? FULL_COUNTDOWN : COUNTDOWN;
    const at = Date.now() + want;
    if (l.startAt === null || at < l.startAt) {
      if (l.timer) clearTimeout(l.timer);
      l.startAt = at;
      l.timer = setTimeout(() => startMatch(l), want);
    }
  }
  lobbyBroadcast(l);
}

setInterval(() => {
  if (lobby.startAt !== null) lobbyBroadcast(lobby);
}, 1000);

function lobbyLeave(h: Human) {
  const i = lobby.humans.indexOf(h);
  if (i < 0) return;
  lobby.humans.splice(i, 1);
  lobbyCheck(lobby);
}

// ---------- partita ----------
function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const q = Math.round;
// eventi in forma compatta (il cibo iniziale viaggia a parte, piatto)
function packEv(e: Ev): unknown[] {
  if (e.type === "spawn") return ["s", e.id, q(e.x * 100), q(e.y * 100), q(e.a * 1000), q(e.L * 10), q(e.turn * 1000)];
  if (e.type === "death") return ["d", e.id, e.by, CAUSE[e.cause]];
  if (e.type === "food") return ["f", e.f, q(e.x * 10), q(e.y * 10), q(e.v * 10), e.c, e.big];
  if (e.type === "overload") return ["o", e.on, e.dur];
  return ["e", e.f, e.id];
}

function startMatch(l: Lobby) {
  if (l !== lobby) return;
  if (l.timer) clearTimeout(l.timer);
  lobby = newLobby();
  const humans = l.humans.filter((h) => h.ws);
  if (humans.length === 0) return;
  if (matches.size >= MAX_MATCHES) {
    for (const h of humans) send(h, { t: "error", msg: "Server pieno, riprova tra poco" });
    return;
  }
  const seed = Math.floor(Math.random() * 1e9);
  const world = new World(seed, { food: FOOD });
  const used = new Set<number>();
  const roster: { id: number; name: string; skin: number; bot: boolean }[] = [];
  for (const h of humans) {
    let k = h.skin;
    if (used.has(k)) k = [...Array(SKINS_N).keys()].find((i) => !used.has(i)) ?? 0;
    used.add(k);
    const s = world.add(h.nick || "Senza nick", k, true, false);
    h.snake = s;
    h.want = s.a;
    h.boost = false;
    roster.push({ id: s.id, name: s.name, skin: k, bot: false });
  }
  const free = shuffle([...Array(SKINS_N).keys()].filter((i) => !used.has(i)));
  const names = shuffle(BOT_NAMES.slice());
  for (let i = 0; world.snakes.length < MAX; i++) {
    const s = world.add(names[i % names.length], free[i % free.length], false, true, START_LEN + Math.floor(Math.random() ** 2.5 * 500));
    roster.push({ id: s.id, name: s.name, skin: s.skin, bot: true });
  }
  // stato iniziale: nascite come eventi, il cibo piatto (f, x, y, v, c, big)
  const ev: unknown[] = [];
  const food: number[] = [];
  for (const e of world.events) {
    if (e.type === "food") food.push(e.f, q(e.x * 10), q(e.y * 10), q(e.v * 10), e.c, e.big);
    else ev.push(packEv(e));
  }
  world.events.length = 0;
  const match: Match = { world, humans, timer: 0 as unknown as ReturnType<typeof setInterval>, started: Date.now(), over: false };
  const start = JSON.stringify({ t: "start", proto: PROTO, seed, roster, ev, food, time: world.t });
  for (const h of humans) {
    if (h.ws) (h.ws.data.lobby = null), (h.ws.data.match = match);
    send(h, start.replace(`"t":"start",`, `"t":"start","you":${h.snake!.id},`));
  }
  match.timer = setInterval(() => tick(match), TICK);
  matches.add(match);
  console.log(`partita: ${humans.length} veri + ${MAX - humans.length} bot (${matches.size} in corso)`);
}

function tick(match: Match) {
  const w = match.world;
  for (const h of match.humans) {
    const s = h.snake;
    if (s?.alive) {
      s.want = h.want;
      s.boost = h.boost;
    }
  }
  for (let i = 0; i < Math.round(TICK / 1000 / SIM); i++) w.step(SIM);
  const ev = w.events.map(packEv);
  w.events.length = 0;
  // istantanea: x, y (cm), direzione (mrad), lunghezza (decimi), 1 vivo + 2 scatto
  const pos: number[] = [];
  for (const s of w.snakes) pos.push(q(s.x * 100), q(s.y * 100), q(s.a * 1000), q(s.L * 10), (s.alive ? 1 : 0) | (s.boosting ? 2 : 0));
  const msg = JSON.stringify({ t: "tick", time: Math.round(w.t * 1000) / 1000, pos, ev });
  for (const h of match.humans) send(h, msg);
  if (match.over) return;
  const connected = match.humans.some((h) => h.ws);
  if (!connected) endMatch(match, "empty");
  else if (Date.now() - match.started > MAX_MATCH) endMatch(match, "time");
}

function endMatch(match: Match, why: "time" | "empty") {
  match.over = true;
  const top = match.world
    .ranking()
    .slice(0, 3)
    .map((s) => ({ id: s.id, L: Math.floor(s.L) }));
  for (const h of match.humans) send(h, { t: "end", why, top });
  setTimeout(() => {
    clearInterval(match.timer);
    matches.delete(match);
    for (const h of match.humans) if (h.ws) h.ws.data.match = null;
  }, 4000);
}

function matchLeave(match: Match, h: Human) {
  h.ws = null;
  const s = h.snake;
  if (s && s.alive && !match.over) match.world.kill(s, s.id, "quit");
}

// ---------- messaggi ----------
function onMessage(ws: Bun.ServerWebSocket<Sock>, raw: string) {
  const d = ws.data;
  const now = Date.now();
  if (now - d.window > 1000) (d.window = now), (d.msgs = 0);
  if (++d.msgs > 80) return;
  let msg: { t?: unknown; [k: string]: unknown };
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  if (!msg || typeof msg !== "object") return;

  if (msg.t === "join") {
    if (d.human) return;
    if (msg.proto !== PROTO) {
      ws.send(JSON.stringify({ t: "error", msg: "Versione vecchia del gioco: ricarica la pagina" }));
      return;
    }
    const id = typeof msg.id === "string" && ID_RE.test(msg.id) ? msg.id : crypto.randomUUID();
    let skin = Number(msg.skin);
    if (!Number.isInteger(skin) || skin < 0 || skin >= SKINS_N) skin = 0;
    // lo stesso giocatore in due schede: resta la più recente
    const twin = lobby.humans.find((h) => h.id === id);
    if (twin) {
      const old = twin.ws;
      lobbyLeave(twin);
      if (old) {
        old.data.human = null;
        old.data.lobby = null;
        try {
          old.send(JSON.stringify({ t: "error", msg: "Sei entrato da un'altra scheda" }));
          old.close(4000, "doppio");
        } catch {
          /* già chiuso */
        }
      }
    }
    const h: Human = { id, nick: cleanNick(msg.nick), skin, ws, snake: null, want: 0, boost: false };
    d.human = h;
    d.lobby = lobby;
    lobby.humans.push(h);
    lobbyCheck(lobby);
    return;
  }

  if (msg.t === "in") {
    const a = Number(msg.a);
    if (d.human && d.match && Number.isFinite(a)) {
      d.human.want = a;
      d.human.boost = msg.b === 1;
    }
    return;
  }

  if (msg.t === "respawn") {
    const h = d.human;
    const m = d.match;
    if (!h || !m || m.over || !h.snake || h.snake.alive) return;
    if (m.world.t - h.snake.deadAt < RESPAWN_AFTER) return;
    m.world.spawn(h.snake, START_LEN);
    h.want = h.snake.a;
    h.boost = false;
    return;
  }

  if (msg.t === "leave") ws.close(1000, "ciao");
}

function onClose(ws: Bun.ServerWebSocket<Sock>) {
  const d = ws.data;
  const n = (perIp.get(d.ip) ?? 1) - 1;
  if (n <= 0) perIp.delete(d.ip);
  else perIp.set(d.ip, n);
  const h = d.human;
  if (!h || h.ws !== ws) return;
  if (d.match) matchLeave(d.match, h);
  else if (d.lobby === lobby) {
    h.ws = null;
    lobbyLeave(h);
  }
}

Bun.serve<Sock>({
  port: PORT,
  hostname: HOST,
  fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === `${PATH}/health`) return Response.json({ ok: true, waiting: lobby.humans.length, matches: matches.size });
    if (url.pathname === PATH) {
      const ip = req.headers.get("cf-connecting-ip") || "local";
      const n = perIp.get(ip) ?? 0;
      if (ip !== "local" && n >= MAX_PER_IP) return new Response("troppe connessioni", { status: 429 });
      if (server.upgrade(req, { data: { human: null, lobby: null, match: null, ip, msgs: 0, window: 0 } })) {
        perIp.set(ip, n + 1);
        return;
      }
      return new Response("upgrade richiesto", { status: 426 });
    }
    return new Response("not found", { status: 404 });
  },
  websocket: {
    maxPayloadLength: 4 * 1024,
    idleTimeout: 60,
    sendPings: true,
    // la partita iniziale (cibo) supera i 64 KB: niente compressione per messaggio, basta un buffer ampio
    backpressureLimit: 4 * 1024 * 1024,
    message(ws, msg) {
      if (typeof msg === "string") onMessage(ws, msg);
    },
    close: onClose,
  },
});
console.log(`allucina lobby su ${HOST}:${PORT}${PATH} (min ${MIN_REAL} veri, max ${MAX})`);
