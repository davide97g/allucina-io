// Grafica: scheda madre procedurale (shader), serpenti di token, cibo, particelle glitch, bordo, decorazioni.
// Tutto quello che si ripete (segmenti, token, particelle) è un unico InstancedBufferGeometry per tipo:
// pochi draw call anche con migliaia di pezzi.
import * as THREE from "three";
import { R } from "./world";

export const SKINS: { name: string; c: number; c2: number }[] = [
  { name: "Ciano", c: 0x2ef2ff, c2: 0x2a6bff },
  { name: "Magenta", c: 0xff3df0, c2: 0x7a2cff },
  { name: "Lime", c: 0xb4ff3e, c2: 0x12c46e },
  { name: "Ambra", c: 0xffb02e, c2: 0xff4d3d },
  { name: "Viola", c: 0xb07cff, c2: 0x3d4bff },
  { name: "Corallo", c: 0xff6a86, c2: 0xffc46b },
  { name: "Ghiaccio", c: 0x9fdcff, c2: 0x4d74ff },
  { name: "Smeraldo", c: 0x31ffa8, c2: 0x00a6ff },
  { name: "Oro", c: 0xffe14d, c2: 0xff7a00 },
  { name: "Rosso", c: 0xff3344, c2: 0x7a1240 },
];
export const SKIN_DESC = [
  "Il classico: ragiona in blu.",
  "Allucina con stile.",
  "Verde come un test che passa.",
  "Caldo come una GPU sotto carico.",
  "Pensa in profondità (latente).",
  "Morbido ma tagliente.",
  "Temperatura zero.",
  "Ottimizzato per mangiare.",
  "Il più costoso al token.",
  "Sempre in produzione di venerdì.",
];
// colori del cibo di fondo
export const FOOD_COLS = [0x2ef2ff, 0xff3df0, 0xb4ff3e, 0xffb02e, 0xb07cff, 0xffffff, 0xff6a86, 0x5b8cff];
export function foodColor(c: number): number {
  return c < 8 ? FOOD_COLS[c] : SKINS[(c - 8) % SKINS.length].c;
}

// ---------- scheda madre ----------
const groundVert = /* glsl */ `
varying vec2 vP;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const groundFrag = /* glsl */ `
uniform float uTime;
uniform float uR;
uniform float uBeat;
uniform float uOver;
varying vec2 vP;

float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float segD(vec2 p, vec2 a, vec2 b, out float u) {
  vec2 pa = p - a, ba = b - a;
  u = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * u);
}

// piste di rame su una griglia di lato s: tra due nodi vicini c'è una pista se l'hash lo dice
void traces(vec2 p, float s, float w, float seed, float dens, inout float tr, inout float pulse, inout float pad, inout vec3 pcol) {
  vec2 g = p / s;
  vec2 c = floor(g);
  float u;
  // 6 lati candidati della cella: sotto, sinistra, sopra, destra, diagonale, antidiagonale
  vec2 A[6]; vec2 B[6]; float H[6];
  A[0] = c; B[0] = c + vec2(1.0, 0.0); H[0] = h21(c + seed + vec2(0.13, 0.0));
  A[1] = c; B[1] = c + vec2(0.0, 1.0); H[1] = h21(c + seed + vec2(0.0, 0.37));
  A[2] = c + vec2(0.0, 1.0); B[2] = c + vec2(1.0, 1.0); H[2] = h21(c + vec2(0.0, 1.0) + seed + vec2(0.13, 0.0));
  A[3] = c + vec2(1.0, 0.0); B[3] = c + vec2(1.0, 1.0); H[3] = h21(c + vec2(1.0, 0.0) + seed + vec2(0.0, 0.37));
  A[4] = c; B[4] = c + vec2(1.0, 1.0); H[4] = h21(c + seed + vec2(0.71, 0.29)) * 2.2;
  A[5] = c + vec2(1.0, 0.0); B[5] = c + vec2(0.0, 1.0); H[5] = h21(c + seed + vec2(0.31, 0.83)) * 2.2;
  for (int i = 0; i < 6; i++) {
    if (H[i] > dens) continue;
    float d = segD(g, A[i], B[i], u);
    float k = smoothstep(w, w * 0.55, d);
    if (k <= 0.0) continue;
    tr = max(tr, k);
    float hh = fract(H[i] * 17.31);
    if (hh < mix(0.07, 0.3, uOver)) {
      float sp = (0.15 + hh * 4.0) * (1.0 + uOver * 2.5);
      float ph = fract(uTime * sp + hh * 7.0);
      float dir = hh < 0.035 ? u : 1.0 - u;
      float q = exp(-pow((dir - ph) * 7.0, 2.0));
      if (q * k > pulse) {
        pulse = q * k;
        pcol = hh < 0.02 ? vec3(1.0, 0.25, 0.95) : vec3(0.15, 0.95, 1.0);
      }
    }
  }
  // via: anelli sui nodi
  vec2 n = floor(g + 0.5);
  if (h21(n + seed + 3.1) < 0.12) {
    float d = length(g - n);
    pad = max(pad, smoothstep(w * 2.4, w * 2.0, d) * smoothstep(w * 0.7, w * 1.1, d));
  }
}

