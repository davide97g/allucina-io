// Online: il client della lobby (server/lobby.ts). Il server gioca la partita; qui arrivano istantanee ed eventi.
// - Gli altri serpenti sono interpolati tra due istantanee, DELAY indietro; il mio solo ME_DELAY indietro
//   (e proiettato in avanti se l'istantanea tarda), così risponde prima.
// - Il corpo non viaggia mai: ogni client lo ricostruisce dalla strada della testa (World.advance), come il server.
// - Gli eventi (nascite, morti, token comparsi e mangiati) si rigiocano sul mondo locale (World.replay) quando
//   il loro istante arriva sullo schermo.
import { BOOST, SPEED, World, type Cause, type Ev } from "./world";

export const PROTO = 1;
const DELAY = 0.1; // s
const ME_DELAY = 0.04;
const qs = new URLSearchParams(location.search);
const URL_WS =
  location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? `ws://${location.hostname}:${Number(qs.get("lobby")) || 8797}/lobby/allucina` // bun run server
    : "wss://videogiochi.davideghiotto.it/lobby/allucina";

export type LobbyInfo = { players: { nick: string; skin: number }[]; min: number; max: number; left: number | null };
export type RosterEntry = { id: number; name: string; skin: number; bot: boolean };
export type EndInfo = { why: "time" | "empty"; top: { id: number; L: number }[] };
type Snap = { time: number; recv: number; pos: number[] };
const CAUSES: Cause[] = ["body", "border", "quit"];

export function unpack(a: unknown[]): Ev | null {
  const n = a as number[];
  const k = a[0];
  if (k === "s") return { type: "spawn", id: n[1], x: n[2] / 100, y: n[3] / 100, a: n[4] / 1000, L: n[5] / 10, turn: n[6] / 1000 };
  if (k === "d") return { type: "death", id: n[1], by: n[2], cause: CAUSES[n[3]] ?? "body", x: 0, y: 0, L: 0 };
  if (k === "f") return { type: "food", f: n[1], x: n[2] / 10, y: n[3] / 10, v: n[4] / 10, c: n[5], big: n[6] };
  if (k === "o") return { type: "overload", on: n[1], dur: n[2] };
  if (k === "e") return { type: "eat", f: n[1], id: n[2], x: 0, y: 0, v: 0, c: 0, big: 0 };
  return null;
}

export class Net {
  private ws: WebSocket;
  private snaps: Snap[] = [];
  private queue: { time: number; ev: Ev }[] = [];
  private bye = false;
  private lastSent = 0;
  private lastA = NaN;
  private lastB = false;
  world: World | null = null;
  you = 0;
  ping = 0;
  onLobby?: (l: LobbyInfo) => void;
  onStart?: (you: number, seed: number, roster: RosterEntry[], ev: Ev[]) => void;
  onEnd?: (e: EndInfo) => void;
  onError?: (msg: string) => void;
  onClose?: () => void;

  constructor(id: string, nick: string, skin: number) {
    this.ws = new WebSocket(URL_WS);
    this.ws.onopen = () => this.ws.send(JSON.stringify({ t: "join", proto: PROTO, id, nick, skin }));
    this.ws.onmessage = (m) => this.message(String(m.data));
    this.ws.onclose = () => {
      if (!this.bye) this.onClose?.();
    };
  }

