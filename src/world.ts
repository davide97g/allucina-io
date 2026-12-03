// allucina.io: logica pura, niente grafica. Gira nel browser (da solo), sul server (online) e in `bun run sim`.
//
// Il serpente è una testa che va dove punta (con un limite di sterzata che cala quando ingrassa) e un corpo fatto
// dei punti lasciati dalla testa ogni SEG metri: il corpo ripercorre esattamente la strada della testa. La lunghezza
// L è il "punteggio": i token mangiati la fanno crescere, lo scatto la consuma lasciando token dietro la coda.
// Chi tocca col muso il corpo di un altro allucina: muore e si sfalda in token grandi. Il bordo dell'arena uccide.
//
// Coordinate: x, y in metri sul piano dell'arena (centro 0,0); la grafica mette y sull'asse z di Three.js.
// Angoli: a = 0 verso +x, a = π/2 verso +y.

export const R = 160; // raggio dell'arena
export const SEG = 0.35; // distanza tra i punti del corpo
export const SPEED = 8; // m/s
export const BOOST = 16.5; // m/s durante lo scatto
export const START_LEN = 10;
export const MIN_BOOST = 12; // sotto questa lunghezza niente scatto
export const CELL = 6; // griglia spaziale (collisioni, cibo)
export const GN = Math.ceil((2 * R + 4 * CELL) / CELL);
export const GO = -R - 2 * CELL;
export const CAP = 2048; // punti massimi per serpente (anello)
export const FOOD_CAP = 14000;
const MAXP = 90000; // punti di corpo nella griglia
export const SKINS_N = 10; // pelli (colori) dei serpenti; il cibo lasciato da un serpente usa 8 + pelle

export const radiusOf = (L: number) => 0.55 * (1 + 0.6 * Math.log1p(Math.max(0, L) / 40));
export const pointsOf = (L: number) => Math.min(CAP - 4, Math.max(6, Math.round((2.2 * Math.sqrt(Math.max(0, L)) + 1) / SEG)));
export const turnOf = (L: number) => 5.2 / (0.7 + 0.5 * radiusOf(L)); // rad/s

export type Cause = "body" | "border" | "quit";
export type Ev =
  | { type: "spawn"; id: number; x: number; y: number; a: number; L: number; turn: number }
  | { type: "death"; id: number; by: number; cause: Cause; x: number; y: number; L: number }
  | { type: "food"; f: number; x: number; y: number; v: number; c: number; big: number }
  | { type: "eat"; f: number; id: number; x: number; y: number; v: number; c: number; big: number }
  | { type: "overload"; on: number; dur: number };

// CHIP OVERLOAD: ogni tanto la scheda va in sovraccarico, le piste si riempiono di energia e piovono token grossi
export const OVERLOAD_DUR = 12;
export const OVERLOAD_GAP: [number, number] = [70, 120]; // s tra la fine di uno e l'inizio del prossimo
export const OVERLOAD_FIRST: [number, number] = [45, 75];

// nomi dei bot: modelli inventati (cucina veneta e italiana), mai modelli veri
export const BOT_NAMES = [
  "Ragù-7B", "Bigoli-2B", "Baccalà-Vision", "Spritz-Nano", "Asiago-Large", "Grappa-8x7B", "Polenta-Pro",
  "Tiramisù-405B", "Risotto-Turbo", "Pandoro-XL", "Gnocco-Flash", "Cannolo-70B", "Brodo-3 Mini", "Ciabatta-o4",
  "Radicchio-R1", "Sopressa-Instruct", "Prosecco-MoE", "Tortellino-13B", "Bufala-Ultra", "Mortadella-Max",
  "Pizzoccheri-Base", "Lampredotto-1.5", "Arancino-Chat", "Tramezzino-Lite", "Bisi-Reasoner", "Fritola-Mini",
];

