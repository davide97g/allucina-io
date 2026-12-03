// Copertina itch (630x500) e screenshot per la pagina: Chromium headless, niente finestre. `bun test/cover.ts`
import { chromium } from "playwright";
import { spawn } from "node:child_process";
const root = new URL("..", import.meta.url).pathname;
const PORT = 5392;
const web = spawn("bunx", ["serve", "dist", "-l", String(PORT)], { cwd: root, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--mute-audio"] });
const base = `http://localhost:${PORT}/?muto&noscore&shot`;
async function grab(q: string, w: number, h: number, wait: number, out: string, scale = 1, cover = false) {
  const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  await p.goto(`${base}&${q}`);
  await p.waitForTimeout(wait);
  if (cover) {
    // copertina: via l'HUD, il logo del titolo grande in basso
    await p.addStyleTag({ content: "#hud,#stats,#live,#minimap,#mute,#toast,#feed,#hypes,#padbar{display:none!important}" });
    await p.evaluate(() => {
      const h = document.querySelector("h1.logo")!.cloneNode(true) as HTMLElement;
      Object.assign(h.style, { position: "fixed", left: "0", right: "0", bottom: "38px", margin: "0", textAlign: "center", fontSize: "92px", zIndex: "50" });
      document.body.append(h);
    });
    await p.waitForTimeout(300);
  }
  await p.screenshot({ path: `${root}itch/${out}` });
  await p.close();
}
try {
  await grab("play&bot&seed=9&len=900&t=30&zoom=0.9", 630, 500, 5000, "cover-raw.png", 2, true);
  if (Bun.argv[2] === "cover") throw 0;
  await grab("play&bot&seed=5&len=400&t=20", 1280, 720, 5000, "screens/01-partita.png");
  await grab("play&bot&seed=5&len=300&overload=2", 1280, 720, 7000, "screens/02-chip-overload.png");
  await grab("seed=4", 1280, 720, 3000, "screens/03-titolo.png");
  await grab("play&bot&seed=9&len=1500&t=40&zoom=1.3", 1280, 720, 6000, "screens/04-gigante.png");
} finally {
  await browser.close();
  web.kill();
}
