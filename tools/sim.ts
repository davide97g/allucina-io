// Partita di soli bot, senza grafica: `bun run sim [secondi] [seed] [bot]`.
// Controlla che i bot mangino, crescano, muoiano per motivi sensati e che il passo resti veloce.
import { World, BOT_NAMES, SKINS_N } from "../src/world";

const secs = Number(Bun.argv[2] || 180);
const seed = Number(Bun.argv[3] || 7);
const nb = Number(Bun.argv[4] || 15);
const w = new World(seed);
for (let i = 0; i < nb; i++) w.add(BOT_NAMES[i % BOT_NAMES.length], i % SKINS_N, false, true, 10 + Math.floor(w.rng() ** 2.5 * 900));
w.events.length = 0;

const causes: Record<string, number> = {};
let eats = 0;
let worst = 0;
const dt = 1 / 60;
const t0 = performance.now();
for (let s = 0; s < secs / dt; s++) {
  const a = performance.now();
  w.step(dt);
  worst = Math.max(worst, performance.now() - a);
  for (const e of w.events) {
    if (e.type === "death") causes[e.cause] = (causes[e.cause] || 0) + 1;
    if (e.type === "eat") eats++;
  }
  w.events.length = 0;
}
const ms = performance.now() - t0;
console.log(`${secs}s simulati in ${(ms / 1000).toFixed(2)}s (${((ms / (secs / dt)) * 1000).toFixed(0)} µs/passo), passo peggiore ${worst.toFixed(1)} ms`);
console.log(`token mangiati ${eats}, morti`, causes, `cibo in giro ${w.foodCount} (di fondo ${w.natural})`);
console.table(
  w.snakes
    .map((s) => ({ nome: s.name, vivo: s.alive, L: Math.round(s.L), picco: Math.round(s.peak), kill: s.kills }))
    .sort((a, b) => b.picco - a.picco),
);
