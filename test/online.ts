// Prova dell'online senza finestre: server locale, 3 browser headless, lobby, partita con bot, coerenza tra client,
// morte e rinascita. `bun run test:online` (fa anche la build). Screenshot in shots/online-*.png.
import { chromium, type Page } from "playwright";
import { spawn } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const WEB = 5385;
const LOBBY = 8798;
const web = spawn("bunx", ["serve", "dist", "-l", String(WEB)], { cwd: root, stdio: "ignore" });
const srv = spawn("bun", ["server/lobby.ts"], { cwd: root, env: { ...process.env, PORT: String(LOBBY), LOBBY_MIN: "3", LOBBY_COUNTDOWN: "3" }, stdio: ["ignore", "pipe", "inherit"] });
srv.stdout!.on("data", (d) => process.stdout.write(`[server] ${d}`));
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--mute-audio"] });
const AL = "(window as any).__al";
let fail = 0;
const check = (ok: boolean, what: string) => {
  console.log(ok ? "ok  " : "FAIL", what);
  if (!ok) fail++;
};

try {
  const pages: Page[] = [];
  const nicks = ["Alfa", "Beta", "Gamma"];
  for (let i = 0; i < 3; i++) {
    const p = await browser.newPage({ viewport: i === 2 ? { width: 390, height: 844 } : { width: 1100, height: 680 }, hasTouch: i === 2, isMobile: i === 2, deviceScaleFactor: i === 2 ? 2 : 1 });
    p.on("pageerror", (e) => console.log(`[pageerror ${i}]`, e.message));
    await p.goto(`http://localhost:${WEB}/?muto&noscore&lobby=${LOBBY}${i === 2 ? "&touch" : ""}`);
    await p.waitForFunction(() => !!(window as any).__al);
    await p.fill("#nick-input", nicks[i]);
    await p.evaluate(() => (document.getElementById("online") as HTMLButtonElement).click());
    pages.push(p);
    await p.waitForTimeout(400);
  }
  await pages[0].waitForTimeout(600);
  console.log("lobby:", await pages[0].evaluate(() => document.getElementById("lobby-status")!.textContent));
  await pages[0].screenshot({ path: `${root}shots/online-lobby.png` });
  for (const p of pages) await p.waitForFunction(() => (window as any).__al.state() === "play", null, { timeout: 10000 });
  check(true, "tutti e 3 in partita");
  // ognuno gira in tondo, per un po'
  for (let k = 0; k < 24; k++) {
    for (const [i, p] of pages.entries())
      await p.evaluate((i) => {
        const a = (window as any).__al;
        const m = a.me();
        if (m && m.alive) a.want(m.a + 0.35 + i * 0.1);
      }, i);
    await pages[0].waitForTimeout(250);
  }
  const snap = async (p: Page) =>
    p.evaluate(() => {
      const a = (window as any).__al;
      a.drain();
      return { food: a.food(), snakes: a.snakes(), me: a.me(), fps: a.fps() };
    });
  const st = await Promise.all(pages.map(snap));
  check(st.every((s) => s.snakes.length === 10), "10 serpenti per stanza (3 veri + 7 bot)");
  console.log("nomi:", st[0].snakes.map((s: any) => s.name).join(", "));
  console.log("cibo per client:", st.map((s) => s.food).join(" / "), " fps:", st.map((s) => s.fps).join(" / "));
  check(Math.max(...st.map((s) => s.food)) - Math.min(...st.map((s) => s.food)) < 40, "stesso cibo su tutti i client (±in volo)");
  // stesse lunghezze (a meno del ritardo di rete)
  const diffs = st[0].snakes.map((s: any, i: number) => Math.max(...st.map((x) => Math.abs(x.snakes[i].L - s.L))));
  check(Math.max(...diffs) < 25, `lunghezze coerenti tra client (scarto max ${Math.max(...diffs)})`);
  for (const [i, p] of pages.entries()) await p.screenshot({ path: `${root}shots/online-${i + 1}.png` });

  // il primo va contro il bordo, poi rinasce
  for (let k = 0; k < 120; k++) {
    const dead = await pages[0].evaluate(() => {
      const a = (window as any).__al;
      const m = a.me();
      if (!m.alive) return true;
      a.want(Math.atan2(m.y, m.x));
      a.boost(true);
      return false;
    });
    if (dead) break;
    await pages[0].waitForTimeout(200);
  }
  await pages[0].waitForFunction(() => (window as any).__al.state() === "over", null, { timeout: 8000 });
  check(true, "morto contro il bordo: pannello di fine");
  await pages[0].screenshot({ path: `${root}shots/online-morto.png` });
  check((await pages[0].evaluate(() => document.getElementById("retry")!.textContent)) === "RINASCI", "bottone RINASCI");
  await pages[0].evaluate(() => (document.getElementById("retry") as HTMLButtonElement).click());
  await pages[0].waitForFunction(() => (window as any).__al.me()?.alive === true, null, { timeout: 5000 });
  check(true, "rinato nella stessa stanza");
  await pages[0].waitForTimeout(1000);
  const again = await Promise.all(pages.map(snap));
  check(again.every((s) => s.snakes[0].alive), "gli altri lo vedono di nuovo vivo");

  // gli altri escono: la stanza si chiude
  await pages[1].close();
  await pages[2].close();
  await pages[0].evaluate(() => (document.getElementById("menu") as HTMLButtonElement)?.click());
  await pages[0].waitForTimeout(600);
  const health = await (await fetch(`http://127.0.0.1:${LOBBY}/lobby/allucina/health`)).json();
  console.log("health dopo l'uscita:", health);
} catch (e) {
  console.log("FAIL", e);
  fail++;
} finally {
  await browser.close();
  web.kill();
  srv.kill();
}
console.log(fail ? `${fail} controlli falliti` : "tutto ok");
process.exit(fail ? 1 : 0);