export function mulberry(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const wrap = (a: number) => {
  a %= Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
};

type Ai = {
  next: number;
  react: number; // s tra una decisione e l'altra
  skill: number; // 0..1: quanto vede lontano e quanto sbaglia
  aggr: number; // 0..1: voglia di tagliare la strada e di accerchiare
  side: number; // verso dell'accerchiamento
  wander: number;
};

export class Snake {
  alive = false;
  x = 0;
  y = 0;
  a = 0;
  want = 0;
  boost = false; // vuole scattare
  boosting = false; // sta scattando davvero
  L = START_LEN;
  peak = START_LEN;
  kills = 0;
  buf = new Float32Array(CAP * 2);
  head = 0; // indice del punto più recente nell'anello
  n = 0; // punti del corpo
  seq = 0; // punti lasciati da sempre (per far scorrere i disegni sul corpo)
  dropAcc = 0;
  deadAt = -99;
  spawnAt = 0;
  ai: Ai | null = null;
  constructor(
    public id: number,
    public name: string,
    public skin: number,
    public human: boolean,
    public bot: boolean,
  ) {}
  // punto i del corpo (0 = il più vicino alla testa)
  px(i: number) {
    return this.buf[((this.head - i + CAP) & (CAP - 1)) * 2];
  }
  py(i: number) {
    return this.buf[((this.head - i + CAP) & (CAP - 1)) * 2 + 1];
  }
  get r() {
    return radiusOf(this.L);
  }
}

export type WorldOpts = { mirror?: boolean; food?: number };

export class World {
  t = 0;
  rng: () => number;
  snakes: Snake[] = [];
  events: Ev[] = [];
  mirror: boolean;
  respawnBots = true;
  foodTarget: number;
  ovNext = 0; // quando parte il prossimo sovraccarico
  ovUntil = -1; // fine di quello in corso
  private ovAcc = 0;
  // cibo: slot con lista libera
  fx = new Float32Array(FOOD_CAP);
  fy = new Float32Array(FOOD_CAP);
  fv = new Float32Array(FOOD_CAP);
  fc = new Uint8Array(FOOD_CAP);
  fbig = new Uint8Array(FOOD_CAP);
  fon = new Uint8Array(FOOD_CAP);
  fphase = new Float32Array(FOOD_CAP);
  private fcellOf = new Int32Array(FOOD_CAP);
  private fslot = new Int32Array(FOOD_CAP);
  fcell: number[][] = [];
  private free: number[] = [];
  foodCount = 0;
  natural = 0; // cibo "di fondo" (non lasciato dai serpenti)
  private fnat = new Uint8Array(FOOD_CAP);
  // griglia dei corpi, rifatta a ogni passo
  bHead = new Int32Array(GN * GN);
  bNext = new Int32Array(MAXP);
  bS = new Int16Array(MAXP);
  bX = new Float32Array(MAXP);
  bY = new Float32Array(MAXP);
  bN = 0;

  constructor(
    public seed: number,
    opts: WorldOpts = {},
  ) {
    this.rng = mulberry(seed);
    this.mirror = !!opts.mirror;
    this.foodTarget = opts.food ?? 3600;
    for (let i = 0; i < GN * GN; i++) this.fcell.push([]);
    for (let i = FOOD_CAP - 1; i >= 0; i--) this.free.push(i);
    if (!this.mirror) for (let i = 0; i < this.foodTarget; i++) this.spawnNatural();
    this.ovNext = OVERLOAD_FIRST[0] + this.rng() * (OVERLOAD_FIRST[1] - OVERLOAD_FIRST[0]);
    this.bHead.fill(-1);
  }

  // ---------- cibo ----------
  cellOf(x: number, y: number) {
    const cx = Math.max(0, Math.min(GN - 1, Math.floor((x - GO) / CELL)));
    const cy = Math.max(0, Math.min(GN - 1, Math.floor((y - GO) / CELL)));
    return cy * GN + cx;
  }

  private placeFood(f: number, x: number, y: number, v: number, c: number, big: number) {
    this.fx[f] = x;
    this.fy[f] = y;
    this.fv[f] = v;
    this.fc[f] = c;
    this.fbig[f] = big;
    this.fon[f] = 1;
    this.fphase[f] = (f * 0.6180339) % 1;
    const cell = this.cellOf(x, y);
    this.fcellOf[f] = cell;
    this.fslot[f] = this.fcell[cell].length;
    this.fcell[cell].push(f);
    this.foodCount++;
    this.events.push({ type: "food", f, x, y, v, c, big });
  }

  addFood(x: number, y: number, v: number, c: number, big: number, natural = false): number {
    if (!this.free.length) return -1;
    const d = Math.hypot(x, y);
    if (d > R - 1) {
      x *= (R - 1) / d;
      y *= (R - 1) / d;
    }
    const f = this.free.pop()!;
    this.fnat[f] = natural ? 1 : 0;
    if (natural) this.natural++;
    this.placeFood(f, x, y, v, c, big);
    return f;
  }

  removeFood(f: number) {
    if (!this.fon[f]) return;
    this.fon[f] = 0;
    const list = this.fcell[this.fcellOf[f]];
    const i = this.fslot[f];
    const last = list.pop()!;
    if (last !== f) {
      list[i] = last;
      this.fslot[last] = i;
    }
    this.foodCount--;
    if (this.fnat[f]) this.natural--;
    if (!this.mirror) this.free.push(f);
  }

  private spawnNatural() {
    const r = R * 0.985 * Math.sqrt(this.rng());
    const a = this.rng() * Math.PI * 2;
    const big = this.rng();
    const v = big < 0.06 ? 3 + this.rng() * 2 : 0.8 + this.rng() * 0.8;
    this.addFood(Math.cos(a) * r, Math.sin(a) * r, v, Math.floor(this.rng() * 8), 0, true);
  }

  // ---------- serpenti ----------
  add(name: string, skin: number, human: boolean, bot: boolean, L = START_LEN): Snake {
    const s = new Snake(this.snakes.length + 1, name, skin, human, bot);
    if (bot) s.ai = this.makeAi();
    this.snakes.push(s);
    if (!this.mirror) this.spawn(s, L);
    return s;
  }

  makeAi(): Ai {
    const r = this.rng;
    return { next: 0, react: 0.07 + r() * 0.12, skill: 0.45 + r() * 0.55, aggr: r(), side: r() < 0.5 ? -1 : 1, wander: r() * 6 };
  }

  private push(s: Snake, x: number, y: number) {
    s.head = (s.head + 1) & (CAP - 1);
    s.buf[s.head * 2] = x;
    s.buf[s.head * 2 + 1] = y;
    if (s.n < CAP) s.n++;
    s.seq++;
  }

  // corpo iniziale: dietro la testa, curvo di `turn` radianti in tutto (i serpenti lunghi nascono arrotolati)
  layBody(s: Snake, x: number, y: number, a: number, L: number, turn: number) {
    const n = pointsOf(L);
    const xs: number[] = [];
    let h = a + Math.PI;
    let px = x;
    let py = y;
    for (let i = 0; i < n; i++) {
      px += Math.cos(h) * SEG;
      py += Math.sin(h) * SEG;
      h += turn / n;
      xs.push(px, py);
    }
    s.n = 0;
    for (let i = n - 1; i >= 0; i--) this.push(s, xs[i * 2], xs[i * 2 + 1]);
    s.x = x;
    s.y = y;
    s.a = s.want = a;
    s.L = L;
    s.peak = Math.max(L, START_LEN);
    s.alive = true;
    s.boost = s.boosting = false;
    s.dropAcc = 0;
    s.spawnAt = this.t;
  }

  // sposta la testa e lascia i punti del corpo ogni SEG (uguale nel simulatore e nei client online)
  advance(s: Snake, nx: number, ny: number) {
    s.x = nx;
    s.y = ny;
    if (s.n === 0) {
      this.push(s, nx, ny);
      return;
    }
    let lx = s.buf[s.head * 2];
    let ly = s.buf[s.head * 2 + 1];
    let dx = nx - lx;
    let dy = ny - ly;
    let d = Math.hypot(dx, dy);
    if (d > 8) {
      // salto (rinascita, ritardo di rete): niente scia attraverso l'arena
      this.push(s, nx, ny);
      d = 0;
    }
    while (d >= SEG) {
      lx += (dx / d) * SEG;
      ly += (dy / d) * SEG;
      this.push(s, lx, ly);
      dx = nx - lx;
      dy = ny - ly;
      d = Math.hypot(dx, dy);
    }
    const want = pointsOf(s.L);
    if (s.n > want) s.n = want;
  }

  spawn(s: Snake, L = START_LEN) {
    const rng = this.rng;
    let x = 0;
    let y = 0;
    for (let k = 0; k < 40; k++) {
      const r = R * 0.8 * Math.sqrt(rng());
      const a = rng() * Math.PI * 2;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
      if (this.clearAt(x, y, 10 + radiusOf(L) * 3, -1)) break;
    }
    const a = rng() * Math.PI * 2;
    const n = pointsOf(L);
    const len = n * SEG;
    const turn = len > 20 ? (rng() < 0.5 ? -1 : 1) * Math.min(Math.PI * 1.6, len / 10) : (rng() - 0.5) * 0.6;
    this.layBody(s, x, y, a, L, turn);
    this.events.push({ type: "spawn", id: s.id, x, y, a, L, turn });
  }

  // nessun corpo entro `rad` da (x, y)? (ignora il serpente `skip`)
  clearAt(x: number, y: number, rad: number, skip: number) {
    const c0x = Math.floor((x - rad - GO) / CELL);
    const c1x = Math.floor((x + rad - GO) / CELL);
    const c0y = Math.floor((y - rad - GO) / CELL);
    const c1y = Math.floor((y + rad - GO) / CELL);
    for (let cy = Math.max(0, c0y); cy <= Math.min(GN - 1, c1y); cy++)
      for (let cx = Math.max(0, c0x); cx <= Math.min(GN - 1, c1x); cx++)
        for (let p = this.bHead[cy * GN + cx]; p >= 0; p = this.bNext[p]) {
          if (this.bS[p] === skip) continue;
          if ((this.bX[p] - x) ** 2 + (this.bY[p] - y) ** 2 < rad * rad) return false;
        }
    // anche le teste (il corpo appena nato non è ancora in griglia)
    for (const o of this.snakes) if (o.alive && o.id !== skip && (o.x - x) ** 2 + (o.y - y) ** 2 < rad * rad) return false;
    return true;
  }

  kill(s: Snake, by: number, cause: Cause) {
    if (!s.alive) return;
    s.alive = false;
    s.deadAt = this.t;
    s.boost = s.boosting = false;
    this.events.push({ type: "death", id: s.id, by, cause, x: s.x, y: s.y, L: s.L });
    if (by && by !== s.id) this.snakes[by - 1].kills++;
    // si sfalda in token grandi lungo il corpo
    const n = s.n;
    const count = Math.max(6, Math.min(200, Math.round(n / 2)));
    const total = Math.max(8, s.L * 0.8);
    const r = s.r;
    for (let k = 0; k < count; k++) {
      const i = Math.floor((k * (n - 1)) / Math.max(1, count - 1));
      const a = this.rng() * Math.PI * 2;
      const d = this.rng() * r * 1.1;
      this.addFood(s.px(i) + Math.cos(a) * d, s.py(i) + Math.sin(a) * d, total / count, 8 + s.skin, 1);
    }
  }

  // ---------- passo ----------
  private buildGrid() {
    this.bHead.fill(-1);
    let k = 0;
    for (const s of this.snakes) {
      if (!s.alive) continue;
      for (let i = 0; i < s.n && k < MAXP; i++) {
        const x = s.px(i);
        const y = s.py(i);
        const c = this.cellOf(x, y);
        this.bX[k] = x;
        this.bY[k] = y;
        this.bS[k] = s.id;
        this.bNext[k] = this.bHead[c];
        this.bHead[c] = k;
        k++;
      }
    }
    this.bN = k;
  }

  // raggio del serpente a cui appartiene il punto p della griglia
  private rOf(p: number) {
    return this.snakes[this.bS[p] - 1].r;
  }

  step(dt: number) {
    this.t += dt;
    if (this.mirror) return;
    const ss = this.snakes;
    this.overload(dt);
    for (const s of ss) if (s.alive && s.bot) this.think(s);
    for (const s of ss) {
      if (!s.alive) continue;
      s.boosting = s.boost && s.L > MIN_BOOST;
      const d = wrap(s.want - s.a);
      const mt = turnOf(s.L) * dt * (s.boosting ? 0.8 : 1);
      s.a = wrap(s.a + Math.max(-mt, Math.min(mt, d)));
      const v = s.boosting ? BOOST : SPEED;
      this.advance(s, s.x + Math.cos(s.a) * v * dt, s.y + Math.sin(s.a) * v * dt);
      if (s.boosting) {
        // consumo forte e visibile: ~5/s da piccoli, ~3%/s da grandi (era 1,6 + 0,6%)
        const cost = (4 + s.L * 0.03) * dt;
        s.L -= cost;
        s.dropAcc += cost;
        if (s.dropAcc >= 1) {
          const i = Math.max(0, s.n - 1);
          this.addFood(s.px(i) + (this.rng() - 0.5) * s.r, s.py(i) + (this.rng() - 0.5) * s.r, s.dropAcc * 0.8, 8 + s.skin, 0);
          s.dropAcc = 0;
        }
      }
    }
    this.buildGrid();
    // collisioni: il muso contro il corpo degli altri, e il bordo
    const dead: [Snake, number, Cause][] = [];
    for (const s of ss) {
      if (!s.alive) continue;
      const r = s.r;
      if (Math.hypot(s.x, s.y) > R - r * 0.6) {
        dead.push([s, 0, "border"]);
        continue;
      }
      const c = this.cellOf(s.x, s.y);
      const cx = c % GN;
      const cy = (c / GN) | 0;
      let hit = 0;
      for (let oy = -1; oy <= 1 && !hit; oy++)
        for (let ox = -1; ox <= 1 && !hit; ox++) {
          const gx = cx + ox;
          const gy = cy + oy;
          if (gx < 0 || gy < 0 || gx >= GN || gy >= GN) continue;
          for (let p = this.bHead[gy * GN + gx]; p >= 0; p = this.bNext[p]) {
            const o = this.bS[p];
            if (o === s.id) continue;
            const rr = r * 0.75 + this.rOf(p) * 0.85;
            if ((this.bX[p] - s.x) ** 2 + (this.bY[p] - s.y) ** 2 < rr * rr) {
              hit = o;
              break;
            }
          }
        }
      if (hit) dead.push([s, hit, "body"]);
    }
    for (const [s, by, cause] of dead) this.kill(s, by, cause);
    // mangiare
    for (const s of ss) {
      if (!s.alive) continue;
      const er = s.r + 0.9 + (s.boosting ? 0.4 : 0);
      const c = this.cellOf(s.x, s.y);
      const cx = c % GN;
      const cy = (c / GN) | 0;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox;
          const gy = cy + oy;
          if (gx < 0 || gy < 0 || gx >= GN || gy >= GN) continue;
          const list = this.fcell[gy * GN + gx];
          for (let k = list.length - 1; k >= 0; k--) {
            const f = list[k];
            if ((this.fx[f] - s.x) ** 2 + (this.fy[f] - s.y) ** 2 > er * er) continue;
            s.L += this.fv[f];
            this.events.push({ type: "eat", f, id: s.id, x: this.fx[f], y: this.fy[f], v: this.fv[f], c: this.fc[f], big: this.fbig[f] });
            this.removeFood(f);
          }
        }
      if (s.L > s.peak) s.peak = s.L;
    }
    // il cibo di fondo ricresce
    for (let k = 0; k < 6 && this.natural < this.foodTarget; k++) this.spawnNatural();
    // i bot rinascono
    if (this.respawnBots)
      for (const s of ss)
        if (!s.alive && s.bot && !s.human && this.t - s.deadAt > 2.5) this.spawn(s, START_LEN + Math.floor(this.rng() ** 3 * 160));
  }

  // ---------- IA dei bot ----------
  // Quanto spazio libero c'è nella direzione ang, fino a `look` metri.
  private room(s: Snake, ang: number, look: number) {
    const r = s.r;
    const step = Math.max(0.9, r);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let d = step; d <= look; d += step) {
      const x = s.x + ca * d;
      const y = s.y + sa * d;
      if (x * x + y * y > (R - r - 2) ** 2) return d;
      const c = this.cellOf(x, y);
      const cx = c % GN;
      const cy = (c / GN) | 0;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox;
          const gy = cy + oy;
          if (gx < 0 || gy < 0 || gx >= GN || gy >= GN) continue;
          for (let p = this.bHead[gy * GN + gx]; p >= 0; p = this.bNext[p]) {
            if (this.bS[p] === s.id) continue;
            const rr = r + this.rOf(p) + 0.7;
            if ((this.bX[p] - x) ** 2 + (this.bY[p] - y) ** 2 < rr * rr) return d;
          }
        }
    }
    return look;
  }

  think(s: Snake) {
    const ai = s.ai!;
    if (this.t < ai.next) return;
    ai.next = this.t + ai.react;
    const rng = this.rng;
    const r = s.r;
    const look = (7 + r * 5) * (0.65 + ai.skill * 0.5) * (s.boosting ? 1.6 : 1);
    let desired = s.a;
    let boost = false;
    let hasGoal = false;

    // caccia: taglia la strada (o arrotola) a chi è più piccolo e vicino
    if (ai.aggr > 0.3 && s.L > 25) {
      let best: Snake | null = null;
      let bd = 26;
      for (const o of this.snakes) {
        if (!o.alive || o === s || o.L > s.L * 0.85) continue;
        const d = Math.hypot(o.x - s.x, o.y - s.y);
        if (d < bd) (bd = d), (best = o);
      }
      if (best) {
        const dx = best.x - s.x;
        const dy = best.y - s.y;
        const bodyLen = s.n * SEG;
        if (ai.aggr > 0.6 && bodyLen > Math.PI * 2 * 7 && bd < 10) {
          // accerchiamento: gira attorno alla testa dell'altro stringendo
          desired = Math.atan2(dy, dx) + ai.side * (Math.PI / 2) * (bd > 6 ? 0.75 : 0.95);
          boost = bd < 7 && s.L > 60 && ai.aggr > 0.8;
        } else {
          const lead = 4 + bd * 0.6;
          desired = Math.atan2(dy + Math.sin(best.a) * lead, dx + Math.cos(best.a) * lead);
          boost = bd < 15 && s.L > 30 && ai.aggr > 0.5 && rng() < 0.7;
        }
        hasGoal = true;
      }
    }

    // cibo: il boccone migliore lì intorno, più avanti che dietro
    if (!hasGoal) {
      const fx = s.x + Math.cos(s.a) * 5;
      const fy = s.y + Math.sin(s.a) * 5;
      const c = this.cellOf(fx, fy);
      const cx = c % GN;
      const cy = (c / GN) | 0;
      let bs = 0;
      let bx = 0;
      let by = 0;
      let bbig = 0;
      for (let oy = -2; oy <= 2; oy++)
        for (let ox = -2; ox <= 2; ox++) {
          const gx = cx + ox;
          const gy = cy + oy;
          if (gx < 0 || gy < 0 || gx >= GN || gy >= GN) continue;
          for (const f of this.fcell[gy * GN + gx]) {
            const dx = this.fx[f] - s.x;
            const dy = this.fy[f] - s.y;
            const d = Math.hypot(dx, dy) + 0.5;
            const front = (dx * Math.cos(s.a) + dy * Math.sin(s.a)) / d;
            const sc = (this.fv[f] * (this.fbig[f] ? 2.5 : 1) * (front + 1.4)) / (d + 3);
            if (sc > bs) (bs = sc), (bx = dx), (by = dy), (bbig = this.fbig[f]);
          }
        }
      if (bs > 0) {
        desired = Math.atan2(by, bx);
        hasGoal = true;
        boost = !!bbig && Math.hypot(bx, by) < 14 && s.L > 25 && rng() < ai.aggr * 0.6;
      }
    }
    if (!hasGoal) {
      ai.wander += (rng() - 0.5) * 0.8;
      desired = s.a + Math.sin(ai.wander) * 0.6;
    }
    const dc = Math.hypot(s.x, s.y);
    if (dc > R * 0.8) desired = Math.atan2(-s.y, -s.x) + Math.sin(ai.wander) * 0.5;

    // pericolo: raggi a ventaglio, scegli il più libero vicino a dove vuoi andare
    const careless = rng() < (1 - ai.skill) * 0.12;
    if (!careless) {
      const fd = this.room(s, desired, look);
      if (fd < look) {
        let bestA = desired;
        let bestS = -1e9;
        let bestFree = 0;
        for (let k = -6; k <= 6; k++) {
          const ang = s.a + k * 0.32;
          const fr = this.room(s, ang, look);
          const sc = (fr / look) * 3 - Math.abs(wrap(ang - desired)) * 0.7;
          if (sc > bestS) (bestS = sc), (bestA = ang), (bestFree = fr);
        }
        desired = bestA;
        if (bestFree < look * 0.4) boost = false;
      }
    }
    s.want = desired;
    s.boost = boost && s.L > MIN_BOOST + 5;
  }

  // ---------- online: i client rifanno gli eventi del server ----------
  setFood(f: number, x: number, y: number, v: number, c: number, big: number) {
    if (this.fon[f]) this.removeFood(f);
    this.placeFood(f, x, y, v, c, big);
  }

  replay(e: Ev) {
    if (e.type === "spawn") {
      const s = this.snakes[e.id - 1];
      if (!s) return;
      this.layBody(s, e.x, e.y, e.a, e.L, e.turn);
      this.events.push(e);
    } else if (e.type === "death") {
      const s = this.snakes[e.id - 1];
      if (!s) return;
      s.alive = false;
      s.deadAt = this.t;
      if (e.by && e.by !== e.id && this.snakes[e.by - 1]) this.snakes[e.by - 1].kills++;
      this.events.push({ ...e, x: s.x, y: s.y, L: s.L });
    } else if (e.type === "food") {
      this.setFood(e.f, e.x, e.y, e.v, e.c, e.big);
    } else if (e.type === "overload") {
      this.ovUntil = e.on ? this.t + e.dur : this.t;
      this.events.push(e);
    } else if (e.type === "eat") {
      const f = e.f;
      if (!this.fon[f]) return;
      this.events.push({ type: "eat", f, id: e.id, x: this.fx[f], y: this.fy[f], v: this.fv[f], c: this.fc[f], big: this.fbig[f] });
      this.removeFood(f);
    }
  }

  get overloading() {
    return this.t < this.ovUntil;
  }

  // sovraccarico: scariche di token grossi lungo piste dritte (orizzontali, verticali, a 45°) su tutta l'arena
  private overload(dt: number) {
    if (this.t >= this.ovNext && !this.overloading) {
      this.ovUntil = this.t + OVERLOAD_DUR;
      this.ovNext = this.ovUntil + OVERLOAD_GAP[0] + this.rng() * (OVERLOAD_GAP[1] - OVERLOAD_GAP[0]);
      this.ovAcc = 0;
      this.events.push({ type: "overload", on: 1, dur: OVERLOAD_DUR });
    }
    if (this.ovUntil > 0 && this.t >= this.ovUntil && this.t - dt < this.ovUntil) this.events.push({ type: "overload", on: 0, dur: 0 });
    if (!this.overloading) return;
    // ~9 scariche al secondo, ognuna una fila di 7-14 token
    this.ovAcc += dt * 9;
    while (this.ovAcc >= 1) {
      this.ovAcc -= 1;
      const rng = this.rng;
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * (R - 14);
      let x = Math.cos(a) * r;
      let y = Math.sin(a) * r;
      const dir = Math.floor(rng() * 8) * (Math.PI / 4);
      const dx = Math.cos(dir) * 1.3;
      const dy = Math.sin(dir) * 1.3;
      const n = 7 + Math.floor(rng() * 8);
      const c = rng() < 0.5 ? 0 : 1;
      for (let k = 0; k < n; k++) {
        if (Math.hypot(x, y) > R - 6) break;
        if (this.addFood(x, y, 2 + rng() * 2, c, 1) < 0) return;
        x += dx;
        y += dy;
      }
    }
  }

  // classifica dal più lungo
  ranking() {
    return this.snakes.filter((s) => s.alive).sort((a, b) => b.L - a.L);
  }
}
