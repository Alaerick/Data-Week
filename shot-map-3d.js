// 3D shot map: one bar per square foot of the 2025-26 half court, colored by zone.
// For accuracy and points per shot, a square with few attempts takes the rate of its 2×2 ft block.
// Bar height shows attempts, accuracy or points per shot (setMetric), to scale. Drag to turn it on a
// mouse or trackpad; it turns slowly on its own otherwise. Requires an import map
// for "three" and "three/addons/".
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const MAX_HEIGHT = 13;   // feet: the busiest square foot's bar
const MIN_RATE_N = 100;  // fewer attempts than this: too few to show a rate on its own
const BLOCK = 2;         // feet: sparse squares share the rate of their BLOCK×BLOCK area in the same zone
// Feet of bar height per unit of each metric. Rates use a fixed scale from zero,
// so bars compare across spots: 100% accuracy = 16 ft, 1 point per shot = 10 ft.
const FEET = { accuracy: 16, pps: 10 };
const GROW = 700;        // ms for bars to change height
const BASE = -5.25;      // baseline, in feet from the hoop
const DEPTH = 30;        // feet of court drawn in front of the hoop

// cells: [{ x, y, zone: { id }, n, makes }] in feet from the hoop.
// colors: { zoneId: "#rrggbb" }. onHover(cell | null, event) drives the tooltip.
export function mountShotMap3D(container, cells, colors, onHover) {
  poolSparse(cells);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true }); // throws without WebGL
  const size = () => [container.clientWidth || 600, Math.round((container.clientWidth || 600) * 0.78)];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(...size());
  renderer.setClearColor(0x0b0b0c, 1);
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.className = "sm-canvas";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, size()[0] / size()[1], 0.5, 500);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x222222, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-30, 50, 40);
  scene.add(sun);

  // Floor and court lines.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(50, DEPTH - BASE),
    new THREE.MeshBasicMaterial({ color: 0x151515 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.01, (BASE + DEPTH) / 2);
  scene.add(floor);
  const gold = new THREE.LineBasicMaterial({ color: 0xcfb991, transparent: true, opacity: 0.7 });
  const ringMat = new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.9, gapSize: 0.6 });
  const line = (pts, mat = gold) => {
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.02, z))), mat);
    if (mat === ringMat) l.computeLineDistances();
    scene.add(l);
  };
  const arc = (r, a0, a1, steps = 96) => d3range(steps + 1).map((i) => {
    const a = a0 + ((a1 - a0) * i) / steps;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  const R3 = 22.146;
  const C3 = 21.656;
  const zi = Math.sqrt(R3 * R3 - C3 * C3);
  const a3 = Math.atan2(zi, C3);
  line([[-25, BASE], [25, BASE]]);
  line([[-25, BASE], [-25, DEPTH]]);
  line([[25, BASE], [25, DEPTH]]);
  line([[-6, BASE], [-6, BASE + 19], [6, BASE + 19], [6, BASE]]);
  line([[-C3, BASE], [-C3, zi], ...arc(R3, Math.PI - a3, a3).slice(1), [C3, BASE]]);
  // The zone boundaries, 4 ft and 10 ft from the hoop; the part behind the baseline is cut off.
  for (const r of [4, 10]) {
    const cut = r > -BASE ? Math.asin(-BASE / r) : Math.PI / 2;
    line(arc(r, -cut, Math.PI + cut), ringMat);
  }
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.08, 8, 40), new THREE.MeshBasicMaterial({ color: 0xcfb991 }));
  rim.rotation.x = Math.PI / 2;
  rim.position.set(0, 10, 0);
  scene.add(rim);

  // Bars.
  const maxN = Math.max(...cells.map((c) => c.n));
  const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.88, 1, 0.88), new THREE.MeshLambertMaterial(), cells.length);
  const m = new THREE.Matrix4();
  const base = cells.map((c) => new THREE.Color(colors[c.zone.id]));
  const dimColor = new THREE.Color(0x1c1c1c);
  const thinColor = new THREE.Color(0x3a3a3a);
  let metric = "attempts";
  let lit = null; // zone ids to light, or null for all
  const heightFor = (c) => {
    if (metric === "attempts") return (c.n / maxN) * MAX_HEIGHT;
    if (!c.rate) return 0;
    const acc = c.rate.makes / c.rate.n;
    return metric === "accuracy" ? acc * FEET.accuracy : (c.zone.id === "three" ? 3 : 2) * acc * FEET.pps;
  };
  let heights = cells.map(heightFor);
  function setBars(hs) {
    cells.forEach((c, i) => {
      const h = Math.max(0.04, hs[i]);
      m.makeScale(1, h, 1).setPosition(c.x, h / 2, c.y);
      bars.setMatrixAt(i, m);
    });
    bars.instanceMatrix.needsUpdate = true;
  }
  function setColors() {
    cells.forEach((c, i) => {
      const off = lit && !lit.has(c.zone.id);
      const thin = metric !== "attempts" && !c.rate;
      bars.setColorAt(i, off ? dimColor : thin ? thinColor : base[i]);
    });
    bars.instanceColor.needsUpdate = true;
  }
  setBars(heights);
  setColors();
  scene.add(bars);

  // Camera: from the free-throw end, high enough to see the bars stand.
  const target = new THREE.Vector3(0, 2, 10);
  camera.position.set(0, 46, 52);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = 1.2;
  controls.autoRotate = !reduceMotion;
  controls.autoRotateSpeed = 0.5;
  // On touch screens a drag must keep scrolling the page.
  controls.enabled = !coarse;
  controls.update();

  function resize() {
    const [w, h] = size();
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // Pull back on narrow frames so the 50 ft court width still fits.
    camera.position.sub(target).setLength(Math.max(66, 44 / camera.aspect)).add(target);
    camera.updateProjectionMatrix();
    render();
  }
  const render = () => renderer.render(scene, camera);
  new ResizeObserver(resize).observe(container);
  resize();

  // Hover readout from the bar under the pointer.
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  renderer.domElement.addEventListener("pointermove", (event) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObject(bars)[0];
    onHover(hit ? cells[hit.instanceId] : null, event);
  });
  renderer.domElement.addEventListener("pointerleave", (event) => onHover(null, event));

  let visible = true;
  new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; }, { threshold: 0.05 }).observe(container);
  controls.addEventListener("change", render);
  (function loop() {
    if (visible && !document.hidden && (controls.autoRotate || controls.enableDamping)) controls.update();
    requestAnimationFrame(loop);
  })();

  let growing = 0;
  return {
    // Light only the bars whose zone is in the set; null lights them all.
    highlight(zoneIds) {
      lit = zoneIds;
      setColors();
      render();
    },
    // "attempts", "accuracy" or "pps": bars grow from their current height to the new one.
    setMetric(next) {
      metric = next;
      setColors();
      const from = heights;
      const to = cells.map(heightFor);
      heights = to;
      const start = performance.now();
      const run = ++growing;
      const step = (now) => {
        if (run !== growing) return;
        const t = reduceMotion ? 1 : Math.min(1, (now - start) / GROW);
        const e = 1 - (1 - t) ** 3;
        setBars(from.map((h, i) => h + (to[i] - h) * e));
        render();
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
  };
}

// Gives each cell a rate: its own attempts if it has MIN_RATE_N, otherwise the pooled
// attempts of its BLOCK×BLOCK area in the same zone if those reach MIN_RATE_N, otherwise null.
function poolSparse(cells) {
  const key = (c) => `${c.zone.id}|${Math.floor(c.x / BLOCK)}|${Math.floor(c.y / BLOCK)}`;
  const blocks = new Map();
  for (const c of cells) {
    const b = blocks.get(key(c)) ?? { n: 0, makes: 0, cells: 0 };
    b.n += c.n;
    b.makes += c.makes;
    b.cells += 1;
    blocks.set(key(c), b);
  }
  for (const c of cells) {
    const b = blocks.get(key(c));
    c.rate = c.n >= MIN_RATE_N ? { n: c.n, makes: c.makes, pooled: false }
      : b.n >= MIN_RATE_N ? { n: b.n, makes: b.makes, pooled: true }
      : null;
  }
}

function d3range(n) {
  return Array.from({ length: n }, (_, i) => i);
}
