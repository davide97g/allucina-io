import { expect, test } from "bun:test";
import { World, R, START_LEN, MIN_BOOST, pointsOf, type Ev } from "../src/world";

const step = (w: World, secs: number) => {
  for (let i = 0; i < secs * 60; i++) w.step(1 / 60);
};

test("mangiare fa crescere, il corpo segue la lunghezza", () => {
  const w = new World(1, { food: 0 });
  const s = w.add("a", 0, true, false);
  s.x = s.y = 0;
  w.layBody(s, 0, 0, 0, START_LEN, 0);
  for (let i = 1; i <= 20; i++) w.addFood(i * 0.5, 0, 2, 0, 0);
  s.want = 0;
  step(w, 1.5);
  expect(s.L).toBeGreaterThan(START_LEN + 30);
  step(w, 3);
  expect(s.n).toBe(pointsOf(s.L));
});

test("lo scatto consuma lunghezza e lascia token dietro", () => {
  const w = new World(2, { food: 0 });
  const s = w.add("a", 3, true, false);
  w.layBody(s, 0, 0, 0, 80, 0);
  s.boost = true;
  const before = w.foodCount;
  step(w, 1);
  expect(s.L).toBeLessThan(80);
  expect(w.foodCount).toBeGreaterThan(before);
  // sotto il minimo non scatta più
  s.L = MIN_BOOST - 1;
  step(w, 0.1);
  expect(s.boosting).toBe(false);
});

test("il muso contro il corpo di un altro: muore e si sfalda in token grandi", () => {
  const w = new World(3, { food: 0 });
  const a = w.add("a", 0, true, false);
  const b = w.add("b", 1, true, false);
  w.layBody(b, 0, 10, 0, 200, 0); // corpo orizzontale verso sinistra, a y = 10
  w.layBody(a, -5, 5, Math.PI / 2, START_LEN, 0); // punta dritto sul corpo di b
  a.want = Math.PI / 2;
  b.want = 0;
  const ev: Ev[] = [];
  for (let i = 0; i < 120 && a.alive; i++) {
    w.step(1 / 60);
    ev.push(...w.events);
    w.events.length = 0;
  }
  expect(a.alive).toBe(false);
  expect(b.alive).toBe(true);
  expect(b.kills).toBe(1);
  const d = ev.find((e) => e.type === "death");
  expect(d && d.type === "death" && d.by).toBe(b.id);
  expect(ev.filter((e) => e.type === "food" && e.big).length).toBeGreaterThan(5);
});

test("il bordo uccide", () => {
  const w = new World(4, { food: 0 });
  const s = w.add("a", 0, true, false);
  w.layBody(s, R - 3, 0, 0, START_LEN, 0);
  s.want = 0;
  step(w, 1);
  expect(s.alive).toBe(false);
});

test("un mondo specchio che rigioca gli eventi ha lo stesso cibo", () => {
  const w = new World(5, { food: 800 });
  for (let i = 0; i < 8; i++) w.add(`b${i}`, i, false, true, 10 + i * 60);
  const m = new World(5, { mirror: true });
  for (const s of w.snakes) m.add(s.name, s.skin, false, false);
  for (let k = 0; k < 600; k++) {
    for (const e of w.events) m.replay(e);
    w.events.length = 0;
    m.events.length = 0;
    w.step(1 / 60);
  }
  for (const e of w.events) m.replay(e);
  expect(m.foodCount).toBe(w.foodCount);
  for (let f = 0; f < 14000; f++) if (w.fon[f]) expect(m.fon[f]).toBe(1);
});

test("i bot sopravvivono e crescono (partita di 60 s)", () => {
  const w = new World(6);
  for (let i = 0; i < 12; i++) w.add(`b${i}`, i % 10, false, true);
  step(w, 60);
  const alive = w.snakes.filter((s) => s.alive);
  expect(alive.length).toBeGreaterThan(8);
  expect(Math.max(...w.snakes.map((s) => s.peak))).toBeGreaterThan(60);
});
