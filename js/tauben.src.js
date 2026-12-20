// Quelltext für js/tauben.min.js. Bauen mit: npm install three esbuild && npx esbuild js/tauben.src.js --bundle --minify --format=esm --target=es2019 --legal-comments=eof --outfile=js/tauben.min.js
// Weiße 3D-Tauben als Schwarm (Three.js, im Code modelliert: Einzelfedern mit Federtextur).
// Aufruf: fly(element) – die Tauben steigen von diesem Element auf und fliegen durch den Bildschirm.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, LatheGeometry,
  SphereGeometry, ConeGeometry, CylinderGeometry, BufferGeometry, Float32BufferAttribute, Vector2, Vector3, Matrix4,
  CatmullRomCurve3, HemisphereLight, Shape, ShapeGeometry, DirectionalLight, AmbientLight, DoubleSide, CanvasTexture,
  SRGBColorSpace, RepeatWrapping, Color
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

let busy = false;
const rnd = (a, b) => a + Math.random() * (b - a);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- Texturen
function featherTexture() {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 256;
  const g = c.getContext("2d");
  const vane = () => {
    g.beginPath();
    g.moveTo(64, 254);
    g.bezierCurveTo(34, 226, 5, 130, 24, 40);
    g.quadraticCurveTo(64, -14, 104, 40);
    g.bezierCurveTo(123, 130, 94, 226, 64, 254);
  };
  vane();
  g.fillStyle = "#ffffff";
  g.fill();
  g.save();
  vane();
  g.clip();
  const edge = g.createLinearGradient(0, 0, 128, 0);
  edge.addColorStop(0, "rgba(206,198,190,.28)"); edge.addColorStop(.22, "rgba(255,255,255,0)");
  edge.addColorStop(.78, "rgba(255,255,255,0)"); edge.addColorStop(1, "rgba(206,198,190,.28)");
  g.fillStyle = edge; g.fillRect(0, 0, 128, 256);
  const base = g.createLinearGradient(0, 256, 0, 150);
  base.addColorStop(0, "rgba(220,212,204,.3)"); base.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = base; g.fillRect(0, 150, 128, 106);
  g.lineWidth = 1;
  for (let y = 254; y > 6; y -= 3.2) {
    g.strokeStyle = "rgba(160,148,138," + (0.012 + Math.random() * 0.016).toFixed(3) + ")";
    g.beginPath(); g.moveTo(64, y); g.quadraticCurveTo(44, y - 12, 0, y - 36);
    g.moveTo(64, y); g.quadraticCurveTo(84, y - 12, 128, y - 36); g.stroke();
  }
  g.restore();
  g.strokeStyle = "rgba(232,226,219,.9)"; g.lineWidth = 1.8;
  g.beginPath(); g.moveTo(64, 256); g.quadraticCurveTo(66, 130, 64, 10); g.stroke();
  // ausgefranste Kanten
  g.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 5; i++) {
    const y = 60 + Math.random() * 160, left = Math.random() < 0.5, d = 8 + Math.random() * 8;
    g.beginPath(); g.moveTo(left ? 0 : 128, y); g.lineTo(left ? d : 128 - d, y - 9); g.lineTo(left ? 0 : 128, y - 15); g.fill();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function downTexture() {
  // kleine, überlappende Deckfedern für Körper und Kopf
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 18; row++) {
    for (let col = -1; col < 17; col++) {
      const x = col * 16 + (row % 2 ? 8 : 0), y = row * 15;
      const gr = g.createRadialGradient(x, y + 2, 2, x, y + 4, 12);
      gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(.8, "rgba(200,192,185,.16)"); gr.addColorStop(1, "rgba(180,170,160,0)");
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, 11, 0, Math.PI); g.fill();
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(5, 4);
  return t;
}

// ---------------------------------------------------------------- Formen
function featherGeo(len, wid, camber, bend) {
  const L = 6, S = 2, pos = [], uv = [], idx = [];
  for (let i = 0; i <= L; i++) {
    const t = i / L;
    for (let j = 0; j <= S; j++) {
      const s = (j / S) * 2 - 1;
      pos.push(s * wid / 2, t * len, camber * wid * (1 - s * s) * 0.5 - bend * t * t * len);
      uv.push(j / S, t);
    }
  }
  for (let i = 0; i < L; i++) for (let j = 0; j < S; j++) {
    const a = i * (S + 1) + j, b = a + 1, c = a + S + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const geo = new BufferGeometry();
  geo.setIndex(idx);
  geo.setAttribute("position", new Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}
const m4 = new Matrix4(), X = new Vector3(), Y = new Vector3(), Z = new Vector3(0, 1, 0);
// Feder in die Flügelfläche legen: Winkel a (0 = nach hinten, +π/2 = nach außen), leicht angehoben
function place(geo, x, y, z, a, lift = 0) {
  Y.set(Math.sin(a), 0, -Math.cos(a));
  Z.set(0, 1, 0);
  X.crossVectors(Y, Z).normalize();
  m4.makeBasis(X, Y, Z);
  const g = geo.clone();
  if (lift) g.rotateX(-lift);
  g.applyMatrix4(m4);
  g.translate(x, y, z);
  return g;
}
const flat = (list) => list.map((g) => (g.index ? g.toNonIndexed() : g));

function scallop(sh, x0, x1, yEdge, depth, n) {
  const step = (x1 - x0) / n;
  for (let k = 0; k < n; k++) { const a = x0 + step * k, b = a + step; sh.quadraticCurveTo((a + b) / 2, yEdge - depth, b, yEdge); }
}
function baseGeo(sh, curve) {
  const g = new ShapeGeometry(sh, 8).rotateX(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) - curve * x * x); }
  g.computeVertexNormals();
  return g;
}

let GEO = null;
function geometries() {
  if (GEO) return GEO;
  // Arm: geschlossene Grundfläche, darauf Deckfedern, hinten die Armschwingen
  const armShape = new Shape();
  armShape.moveTo(0, 0.12);
  armShape.bezierCurveTo(0.12, 0.165, 0.3, 0.14, 0.42, 0.085);
  armShape.lineTo(0.42, -0.06);
  scallop(armShape, 0.42, 0.0, -0.07, 0.025, 7);
  armShape.closePath();
  const handShape = new Shape();
  handShape.moveTo(0, 0.085);
  handShape.bezierCurveTo(0.12, 0.09, 0.24, 0.06, 0.32, -0.01);
  handShape.lineTo(0.22, -0.06);
  handShape.lineTo(0, -0.06);
  handShape.closePath();
  const inner = [], outer = [], tail = [];
  for (let k = 0; k < 11; k++) inner.push(place(featherGeo(0.24, 0.09, 0.14, 0.05), 0.02 + k * 0.038, -0.004 - 0.0015 * k, 0.0, 0.1 + k * 0.018, 0.03));
  for (let k = 0; k < 10; k++) inner.push(place(featherGeo(0.12, 0.08, 0.16, 0.04), 0.03 + k * 0.04, 0.006, 0.055, 0.12 + k * 0.015, 0.02));
  for (let k = 0; k < 10; k++) {
    const f = k / 9, len = 0.26 + 0.15 * Math.sin(f * 1.35) / Math.sin(1.35);
    outer.push(place(featherGeo(len, 0.088, 0.12, 0.045), k * 0.024, -0.004 + 0.0018 * (9 - k) - 0.012, 0.03 - k * 0.006, 0.55 + 0.85 * Math.pow(f, 0.9), 0.02));
  }
  for (let k = 0; k < 8; k++) outer.push(place(featherGeo(0.13, 0.075, 0.16, 0.04), 0.01 + k * 0.026, 0.004, 0.045 - k * 0.006, 0.6 + 0.8 * (k / 7), 0.02));
  for (let k = 0; k < 12; k++) tail.push(place(featherGeo(0.3, 0.1, 0.12, 0.03), 0, -0.004 * Math.abs(k - 5.5), 0, ((k - 5.5) / 5.5) * 0.36, 0.05));
  for (let k = 0; k < 7; k++) tail.push(place(featherGeo(0.15, 0.09, 0.16, 0.03), 0, 0.012, 0.03, ((k - 3) / 3) * 0.28, 0.08));
  // Körper: runde Brust, flacher Rücken
  const body = new LatheGeometry([
    new Vector2(0.001, -0.4), new Vector2(0.06, -0.36), new Vector2(0.12, -0.26), new Vector2(0.165, -0.12),
    new Vector2(0.18, 0.02), new Vector2(0.17, 0.14), new Vector2(0.135, 0.23), new Vector2(0.09, 0.29), new Vector2(0.001, 0.32)
  ], 30);
  body.rotateX(Math.PI / 2);
  body.scale(0.93, 1, 1);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), z = p.getZ(i);
    p.setY(i, y < 0 ? y * (1.1 + 0.12 * smooth(-0.2, 0.2, z)) : y * 0.84);
  }
  body.computeVertexNormals();
  const head = new SphereGeometry(0.09, 24, 18);
  head.scale(0.92, 0.95, 1.12);
  head.translate(0, 0.105, 0.335);
  const neck = new SphereGeometry(0.11, 22, 16);
  neck.scale(1, 1.02, 1.1);
  neck.translate(0, 0.06, 0.25);
  const feet = mergeGeometries([-1, 1].map((s) => {
    const g = new CylinderGeometry(0.012, 0.008, 0.09, 6);
    g.rotateX(Math.PI / 2 + 0.3);
    g.translate(0.042 * s, -0.135, -0.13);
    return g;
  }));
  GEO = {
    armBase: baseGeo(armShape, 0.06),
    handBase: baseGeo(handShape, 0.1),
    inner: mergeGeometries(flat(inner)),
    outer: mergeGeometries(flat(outer)),
    tail: mergeGeometries(flat(tail)),
    body: mergeGeometries(flat([body, neck, head])),
    beak: new ConeGeometry(0.018, 0.068, 10).rotateX(Math.PI / 2).translate(0, 0.09, 0.442),
    cere: new SphereGeometry(0.018, 10, 8).scale(1.05, 0.7, 1.35).translate(0, 0.104, 0.41),
    eye: new SphereGeometry(0.016, 12, 8),
    feet,
    loose: featherGeo(0.14, 0.06, 0.1, 0.05)
  };
  return GEO;
}

