// Quelltext für js/tauben.min.js. Bauen mit: npm install three esbuild && npx esbuild js/tauben.src.js --bundle --minify --format=esm --target=es2019 --legal-comments=eof --outfile=js/tauben.min.js
// Weiße 3D-Tauben, die über den Bildschirm fliegen (Three.js, im Code modelliert).
// Aufruf: fly(element) – die Tauben steigen von diesem Element auf und fliegen aus dem Bild.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, MeshStandardMaterial, Shape, ShapeGeometry,
  LatheGeometry, SphereGeometry, ConeGeometry, Vector2, Vector3, CatmullRomCurve3, HemisphereLight,
  DirectionalLight, AmbientLight, DoubleSide, Color, BufferAttribute
} from "three";

let busy = false;

function bend(geo, fn) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = fn(p.getX(i), p.getY(i), p.getZ(i));
    p.setXYZ(i, v[0], v[1], v[2]);
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// Flügel: Federn in der Fläche (x = Spannweite, y wird zur Flugrichtung z)
function scallop(s, x0, x1, yEdge, depth, n) {
  const step = (x1 - x0) / n;
  for (let k = 0; k < n; k++) {
    const a = x0 + step * k, b = a + step;
    s.quadraticCurveTo((a + b) / 2, yEdge - depth, b, yEdge);
  }
}
function innerWing() {
  const s = new Shape();
  s.moveTo(0, 0.12);
  s.bezierCurveTo(0.12, 0.17, 0.3, 0.14, 0.42, 0.08);
  s.lineTo(0.42, -0.17);
  scallop(s, 0.42, 0.02, -0.19, 0.06, 6);
  s.lineTo(0, -0.06);
  s.closePath();
  return s;
}
function outerWing() {
  const s = new Shape();
  s.moveTo(0, 0.08);
  s.bezierCurveTo(0.2, 0.1, 0.42, 0.05, 0.6, -0.08);
  // Handschwingen als Finger
  const tips = [[0.58, -0.16], [0.52, -0.21], [0.44, -0.24], [0.35, -0.24], [0.25, -0.23], [0.14, -0.22], [0.03, -0.2]];
  let prev = [0.6, -0.08];
  tips.forEach(([x, y]) => {
    s.quadraticCurveTo(prev[0] + 0.012, y - 0.01, x, y);
    s.lineTo(x - 0.012, y + 0.05);
    prev = [x - 0.012, y + 0.05];
  });
  s.lineTo(0, -0.17);
  s.closePath();
  return s;
}
function feather(len, w) {
  const s = new Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(w, len * 0.2, w * 0.9, len * 0.8, 0, len);
  s.bezierCurveTo(-w * 0.9, len * 0.8, -w, len * 0.2, 0, 0);
  return s;
}
function shade(geo, grey) {
  // Federspitzen leicht grau, damit die Form auf hellem Papier lesbar bleibt
  const p = geo.attributes.position, c = new Float32Array(p.count * 3);
  let zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i < p.count; i++) { zmin = Math.min(zmin, p.getZ(i)); zmax = Math.max(zmax, p.getZ(i)); }
  for (let i = 0; i < p.count; i++) {
    const k = 1 - grey * Math.pow((zmax - p.getZ(i)) / (zmax - zmin || 1), 2);
    c[i * 3] = k; c[i * 3 + 1] = k * 0.995; c[i * 3 + 2] = k * 0.99;
  }
  geo.setAttribute("color", new BufferAttribute(c, 3));
  return geo;
}

let GEO = null;
function geometries() {
  if (GEO) return GEO;
  const body = new LatheGeometry([
    new Vector2(0.001, -0.44), new Vector2(0.05, -0.38), new Vector2(0.11, -0.27), new Vector2(0.16, -0.12),
    new Vector2(0.175, 0.02), new Vector2(0.162, 0.14), new Vector2(0.125, 0.24), new Vector2(0.085, 0.3), new Vector2(0.001, 0.33)
  ], 22);
  body.rotateX(Math.PI / 2);
  body.scale(1, 0.9, 1);
  const wi = bend(new ShapeGeometry(innerWing(), 6).rotateX(Math.PI / 2), (x, y, z) => [x, y - 0.06 * x * x + 0.03 * (1 - Math.pow((z + 0.03) / 0.16, 2)), z]);
  const wo = bend(new ShapeGeometry(outerWing(), 6).rotateX(Math.PI / 2), (x, y, z) => [x, y - 0.12 * x * x + 0.02 * (1 - Math.pow((z + 0.06) / 0.16, 2)), z]);
  shade(wi, 0.1);
  shade(wo, 0.16);
  const tail = bend(new ShapeGeometry(feather(0.3, 0.05), 5).rotateX(-Math.PI / 2), (x, y, z) => [x, y + 0.04 * z * z, z]);
  shade(tail, 0.12);
  GEO = {
    body, wi, wo, tail,
    head: new SphereGeometry(0.105, 18, 14),
    beak: new ConeGeometry(0.022, 0.085, 10).rotateX(Math.PI / 2),
    eye: new SphereGeometry(0.014, 8, 6),
    loose: new ShapeGeometry(feather(0.16, 0.035), 4)
  };
  return GEO;
}