void main() {
  vec2 p = vP;
  float r = length(p);
  // fondo: maschera di saldatura verde-petrolio scurissima con un velo di trama
  vec3 col = mix(vec3(0.0025, 0.009, 0.010), vec3(0.004, 0.014, 0.014), h21(floor(p * 0.5)) * 0.5);
  col *= 0.9 + 0.1 * h21(floor(p * 4.0));
  float tr = 0.0, pulse = 0.0, pad = 0.0;
  vec3 pcol = vec3(0.0);
  traces(p, 2.4, 0.11, 0.0, 0.42, tr, pulse, pad, pcol);
  float tr2 = 0.0, pulse2 = 0.0, pad2 = 0.0;
  vec3 pcol2 = vec3(0.0);
  traces(p + 37.0, 7.0, 0.07, 9.0, 0.30, tr2, pulse2, pad2, pcol2);

  // chip sparsi: rettangoli neri con i piedini
  vec2 cg = p / 26.0;
  vec2 cc = floor(cg);
  float ch = h21(cc + 5.5);
  float chip = 0.0, pins = 0.0, die = 0.0;
  if (ch < 0.32) {
    vec2 ctr = (cc + 0.5 + (vec2(h21(cc + 1.7), h21(cc + 2.9)) - 0.5) * 0.3) * 26.0;
    vec2 hs = vec2(4.0 + h21(cc + 3.3) * 5.0, 3.0 + h21(cc + 4.4) * 5.0);
    vec2 q = abs(p - ctr);
    if (q.x < hs.x && q.y < hs.y) chip = 1.0;
    // piedini attorno
    vec2 qq = q - hs;
    if (max(qq.x, qq.y) < 1.2 && max(qq.x, qq.y) > 0.15 && min(q.x, q.y) < min(hs.x, hs.y) + 4.0) {
      float along = qq.x > qq.y ? p.y - ctr.y : p.x - ctr.x;
      if (abs(qq.x - qq.y) > 0.0 && (qq.x < 0.0 || qq.y < 0.0)) pins = step(0.5, fract(along * 1.1));
    }
    die = step(max(q.x / hs.x, q.y / hs.y), 0.45);
  }
  // il die gigante al centro
  vec2 qc = abs(p);
  float big = step(max(qc.x, qc.y), 24.0);
  float bigEdge = smoothstep(0.5, 0.0, abs(max(qc.x, qc.y) - 24.0));
  float grid = 0.0;
  if (big > 0.0) {
    vec2 f = abs(fract(p / 3.0) - 0.5);
    grid = smoothstep(0.47, 0.5, max(f.x, f.y));
    float cell = h21(floor(p / 3.0));
    col = mix(vec3(0.004, 0.005, 0.010), vec3(0.008, 0.007, 0.018), cell);
    col += vec3(0.05, 0.12, 0.3) * grid * 0.5;
    float blink = step(0.93, fract(cell * 11.0 + floor(uTime * 2.0 + cell * 5.0) * 0.37));
    col += vec3(0.1, 0.4, 0.8) * blink * (1.0 - grid) * 0.25;
    tr = 0.0; tr2 = 0.0; pulse = 0.0; pulse2 = 0.0; pad = 0.0; pad2 = 0.0;
  }

  vec3 copper = vec3(0.012, 0.045, 0.038);
  col = mix(col, copper, tr * 0.85 * (1.0 - chip));
  col = mix(col, copper * 1.3, tr2 * 0.9 * (1.0 - chip));
  col = mix(col, vec3(0.06, 0.04, 0.012), max(pad, pad2) * (1.0 - chip) * 0.9);
  col = mix(col, vec3(0.0015, 0.0018, 0.003), chip);
  col += vec3(0.01, 0.012, 0.016) * die * chip * step(0.5, fract((p.x + p.y) * 0.7));
  col = mix(col, vec3(0.07, 0.075, 0.08), pins * (1.0 - chip) * 0.9);
  col += pcol * pulse * 1.3 * (1.0 - chip);
  col += pcol2 * pulse2 * 1.1 * (1.0 - chip);
  col += vec3(0.1, 0.5, 1.0) * bigEdge * (0.7 + uBeat * 0.9);

  // CHIP OVERLOAD: tutte le piste si accendono, onde di energia corrono verso il centro, i chip pulsano
  if (uOver > 0.001) {
    float wave = pow(0.5 + 0.5 * sin(r * 0.55 + uTime * 9.0), 5.0);
    float flow = pow(0.5 + 0.5 * sin((p.x - p.y) * 0.9 - uTime * 13.0), 3.0);
    vec3 eA = vec3(0.15, 0.95, 1.0);
    vec3 eB = vec3(1.0, 0.25, 0.95);
    vec3 ec = mix(eA, eB, 0.5 + 0.5 * sin(r * 0.08 - uTime * 1.7));
    float lit = (tr + tr2 * 0.8) * (1.0 - chip);
    col += ec * lit * uOver * (0.015 + 0.16 * wave + 0.12 * flow * wave);
    col += ec * max(pad, pad2) * (1.0 - chip) * uOver * (0.05 + 0.3 * wave);
    col += eB * pins * uOver * (0.1 + 0.3 * wave);
    col += eA * die * chip * uOver * (0.05 + 0.25 * wave);
    col += eA * grid * big * uOver * (0.1 + 0.4 * wave);
    col += vec3(1.0, 0.95, 1.0) * bigEdge * uOver * 0.8;
  }

  // led smd che lampeggiano
  vec2 lg = p / 9.0;
  vec2 lc = floor(lg);
  float lh = h21(lc + 8.8);
  if (lh < 0.1 && chip < 0.5 && big < 0.5) {
    vec2 lp = (lc + 0.5) * 9.0;
    vec2 lq = abs(p - lp);
    float on = step(0.5, fract(uTime * (0.3 + lh * 4.0) + lh * 13.0));
    float led = step(lq.x, 0.35) * step(lq.y, 0.2);
    vec3 lcol = lh < 0.03 ? vec3(1.0, 0.15, 0.2) : lh < 0.06 ? vec3(0.2, 1.0, 0.4) : vec3(0.3, 0.5, 1.0);
    col = mix(col, lcol * (0.05 + on * 2.5), led);
    col += lcol * on * 0.06 * exp(-dot(lq, lq) * 1.5);
  }

  // bordo mortale: rosso che sale, strisce di pericolo
  float edge = smoothstep(uR - 10.0, uR, r);
  float ang = atan(p.y, p.x);
  float stripes = step(0.5, fract(ang * uR / 4.0 + r * 0.25 - uTime * 0.6));
  col = mix(col, col * 0.4 + vec3(0.06, 0.002, 0.01) * (0.4 + 0.6 * stripes), edge * 0.85);
  float ring = exp(-pow((r - uR) * 1.6, 2.0));
  col += vec3(1.0, 0.08, 0.22) * ring * (1.6 + 0.6 * sin(uTime * 6.0));
  // fuori: la scheda continua ma spenta
  float outside = smoothstep(uR, uR + 0.6, r);
  col = mix(col, col * 0.35 + vec3(0.004, 0.0, 0.002), outside);
  gl_FragColor = vec4(col, 1.0);
}`;

export function makeGround() {
  const uniforms = { uTime: { value: 0 }, uR: { value: R }, uBeat: { value: 0 }, uOver: { value: 0 } };
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * R + 160, 2 * R + 160),
    new THREE.ShaderMaterial({ uniforms, vertexShader: groundVert, fragmentShader: groundFrag }),
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = -10;
  return { mesh: m, uniforms };
}

// muro luminoso sul bordo
export function makeWall() {
  const geo = new THREE.CylinderGeometry(R + 0.3, R + 0.3, 2.2, 256, 1, true);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying vec2 vUv;
      void main(){
        float y = vUv.y;
        float s = step(0.5, fract(vUv.x * 420.0 - uTime * 1.5));
        float a = pow(1.0 - y, 2.2) * (0.6 + 0.4 * s);
        float scan = 0.5 + 0.5 * sin(y * 30.0 - uTime * 8.0);
        gl_FragColor = vec4(vec3(1.0, 0.12, 0.3) * (1.4 + scan * 0.6), a);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.y = 1.1;
  return { mesh: m, uniforms: mat.uniforms };
}

// condensatori, chip e dissipatori fuori dall'arena: profondità quando sei vicino al bordo
export function makeDecor(seed = 1) {
  const g = new THREE.Group();
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const capMat = new THREE.MeshStandardMaterial({ color: 0x1a2230, metalness: 0.7, roughness: 0.35 });
  const capTop = new THREE.MeshStandardMaterial({ color: 0x9aa7b8, metalness: 0.9, roughness: 0.25 });
  const chipMat = new THREE.MeshStandardMaterial({ color: 0x0b0d12, metalness: 0.3, roughness: 0.6 });
  const sinkMat = new THREE.MeshStandardMaterial({ color: 0x3a4250, metalness: 0.9, roughness: 0.35 });
  const ledMats = [0xff2040, 0x20ff70, 0x3080ff, 0xffb020].map((c) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(3) }));
  const cap = new THREE.CylinderGeometry(1, 1, 1, 20);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const ledGeo = new THREE.BoxGeometry(0.6, 0.3, 0.4);
  const leds: THREE.Mesh[] = [];
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2;
    const d = R + 5 + rnd() * 45;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const k = rnd();
    if (k < 0.45) {
      const rr = 1.2 + rnd() * 2.2;
      const h = 2.5 + rnd() * 5;
      const c = new THREE.Mesh(cap, capMat);
      c.scale.set(rr, h, rr);
      c.position.set(x, h / 2, z);
      const t = new THREE.Mesh(cap, capTop);
      t.scale.set(rr * 0.98, 0.15, rr * 0.98);
      t.position.set(x, h + 0.05, z);
      g.add(c, t);
    } else if (k < 0.8) {
      const w = 5 + rnd() * 10;
      const l = 5 + rnd() * 10;
      const c = new THREE.Mesh(box, chipMat);
      c.scale.set(w, 0.9, l);
      c.position.set(x, 0.45, z);
      c.rotation.y = Math.round(rnd() * 4) * (Math.PI / 2);
      g.add(c);
    } else {
      // dissipatore a lamelle
      const w = 8 + rnd() * 8;
      const fins = 7;
      const sg = new THREE.Group();
      for (let f = 0; f < fins; f++) {
        const fin = new THREE.Mesh(box, sinkMat);
        fin.scale.set(0.4, 3.5, w);
        fin.position.set((f - fins / 2) * 1.3, 1.75, 0);
        sg.add(fin);
      }
      sg.position.set(x, 0, z);
      sg.rotation.y = rnd() * Math.PI;
      g.add(sg);
    }
    if (rnd() < 0.5) {
      const led = new THREE.Mesh(ledGeo, ledMats[Math.floor(rnd() * 4)]);
      led.position.set(x + 3, 0.15, z + 2);
      leds.push(led);
      g.add(led);
    }
  }
  return { group: g, leds };
}

// ---------- serpenti ----------
// Ogni segmento è un quad orizzontale; lo stesso buffer va disegnato due volte: alone (additivo) e corpo.
const snakeVert = /* glsl */ `
attribute vec4 iPos;   // x, z, raggio, testa (0/1)
attribute vec3 iCol;
attribute vec3 iCol2;
attribute vec4 iPar;   // seq, luce, angolo, alpha
uniform float uHalo;
varying vec2 vUv;
varying vec3 vCol;
varying vec3 vCol2;
varying vec4 vPar;
varying float vHead;
void main() {
  float s = iPos.z * (uHalo > 0.5 ? 2.3 : 1.0);
  vec3 w = vec3(iPos.x + position.x * s, 0.0, iPos.y + position.y * s);
  vUv = position.xy * (uHalo > 0.5 ? 2.3 : 1.0);
  vCol = iCol; vCol2 = iCol2; vPar = iPar; vHead = iPos.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const snakeFrag = /* glsl */ `
uniform float uTime;
uniform float uHalo;
varying vec2 vUv;
varying vec3 vCol;
varying vec3 vCol2;
varying vec4 vPar;
varying float vHead;
void main() {
  float d = length(vUv);
  float seq = vPar.x;
  float light = vPar.y;
  float alpha = vPar.w;
  // a strisce: due toni che si alternano ogni 7 punti
  float band = step(0.5, fract(seq / 14.0));
  vec3 base = mix(vCol, vCol2, band * 0.75);
  // il dato che scorre dalla testa alla coda
  float flow = pow(0.5 + 0.5 * sin(seq * 0.45 + uTime * 11.0), 6.0);
  if (uHalo > 0.5) {
    float a = exp(-d * d * 1.8) * 0.045 * (0.5 + light * 1.2 + flow * 0.4) * alpha;
    gl_FragColor = vec4(base * a, a);
    return;
  }
  if (d > 1.0) discard;
  vec3 n = vec3(vUv, sqrt(max(0.0, 1.0 - d * d)));
  float dif = clamp(dot(n, normalize(vec3(-0.45, 0.55, 0.75))), 0.0, 1.0);
  vec3 col = base * (0.18 + 0.55 * dif);
  // bordo al neon
  col += base * smoothstep(0.6, 0.97, d) * (0.55 + light * 0.9);
  col += mix(base, vec3(1.0), 0.3) * flow * 0.45 * (1.0 - d * 0.5);
  col += vec3(1.0) * pow(max(0.0, dot(n, normalize(vec3(-0.3, 0.5, 0.8)))), 28.0) * 0.35;
  col *= 0.75 + light * 0.45;
  if (vHead > 0.5) {
    // occhi a pixel: due quadrati luminosi che guardano avanti
    float ang = vPar.z;
    vec2 f = vec2(cos(ang), sin(ang));
    vec2 rgt = vec2(-f.y, f.x);
    vec2 q = vec2(dot(vUv, f), dot(vUv, rgt));
    float blink = step(0.06, fract(uTime * 0.31 + seq * 0.013));
    for (int k = 0; k < 2; k++) {
      vec2 e = q - vec2(0.28, k == 0 ? -0.4 : 0.4);
      float eye = step(max(abs(e.x), abs(e.y) / max(blink, 0.15)), 0.24);
      col = mix(col, vec3(1.1), eye);
      vec2 pp = e - vec2(0.09, 0.0);
      float pup = step(max(abs(pp.x), abs(pp.y)), 0.11) * eye;
      col = mix(col, vec3(0.02, 0.02, 0.05), pup);
    }
  }
  float a = smoothstep(1.0, 0.93, d) * alpha;
  gl_FragColor = vec4(col, a);
}`;

export class SnakeMesh {
  max: number;
  geo: THREE.InstancedBufferGeometry;
  pos: Float32Array;
  col: Float32Array;
  col2: Float32Array;
  par: Float32Array;
  attrs: THREE.InstancedBufferAttribute[];
  count = 0;
  uniforms = { uTime: { value: 0 } };
  body: THREE.Mesh;
  halo: THREE.Mesh;
  constructor(max: number) {
    this.max = max;
    const base = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute("position", base.getAttribute("position"));
    this.pos = new Float32Array(max * 4);
    this.col = new Float32Array(max * 3);
    this.col2 = new Float32Array(max * 3);
    this.par = new Float32Array(max * 4);
    const mk = (a: Float32Array, n: number, name: string) => {
      const at = new THREE.InstancedBufferAttribute(a, n);
      at.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, at);
      return at;
    };
    this.attrs = [mk(this.pos, 4, "iPos"), mk(this.col, 3, "iCol"), mk(this.col2, 3, "iCol2"), mk(this.par, 4, "iPar")];
    geo.instanceCount = 0;
    this.geo = geo;
    const common = { vertexShader: snakeVert, fragmentShader: snakeFrag, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide };
    this.halo = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ ...common, uniforms: { uTime: this.uniforms.uTime, uHalo: { value: 1 } }, blending: THREE.AdditiveBlending }),
    );
    this.body = new THREE.Mesh(geo, new THREE.ShaderMaterial({ ...common, uniforms: { uTime: this.uniforms.uTime, uHalo: { value: 0 } } }));
    for (const m of [this.halo, this.body]) {
      m.frustumCulled = false;
    }
    this.halo.renderOrder = 1;
    this.body.renderOrder = 2;
  }
  begin() {
    this.count = 0;
  }
  push(x: number, z: number, r: number, head: number, c: THREE.Color, c2: THREE.Color, seq: number, light: number, ang: number, alpha: number) {
    if (this.count >= this.max) return;
    const i = this.count++;
    this.pos[i * 4] = x;
    this.pos[i * 4 + 1] = z;
    this.pos[i * 4 + 2] = r;
    this.pos[i * 4 + 3] = head;
    this.col[i * 3] = c.r;
    this.col[i * 3 + 1] = c.g;
    this.col[i * 3 + 2] = c.b;
    this.col2[i * 3] = c2.r;
    this.col2[i * 3 + 1] = c2.g;
    this.col2[i * 3 + 2] = c2.b;
    this.par[i * 4] = seq;
    this.par[i * 4 + 1] = light;
    this.par[i * 4 + 2] = ang;
    this.par[i * 4 + 3] = alpha;
  }
  end() {
    this.geo.instanceCount = this.count;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

// ---------- token (cibo) e particelle: punti luminosi additivi ----------
const dotVert = /* glsl */ `
attribute vec4 iPos;  // x, z, dimensione, y
attribute vec4 iCol;  // rgb, glitch
attribute float iPh;
varying vec2 vUv;
varying vec4 vCol;
varying float vPh;
uniform float uTime;
void main() {
  float s = iPos.z;
  vec3 w = vec3(iPos.x + position.x * s, iPos.w, iPos.y + position.y * s);
  vUv = position.xy;
  vCol = iCol; vPh = iPh;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const dotFrag = /* glsl */ `
uniform float uTime;
uniform float uSquare;
varying vec2 vUv;
varying vec4 vCol;
varying float vPh;
float h(float x) { return fract(sin(x * 91.3) * 43758.5); }
void main() {
  float g = vCol.a;
  vec2 uv = vUv;
  float tick = floor(uTime * 14.0 + vPh * 50.0);
  if (g > 0.5) {
    // token "allucinato": pixel quadrati che tremano e canali sfasati
    uv += (vec2(h(tick + vPh), h(tick * 1.7 + vPh)) - 0.5) * 0.18;
  }
  float pulse = 0.75 + 0.25 * sin(uTime * 4.0 + vPh * 6.28);
  float d = uSquare > 0.5 || g > 0.5 ? max(abs(uv.x), abs(uv.y)) : length(uv);
  float core = smoothstep(0.42, 0.3, d);
  float halo = exp(-d * d * 7.0) * 0.55;
  vec3 c = vCol.rgb;
  vec3 col = c * (core * 0.9 + halo * 0.5) * pulse + vec3(1.0) * core * 0.15;
  if (g > 0.5) {
    float sh = 0.12;
    float dr = max(abs(uv.x - sh), abs(uv.y));
    float db = max(abs(uv.x + sh), abs(uv.y));
    col.r += smoothstep(0.42, 0.3, dr) * 0.8;
    col.b += smoothstep(0.42, 0.3, db) * 0.8;
    col *= 0.85 + 0.3 * step(0.5, h(tick * 3.1 + vPh));
  }
  float a = max(core, halo);
  if (a < 0.01) discard;
  gl_FragColor = vec4(col * a, a);
}`;

export class DotMesh {
  max: number;
  geo: THREE.InstancedBufferGeometry;
  pos: Float32Array;
  col: Float32Array;
  ph: Float32Array;
  attrs: THREE.InstancedBufferAttribute[];
  count = 0;
  mesh: THREE.Mesh;
  uniforms: { uTime: { value: number }; uSquare: { value: number } };
  constructor(max: number, square: boolean, order: number) {
    this.max = max;
    const base = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute("position", base.getAttribute("position"));
    this.pos = new Float32Array(max * 4);
    this.col = new Float32Array(max * 4);
    this.ph = new Float32Array(max);
    const mk = (a: Float32Array, n: number, name: string) => {
      const at = new THREE.InstancedBufferAttribute(a, n);
      at.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, at);
      return at;
    };
    this.attrs = [mk(this.pos, 4, "iPos"), mk(this.col, 4, "iCol"), mk(this.ph, 1, "iPh")];
    geo.instanceCount = 0;
    this.geo = geo;
    this.uniforms = { uTime: { value: 0 }, uSquare: { value: square ? 1 : 0 } };
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: dotVert,
        fragmentShader: dotFrag,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }
  begin() {
    this.count = 0;
  }
  push(x: number, z: number, size: number, y: number, r: number, g: number, b: number, glitch: number, ph: number) {
    if (this.count >= this.max) return;
    const i = this.count++;
    this.pos[i * 4] = x;
    this.pos[i * 4 + 1] = z;
    this.pos[i * 4 + 2] = size;
    this.pos[i * 4 + 3] = y;
    this.col[i * 4] = r;
    this.col[i * 4 + 1] = g;
    this.col[i * 4 + 2] = b;
    this.col[i * 4 + 3] = glitch;
    this.ph[i] = ph;
  }
  end() {
    this.geo.instanceCount = this.count;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

// ---------- glitch a tutto schermo (morte, allucinazione) ----------
export const GlitchShader = {
  uniforms: { tDiffuse: { value: null }, uAmt: { value: 0 }, uTime: { value: 0 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uAmt; uniform float uTime; varying vec2 vUv;
    float h(float x){ return fract(sin(x * 78.233) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      float t = floor(uTime * 24.0);
      float row = floor(uv.y * 28.0);
      float k = step(1.0 - uAmt * 0.7, h(row + t * 1.3));
      uv.x += (h(row * 3.1 + t) - 0.5) * 0.12 * uAmt * k;
      float sh = 0.012 * uAmt;
      vec3 c;
      c.r = texture2D(tDiffuse, uv + vec2(sh, 0.0)).r;
      c.g = texture2D(tDiffuse, uv).g;
      c.b = texture2D(tDiffuse, uv - vec2(sh, 0.0)).b;
      c *= 1.0 - 0.18 * uAmt * step(0.5, fract(vUv.y * 240.0));
      gl_FragColor = vec4(c, 1.0);
    }`,
};