  private message(raw: string) {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.t === "lobby") this.onLobby?.(msg as unknown as LobbyInfo);
    else if (msg.t === "start") {
      this.you = msg.you as number;
      this.snaps = [];
      this.queue = [];
      const ev = (msg.ev as unknown[][]).map(unpack).filter((e): e is Ev => !!e);
      // il cibo iniziale arriva piatto: f, x, y, v, c, big
      const fd = msg.food as number[];
      for (let i = 0; i + 5 < fd.length; i += 6) ev.push({ type: "food", f: fd[i], x: fd[i + 1] / 10, y: fd[i + 2] / 10, v: fd[i + 3] / 10, c: fd[i + 4], big: fd[i + 5] });
      this.onStart?.(this.you, Number(msg.seed) || 1, msg.roster as RosterEntry[], ev);
    } else if (msg.t === "tick") {
      if (!this.world) return;
      const time = msg.time as number;
      for (const a of msg.ev as unknown[][]) {
        const e = unpack(a);
        if (e) this.queue.push({ time, ev: e });
      }
      this.snaps.push({ time, recv: performance.now(), pos: msg.pos as number[] });
      if (this.snaps.length > 40) this.snaps.splice(0, this.snaps.length - 40);
    } else if (msg.t === "end") {
      const info = msg as unknown as EndInfo;
      setTimeout(() => this.onEnd?.(info), DELAY * 1000 + 50);
    } else if (msg.t === "error") this.onError?.(String(msg.msg));
  }

  attach(world: World) {
    this.world = world;
  }

  input(a: number, boost: boolean) {
    if (!this.world || this.ws.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    if (now - this.lastSent < 33) return;
    if (Math.abs(a - this.lastA) < 0.01 && boost === this.lastB && now - this.lastSent < 500) return;
    this.lastSent = now;
    this.lastA = a;
    this.lastB = boost;
    this.ws.send(JSON.stringify({ t: "in", a: Math.round(a * 1000) / 1000, b: boost ? 1 : 0 }));
  }

  respawn() {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: "respawn" }));
  }

  close() {
    this.bye = true;
    this.world = null;
    try {
      this.ws.send(JSON.stringify({ t: "leave" }));
    } catch {
      /* non ancora aperto */
    }
    this.ws.close();
  }

  // solo test: applica subito tutti gli eventi in coda
  flush() {
    while (this.world && this.queue.length) this.world.replay(this.queue.shift()!.ev);
  }

  // Porta il mondo all'istante da disegnare.
  render(now: number) {
    const w = this.world;
    const s = this.snaps;
    if (!w || !s.length) return;
    const latest = s[s.length - 1];
    const ahead = Math.min(0.25, (now - latest.recv) / 1000);
    const rt = latest.time + ahead - DELAY;
    while (this.queue.length && this.queue[0].time <= rt) w.replay(this.queue.shift()!.ev);
    w.t = Math.max(w.t, rt);
    for (let i = 0; i < w.snakes.length; i++) {
      const sn = w.snakes[i];
      if (!sn.alive) continue;
      const t = i + 1 === this.you ? latest.time + ahead - ME_DELAY : rt;
      let b = s.length - 1;
      while (b > 0 && s[b - 1].time > t) b--;
      const a0 = s[Math.max(0, b - 1)];
      const b0 = s[b];
      const o = i * 5;
      if (!(b0.pos[o + 4] & 1) && !(a0.pos[o + 4] & 1)) continue; // per il server è morto: aspetta l'evento
      let x: number;
      let y: number;
      let ang: number;
      let L: number;
      if (t >= b0.time) {
        // oltre l'ultima istantanea: proiezione in avanti (al massimo 0,12 s)
        ang = b0.pos[o + 2] / 1000;
        const go = Math.min(0.12, t - b0.time) * (b0.pos[o + 4] & 2 ? BOOST : SPEED);
        x = b0.pos[o] / 100 + Math.cos(ang) * go;
        y = b0.pos[o + 1] / 100 + Math.sin(ang) * go;
        L = b0.pos[o + 3] / 10;
      } else {
        const f = a0 === b0 ? 1 : Math.max(0, Math.min(1, (t - a0.time) / (b0.time - a0.time)));
        const k = a0.pos[o + 4] & 1 ? f : 1; // appena nato: niente scivolata
        const ax = a0.pos[o] / 100;
        const ay = a0.pos[o + 1] / 100;
        x = ax + (b0.pos[o] / 100 - ax) * k;
        y = ay + (b0.pos[o + 1] / 100 - ay) * k;
        const aa = a0.pos[o + 2] / 1000;
        let d = (b0.pos[o + 2] / 1000 - aa) % (Math.PI * 2);
        if (d > Math.PI) d -= Math.PI * 2;
        if (d < -Math.PI) d += Math.PI * 2;
        ang = aa + d * k;
        L = a0.pos[o + 3] / 10 + (b0.pos[o + 3] / 10 - a0.pos[o + 3] / 10) * k;
      }
      sn.a = ang;
      sn.L = L;
      if (L > sn.peak) sn.peak = L;
      sn.boosting = !!(b0.pos[o + 4] & 2);
      w.advance(sn, x, y);
    }
  }
}