function makeDove(mat, beakMat, eyeMat) {
  const g = geometries(), root = new Group(), dove = new Group();
  root.add(dove);
  dove.add(new Mesh(g.body, mat));
  const head = new Mesh(g.head, mat); head.position.set(0, 0.1, 0.34); dove.add(head);
  const beak = new Mesh(g.beak, beakMat); beak.position.set(0, 0.085, 0.46); dove.add(beak);
  [-1, 1].forEach((s) => { const e = new Mesh(g.eye, eyeMat); e.position.set(0.064 * s, 0.125, 0.395); dove.add(e); });
  for (let i = 0; i < 7; i++) {
    const f = new Mesh(g.tail, mat);
    f.position.set(0, 0.01, -0.3);
    f.rotation.set(-0.08, (i - 3) * 0.15, 0);
    dove.add(f);
  }
  const wings = [-1, 1].map((side) => {
    const mirror = new Group(); mirror.scale.x = side;
    const shoulder = new Group(); shoulder.position.set(0.1, 0.09, 0.1);
    const inner = new Mesh(g.wi, mat);
    const outer = new Group(); outer.position.set(0.41, 0, 0);
    outer.add(new Mesh(g.wo, mat));
    shoulder.add(inner, outer);
    mirror.add(shoulder);
    dove.add(mirror);
    return { shoulder, outer };
  });
  return { root, dove, wings };
}