function makeDove(M) {
  const g = geometries(), root = new Group(), dove = new Group();
  root.add(dove);
  dove.add(new Mesh(g.body, M.body), new Mesh(g.beak, M.beak), new Mesh(g.cere, M.cere), new Mesh(g.feet, M.feet));
  [-1, 1].forEach((s) => { const e = new Mesh(g.eye, M.eye); e.position.set(0.058 * s, 0.124, 0.372); dove.add(e); });
  const tail = new Group();
  tail.position.set(0, 0.02, -0.3);
  tail.add(new Mesh(g.tail, M.feather));
  dove.add(tail);
  const wings = [-1, 1].map((side) => {
    const mirror = new Group(); mirror.scale.x = side;
    const shoulder = new Group(); shoulder.position.set(0.1, 0.085, 0.09);
    const outer = new Group(); outer.position.set(0.4, 0, 0);
    outer.add(new Mesh(g.handBase, M.plain), new Mesh(g.outer, M.feather));
    shoulder.add(new Mesh(g.armBase, M.plain), new Mesh(g.inner, M.feather), outer);
    mirror.add(shoulder);
    dove.add(mirror);
    return { shoulder, outer };
  });
  return { root, dove, wings, tail };
}

let TEX = null;
function materials() {
  if (!TEX) TEX = { feather: featherTexture(), down: downTexture() };
  const sheen = { sheen: 0.6, sheenColor: new Color(0xffffff), sheenRoughness: 0.75 };
  return {
    feather: new MeshPhysicalMaterial({ map: TEX.feather, alphaTest: 0.5, side: DoubleSide, roughness: 0.82, ...sheen }),
    body: new MeshPhysicalMaterial({ map: TEX.down, side: DoubleSide, roughness: 0.86, bumpMap: TEX.down, bumpScale: 0.4, ...sheen }),
    plain: new MeshPhysicalMaterial({ color: 0xffffff, side: DoubleSide, roughness: 0.85, ...sheen }),
    beak: new MeshStandardMaterial({ color: 0xcfa59e, roughness: 0.55 }),
    cere: new MeshStandardMaterial({ color: 0xf4efea, roughness: 0.8 }),
    eye: new MeshStandardMaterial({ color: 0x2a0f0b, roughness: 0.12, metalness: 0.1 }),
    feet: new MeshStandardMaterial({ color: 0xd99090, roughness: 0.7 })
  };
}