// etichetta col nome sopra la testa
export function makeLabel(text: string, color: number, me: boolean): THREE.Sprite {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  const font = `700 44px "Chakra Petch", system-ui, sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 24;
  c.width = w;
  c.height = 64;
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 8;
  ctx.strokeStyle = "rgba(0,0,0,0.75)";
  ctx.strokeText(text, w / 2, 34);
  ctx.fillStyle = me ? "#ffffff" : `#${new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.45).getHexString()}`;
  ctx.fillText(text, w / 2, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  s.userData.aspect = w / 64;
  s.renderOrder = 20;
  return s;
}

// ---------- glifi dei token sul corpo ----------
// Un atlante 8x8 di caratteri disegnato al volo; ogni "token" del serpente ne porta uno, scuro e inciso.
export const GLYPHS = "01{}<>/=+*#$%&λΣΔπΩ@?!AIQZXK;:[]~^ψ∞≈≠∂∑µßæøÆЖЯ字言語ア知力0110";
const glyphVert = /* glsl */ `
attribute vec4 iPos; // x, z, dimensione, glifo
attribute vec4 iCol; // rgb, alpha
varying vec2 vUv;
varying vec4 vCol;
varying float vG;
void main() {
  float s = iPos.z;
  vec3 w = vec3(iPos.x + position.x * s, 0.0, iPos.y - position.y * s);
  vUv = position.xy * 0.5 + 0.5;
  vCol = iCol; vG = iPos.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const glyphFrag = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vCol;
varying float vG;
void main() {
  float g = floor(vG + 0.5);
  vec2 cell = vec2(mod(g, 8.0), floor(g / 8.0));
  vec2 uv = vec2((cell.x + vUv.x) / 8.0, 1.0 - (cell.y + 1.0 - vUv.y) / 8.0);
  float a = texture2D(uAtlas, uv).a * vCol.a;
  if (a < 0.02) discard;
  gl_FragColor = vec4(vCol.rgb, a);
}`;

export class GlyphMesh {
  max: number;
  geo: THREE.InstancedBufferGeometry;
  pos: Float32Array;
  col: Float32Array;
  attrs: THREE.InstancedBufferAttribute[];
  count = 0;
  mesh: THREE.Mesh;
  tex: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
  constructor(max: number) {
    this.max = max;
    const base = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute("position", base.getAttribute("position"));
    this.pos = new Float32Array(max * 4);
    this.col = new Float32Array(max * 4);
    const mk = (a: Float32Array, n: number, name: string) => {
      const at = new THREE.InstancedBufferAttribute(a, n);
      at.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, at);
      return at;
    };
    this.attrs = [mk(this.pos, 4, "iPos"), mk(this.col, 4, "iCol")];
    geo.instanceCount = 0;
    this.geo = geo;
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = 512;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.generateMipmaps = true;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.draw();
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: { uAtlas: { value: this.tex } },
        vertexShader: glyphVert,
        fragmentShader: glyphFrag,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2.5;
  }
  draw() {
    const c = this.canvas.getContext("2d")!;
    c.clearRect(0, 0, 512, 512);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = `700 44px "Space Mono", ui-monospace, monospace`;
    const chars = [...GLYPHS];
    for (let i = 0; i < 64; i++) c.fillText(chars[i % chars.length], (i % 8) * 64 + 32, Math.floor(i / 8) * 64 + 35);
    this.tex.needsUpdate = true;
  }
  begin() {
    this.count = 0;
  }
  push(x: number, z: number, size: number, glyph: number, r: number, g: number, b: number, a: number) {
    if (this.count >= this.max) return;
    const i = this.count++;
    this.pos[i * 4] = x;
    this.pos[i * 4 + 1] = z;
    this.pos[i * 4 + 2] = size;
    this.pos[i * 4 + 3] = glyph;
    this.col[i * 4] = r;
    this.col[i * 4 + 1] = g;
    this.col[i * 4 + 2] = b;
    this.col[i * 4 + 3] = a;
  }
  end() {
    this.geo.instanceCount = this.count;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }
}