export function fly(el, opts = {}) {
  if (busy) return;
  const cv = document.createElement("canvas");
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas: cv, alpha: true, antialias: true, powerPreference: "low-power" });
  } catch (e) { return; }
  busy = true;
  const n = opts.count || 5;
  cv.className = "doves";
  cv.setAttribute("aria-hidden", "true");
  document.body.appendChild(cv);
  const scene = new Scene(), camera = new PerspectiveCamera(42, 1, 0.1, 60);
  camera.position.set(0, 0, 10);
  const size = () => {
    const w = innerWidth, h = innerHeight;
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  size();
  addEventListener("resize", size);

  scene.add(new AmbientLight(0xffffff, 0.9));
  scene.add(new HemisphereLight(0xffffff, 0xeadfda, 1.3));
  const key = new DirectionalLight(0xfff6ea, 2.2); key.position.set(-2, 6, 6); scene.add(key);
  const fill = new DirectionalLight(0xffffff, 0.8); fill.position.set(3, -1, 6); scene.add(fill);
  const rim = new DirectionalLight(0xffe9d2, 0.8); rim.position.set(4, 2, -6); scene.add(rim);

  const mat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0, side: DoubleSide, vertexColors: true });
  const bodyMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0, side: DoubleSide });
  const beakMat = new MeshStandardMaterial({ color: 0xe0a393, roughness: 0.6 });
  const eyeMat = new MeshStandardMaterial({ color: 0x1b1412, roughness: 0.3 });
  const mats = [mat, bodyMat, beakMat, eyeMat];

  // Startpunkt: Mitte des Elements, umgerechnet in die 3D-Szene
  const r = el.getBoundingClientRect();
  const half = (z) => (camera.position.z - z) * Math.tan((camera.fov * Math.PI) / 360);
  const z0 = 1.2;
  const sx = ((r.left + r.width / 2) / innerWidth * 2 - 1) * half(z0) * camera.aspect;
  const sy = -((r.top + r.height / 2) / innerHeight * 2 - 1) * half(z0);
  const rnd = (a, b) => a + Math.random() * (b - a);

  const hw = (z) => half(z) * camera.aspect, hh = half;
  const doves = [];
  for (let i = 0; i < n; i++) {
    const d = makeDove(mat, beakMat, eyeMat);
    d.dove.children[0].material = bodyMat;
    d.dove.children[1].material = bodyMat;
    const side = i % 2 ? 1 : -1, toward = i % 3 !== 1;
    const spread = (i / Math.max(1, n - 1) - 0.5) * 0.9;
    const z1 = toward ? rnd(2.2, 3.0) : rnd(-0.4, 0.4), z2 = toward ? rnd(3.6, 4.6) : rnd(-2.6, -1.6), z3 = toward ? rnd(5, 6) : rnd(-5, -3.8);
    const fx = sx / hw(z0), fy = sy / hh(z0);
    const P = (x, y, z) => new Vector3(x * hw(z), y * hh(z), z);
    const p0 = P(fx + spread * 0.5, fy + rnd(-0.12, 0.04), z0 + rnd(-0.2, 0.2));
    const p1 = P(fx * 0.6 + side * rnd(0.42, 0.62), fy + rnd(0.32, 0.48), z1);
    const p2 = P(-side * rnd(0.3, 0.55) + fx * 0.2, Math.min(0.8, fy + rnd(0.85, 1.05)), z2);
    const p3 = P(side * rnd(0.4, 0.8), rnd(1.45, 1.7), z3);
    const curve = new CatmullRomCurve3([new Vector3(p0.x - side * 0.3, p0.y - 0.3, p0.z), p0, p1, p2, p3]);
    const scale = rnd(0.52, 0.66) * Math.max(1, Math.min(1.5, camera.aspect));
    d.root.scale.setScalar(scale);
    d.root.visible = false;
    scene.add(d.root);
    doves.push({ ...d, side, curve, delay: i * 0.22 + rnd(0, 0.1), dur: rnd(4.4, 5.0), phase: rnd(0, 6.28), rate: rnd(10.5, 12.5), bank: 0 });
  }

  // Ein paar Federn rieseln herab
  const feathers = [];
  for (let i = 0; i < 9; i++) {
    const m = new Mesh(geometries().loose, bodyMat);
    m.position.set(sx + rnd(-0.6, 0.6), sy + rnd(-0.2, 0.5), z0 + rnd(0, 1.5));
    m.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
    m.visible = false;
    scene.add(m);
    feathers.push({ m, vx: rnd(-0.35, 0.35), vy: rnd(0.5, 1.1), delay: rnd(0.05, 0.6), spin: rnd(1.5, 3.5), sway: rnd(0, 6) });
  }

  const total = Math.max(...doves.map((d) => d.delay + d.dur)) + 0.2;
  const t0 = performance.now();
  const tmp = new Vector3(), tan = new Vector3(), tan2 = new Vector3();
  function frame(now) {
    const t = (now - t0) / 1000;
    const fade = Math.max(0, Math.min(1, (total - t) / 0.45));
    mats.forEach((m) => { if (fade < 1 && !m.transparent) { m.transparent = true; m.needsUpdate = true; } m.opacity = fade; });
    doves.forEach((d) => {
      const k = (t - d.delay) / d.dur;
      if (k <= 0 || k >= 1) { d.root.visible = false; return; }
      d.root.visible = true;
      const u = 0.02 + 0.98 * (0.75 * k + 0.25 * k * k);
      d.curve.getPointAt(u, tmp);
      d.root.position.copy(tmp);
      d.curve.getTangentAt(u, tan);
      d.curve.getTangentAt(Math.min(1, u + 0.04), tan2);
      const hlen = Math.hypot(tan.x, tan.z);
      const yaw = hlen > 0.05 ? Math.atan2(tan.x, tan.z) : Math.atan2(d.side, 0.4);
      const pitch = Math.max(-0.45, Math.min(0.55, Math.atan2(tan.y, Math.max(hlen, 0.001))));
      d.root.lookAt(tmp.x + Math.sin(yaw) * Math.cos(pitch), tmp.y + Math.sin(pitch), tmp.z + Math.cos(yaw) * Math.cos(pitch));
      const turn = (Math.atan2(tan2.x, tan2.z) - Math.atan2(tan.x, tan.z)) * 3;
      d.bank += (Math.max(-0.7, Math.min(0.7, -turn)) - d.bank) * 0.12;
      d.root.rotateZ(d.bank);
      // Flügelschlag mit kurzen Gleitphasen
      const glide = Math.max(0, Math.sin(k * 9 + d.phase) - 0.55) / 0.45;
      const amp = 1 - 0.75 * glide;
      const ph = t * d.rate + d.phase;
      const s = Math.sin(ph);
      d.wings.forEach((w) => {
        w.shoulder.rotation.z = 0.12 + 0.95 * amp * s;
        w.shoulder.rotation.y = 0.18 * amp * Math.cos(ph);
        w.outer.rotation.z = 0.12 + 0.55 * amp * Math.sin(ph - 0.9);
        w.outer.rotation.y = -0.28 * amp * Math.max(0, -Math.cos(ph - 0.4));
      });
      d.dove.position.y = -0.05 * amp * s;
      d.dove.rotation.x = 0.06 * amp * Math.cos(ph);
    });
    feathers.forEach((f) => {
      const tt = t - f.delay;
      if (tt <= 0) return;
      f.m.visible = true;
      f.m.position.x += (f.vx + Math.sin(tt * 2.4 + f.sway) * 0.45) / 60;
      f.m.position.y += (f.vy * Math.max(0, 1 - tt * 1.6) - 0.55) / 60;
      f.m.rotation.x += f.spin / 60;
      f.m.rotation.z += f.spin * 0.6 / 60;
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