// ---------------------------------------------------------------- Flug
export function fly(el, opts = {}) {
  if (busy) return;
  const cv = document.createElement("canvas");
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas: cv, alpha: true, antialias: true, powerPreference: "high-performance" });
  } catch (e) { return; }
  busy = true;
  const n = opts.count || 12;
  cv.className = "doves";
  cv.setAttribute("aria-hidden", "true");
  document.body.appendChild(cv);
  const scene = new Scene(), camera = new PerspectiveCamera(42, 1, 0.1, 60);
  camera.position.set(0, 0, 10);
  const size = () => {
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  size();
  addEventListener("resize", size);

  scene.add(new AmbientLight(0xffffff, 0.75));
  scene.add(new HemisphereLight(0xffffff, 0xe9ddd6, 1.25));
  const key = new DirectionalLight(0xfff4e6, 2.4); key.position.set(-2.5, 6, 6); scene.add(key);
  const fill = new DirectionalLight(0xf2f5ff, 0.7); fill.position.set(3, -2, 6); scene.add(fill);
  const rim = new DirectionalLight(0xffe7cf, 1.0); rim.position.set(3, 3, -6); scene.add(rim);

  const M = materials(), mats = Object.values(M);
  const r = el.getBoundingClientRect();
  const half = (z) => (camera.position.z - z) * Math.tan((camera.fov * Math.PI) / 360);
  const hw = (z) => half(z) * camera.aspect, hh = half;
  const z0 = 1.2;
  const fx = Math.max(-0.8, Math.min(0.8, ((r.left + r.width / 2) / innerWidth) * 2 - 1));
  const fy = Math.max(-0.8, Math.min(0.6, -(((r.top + r.height / 2) / innerHeight) * 2 - 1)));
  const P = (x, y, z) => new Vector3(x * hw(z), y * hh(z), z);
  // Zwei Schwarm-Hälften: steigen seitlich auf, kreuzen den Bildschirm und fliegen oben hinaus
  const routes = [-1, 1].map((s) => new CatmullRomCurve3([
    P(fx, fy - 0.08, z0), P(fx, fy, z0), P(fx + s * 0.42, fy + 0.26, z0 + 0.3), P(s * 0.72, Math.min(0.5, fy + 0.5), z0 + 0.6),
    P(s * 0.15, Math.min(0.7, fy + 0.72), z0 + 0.9), P(-s * 0.6, Math.min(0.62, fy + 0.6), z0 + 1.2), P(-s * 0.85, 1.65, z0 + 1.8)
  ]));
  const aspectBoost = Math.max(1, Math.min(1.5, camera.aspect));
  const doves = [];
  for (let i = 0; i < n; i++) {
    const d = makeDove(M), side = i % 2;
    d.root.scale.setScalar(rnd(0.4, 0.52) * aspectBoost);
    d.root.visible = false;
    scene.add(d.root);
    doves.push({
      ...d, route: routes[side], side: side ? 1 : -1,
      off: new Vector3(rnd(-0.45, 0.45), rnd(-0.4, 0.4), rnd(-1.4, 1.2)),
      burst: new Vector3(rnd(-1, 1), rnd(0, 0.6), rnd(-0.3, 0.3)).multiplyScalar(0.35),
      delay: i * 0.07 + rnd(0, 0.3), dur: rnd(5.6, 6.4), phase: rnd(0, 6.28), hz: rnd(3.6, 4.4),
      wob: rnd(0, 6.28), bank: 0, yaw: null, ph: 0
    });
  }
  const loose = [];
  for (let i = 0; i < 14; i++) {
    const m = new Mesh(geometries().loose, M.feather);
    m.position.copy(P(fx + rnd(-0.25, 0.25), fy + rnd(-0.05, 0.15), z0 + rnd(0, 2)));
    m.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
    m.scale.setScalar(rnd(0.7, 1.1) * aspectBoost);
    m.visible = false;
    scene.add(m);
    loose.push({ m, vx: rnd(-0.4, 0.4), vy: rnd(0.6, 1.3), delay: rnd(0.1, 1.0), spin: rnd(1.2, 3.2), sway: rnd(0, 6.28) });
  }

  const total = Math.max(...doves.map((d) => d.delay + d.dur)) + 0.2;
  const pos = new Vector3(), ahead = new Vector3(), vel = new Vector3();
  function at(d, k, t, out) {
    const u = 0.015 + 0.985 * (0.55 * k + 0.45 * k * k);
    d.route.getPointAt(Math.min(1, u), out);
    const grow = smooth(0, 0.35, k);
    out.x += d.off.x * grow;
    out.y += d.off.y * grow;
    out.z += d.off.z;
    out.addScaledVector(d.burst, Math.sin(Math.min(1, k / 0.25) * Math.PI));
    out.x += Math.sin(t * 1.3 + d.wob) * 0.07 * grow;
    out.y += Math.cos(t * 1.7 + d.wob) * 0.05 * grow;
    return out;
  }
  const t0 = performance.now();
  let prev = t0;
  function frame(now) {
    const t = (now - t0) / 1000, dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    const fade = Math.max(0, Math.min(1, (total - t) / 0.45));
    mats.forEach((m) => { if (fade < 1 && !m.transparent) { m.transparent = true; m.needsUpdate = true; } m.opacity = fade; });
    doves.forEach((d) => {
      const k = (t - d.delay) / d.dur;
      if (k <= 0 || k >= 1) { d.root.visible = false; return; }
      d.root.visible = true;
      at(d, k, t, pos);
      at(d, Math.min(1, k + 0.01), t + 0.05, ahead);
      vel.subVectors(ahead, pos);
      vel.z *= 0.6;
      d.root.position.copy(pos);
      const hl = Math.hypot(vel.x, vel.z);
      const yawT = hl > 1e-4 ? Math.atan2(vel.x, vel.z) : d.side * 0.9;
      if (d.yaw === null) d.yaw = yawT;
      let dy = yawT - d.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      d.yaw += dy * Math.min(1, dt * 6);
      const pitch = Math.max(-0.35, Math.min(0.6, Math.atan2(vel.y, Math.max(hl, 1e-4))));
      d.root.lookAt(pos.x + Math.sin(d.yaw) * Math.cos(pitch), pos.y + Math.sin(pitch), pos.z + Math.cos(d.yaw) * Math.cos(pitch));
      d.bank += (Math.max(-0.8, Math.min(0.8, -dy * 4)) - d.bank) * Math.min(1, dt * 5);
      d.root.rotateZ(d.bank);
      // Flügelschlag: schneller Abschlag, beim Aufschlag knickt die Hand ein; später kurze Gleitphasen
      const glide = k > 0.38 ? smooth(0.55, 0.95, Math.sin(k * 8 + d.phase)) : 0;
      const amp = 1 - 0.82 * glide;
      d.ph += dt * Math.PI * 2 * d.hz * (1 - 0.25 * k);
      const ph = d.ph + d.phase;
      const s = Math.sin(ph + 0.4 * Math.sin(ph));
      const fold = Math.max(0, -Math.sin(ph - 0.5));
      d.wings.forEach((w) => {
        w.shoulder.rotation.set(0.18 * amp * Math.cos(ph), 0.22 * amp * Math.cos(ph) - 0.05, 0.14 + 0.98 * amp * s + 0.12 * glide);
        w.outer.rotation.set(0, -0.15 - 0.85 * amp * fold, 0.08 + 0.5 * amp * Math.sin(ph - 0.75) - 0.05 * glide);
      });
      d.dove.position.y = -0.045 * amp * s;
      d.dove.rotation.x = -0.05 * amp * Math.cos(ph);
      const open = 1 - smooth(0.1, 0.5, k);
      d.tail.scale.set(1 + 0.5 * open, 1, 1);
      d.tail.rotation.x = 0.18 * open + 0.04 * amp * Math.sin(ph);
    });
    loose.forEach((f) => {
      const tt = t - f.delay;
      if (tt <= 0) return;
      f.m.visible = true;
      f.m.position.x += (f.vx + Math.sin(tt * 2.2 + f.sway) * 0.5) * dt;
      f.m.position.y += (f.vy * Math.max(0, 1 - tt * 1.5) - 0.5) * dt;
      f.m.rotation.x += f.spin * dt;
      f.m.rotation.y += f.spin * 0.7 * dt;
    });
    renderer.render(scene, camera);
    if (t < total) requestAnimationFrame(frame);
    else {
      removeEventListener("resize", size);
      renderer.dispose();
      mats.forEach((m) => m.dispose());
      cv.remove();
      busy = false;
    }
  }
  requestAnimationFrame(frame);
}

