// Screenshot senza finestra (Chromium headless): menu, partita desktop, telefono 390x844, partita con il pilota
// automatico. `bun run shots` (fa anche la build). Le immagini finiscono in shots/.
import { chromium, type Page } from "playwright";
import { spawn } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const PORT = 5384;
const web = spawn("bunx", ["serve", "dist", "-l", String(PORT)], { cwd: root, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--mute-audio"] });
const only = Bun.argv[2];

async function page(q: string, w: number, h: number, mobile = false): Promise<Page> {
  const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, hasTouch: mobile, isMobile: mobile });
  p.on("pageerror", (e) => console.log("[pageerror]", e.message));
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource|CORS|ERR_/.test(m.text()) && console.log("[console]", m.text()));
  await p.goto(`http://localhost:${PORT}/?muto&noscore&${q}`);
  await p.waitForFunction(() => !!(window as any).__al);
  return p;
}
const shot = (p: Page, name: string) => p.screenshot({ path: `${root}shots/${name}.png` });

try {
  if (!only || only === "title") {
    const p = await page("seed=4", 1280, 720);
    await p.waitForTimeout(2500);
    await shot(p, "menu");
    await p.close();
  }
  if (!only || only === "play") {
    const p = await page("play&seed=5&t=20", 1280, 720);
    await p.mouse.move(900, 300);
    await p.waitForTimeout(2500);
    await shot(p, "partita");
    console.log("partita:", await p.evaluate(() => ({ me: (window as any).__al.me(), fps: (window as any).__al.fps(), food: (window as any).__al.food() })));
    await p.close();
  }
  if (!only || only === "bot") {
    const p = await page("play&bot&seed=9&len=400&t=40", 1280, 720);
    await p.waitForTimeout(6000);
    await shot(p, "pilota");
    console.log("pilota:", await p.evaluate(() => ({ st: (window as any).__al.state(), me: (window as any).__al.me(), fps: (window as any).__al.fps() })));
    await p.close();
  }
  if (!only || only === "mobile") {
    const p = await page("touch&seed=6", 390, 844, true);
    await p.waitForTimeout(1500);
    await shot(p, "mobile-menu");
    await p.evaluate(() => (document.getElementById("play") as HTMLButtonElement).click());
    await p.waitForTimeout(2500);
    await shot(p, "mobile-partita");
    console.log("mobile:", await p.evaluate(() => ({ me: (window as any).__al.me(), fps: (window as any).__al.fps() })));
    await p.close();
  }
  if (!only || only === "death") {
    // vado dritto contro il bordo: schermata di fine
    const p = await page("play&seed=5&bots=6", 1280, 720);
    await p.waitForTimeout(500);
    for (let i = 0; i < 80; i++) {
      const done = await p.evaluate(() => {
        const a = (window as any).__al;
        const m = a.me();
        if (!m || !m.alive) return true;
        a.want(Math.atan2(m.y, m.x));
        a.boost(false);
        return false;
      });
      if (done) break;
      await p.waitForTimeout(250);
    }
    await p.waitForTimeout(500);
    await shot(p, "morte-glitch");
    await p.waitForTimeout(1800);
    await shot(p, "fine");
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(400);
    await shot(p, "mobile-fine");
    console.log("fine:", await p.evaluate(() => (window as any).__al.state()));
    await p.close();
  }
} finally {
  await browser.close();
  web.kill();
}