// Nur zum Testen: eine einzelne Taube groß in ein Canvas zeichnen
export function portrait(cv, yaw = 0.6, pitch = 0.25, ph = 0.4) {
  const renderer = new WebGLRenderer({ canvas: cv, alpha: true, antialias: true });
  renderer.setSize(cv.width, cv.height, false);
  const scene = new Scene(), camera = new PerspectiveCamera(30, cv.width / cv.height, 0.1, 20);
  camera.position.set(0, 0, 3.2);
  scene.add(new AmbientLight(0xffffff, 0.75), new HemisphereLight(0xffffff, 0xe9ddd6, 1.25));
  const key = new DirectionalLight(0xfff4e6, 2.4); key.position.set(-2.5, 6, 6); scene.add(key);
  const rim = new DirectionalLight(0xffe7cf, 1.0); rim.position.set(3, 3, -6); scene.add(rim);
  const d = makeDove(materials());
  d.root.rotation.set(pitch, yaw, 0);
  const s = Math.sin(ph), fold = Math.max(0, -Math.sin(ph - 0.5));
  d.wings.forEach((w) => {
    w.shoulder.rotation.set(0.18 * Math.cos(ph), 0.22 * Math.cos(ph) - 0.05, 0.14 + 0.98 * s);
    w.outer.rotation.set(0, -0.15 - 0.85 * fold, 0.08 + 0.5 * Math.sin(ph - 0.75));
  });
  scene.add(d.root);
  renderer.render(scene, camera);
}
