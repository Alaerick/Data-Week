// Hero animation: every made shot of the 2025-26 season flies from where it was
// taken into the basket, in game-date order. Landed shots stay on the floor, so
// the court fills in with the season's shot map. Only 2025-26 has a location for
// almost every shot, so the shots are that season's; meanwhile two tags pinned to
// the floor step through every season from 2013-14 to 2025-26 with Division I's
// points per shot and accuracy on 2-pointers and on threes (from team box
// scores), and the floor inside and beyond the arc glows by how much each pays.
// It never captures the pointer.
// Adapted from arrows_package/docs/arrows/arrows.js. Requires an import map for "three".
import * as THREE from "three";

const SEASON_SECONDS = 46; // playback time for the whole season
const FLIGHT = 1.25;       // seconds a shot stays in the air
const HOLD = 9;            // seconds the finished shot map stays up
const FADE = 1.6;          // seconds to fade out before the loop restarts

// leagueUrl: Division I accuracy by season (data/league.json).
export async function mountHeroShots(container, dataUrl, leagueUrl) {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const small = container.clientWidth < 640;
  // Phones draw every second shot with a shorter trail to stay smooth.
  const stride = small ? 2 : 1;
  const copies = small ? 3 : 4; // 1 floor dot + trail copies per shot

  const [data, league] = await Promise.all([dataUrl, leagueUrl].map(async (u) => (await fetch(u)).json()));
  const days = data.meta.days + 1;
  const raw = Uint8Array.from(atob(data.b64), (c) => c.charCodeAt(0));
  const n = Math.floor(data.meta.n / stride);

  const css = getComputedStyle(document.documentElement);
  const token = (name) => new THREE.Color(css.getPropertyValue(name).trim());
  const courtColor = token("--court");

  const renderer = new THREE.WebGLRenderer({ antialias: true }); // throws without WebGL
  const size = () => [container.clientWidth || 800, container.clientHeight || 560];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 2));
  renderer.setSize(...size());
  renderer.setClearColor(courtColor, 1);
  renderer.domElement.setAttribute("aria-hidden", "true");
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(courtColor, 80, 220);
  const camera = new THREE.PerspectiveCamera(36, size()[0] / size()[1], 0.5, 600);

  /* Court. x = raw_x - 25, z = raw_y - 1 (basket at origin), y = height in feet. */
  const BASE = -5.25;
  const HALF = BASE + 47;
  const R3 = 22.146; // 3-point arc radius
  const C3 = 21.656; // corner 3 distance from the basket line
  const zi = Math.sqrt(R3 * R3 - C3 * C3);
  // Glow inside the arc (x) and beyond it (y), set from the season's points per shot.
  const floorUniforms = {
    uBase: { value: token("--court").multiplyScalar(0.62) }, // darker than the painted court
    uGlow: { value: token("--court-line") },
    uValue: { value: new THREE.Vector2(0, 0) },
    uFade: { value: 1 },
  };
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 47),
    new THREE.ShaderMaterial({
      uniforms: floorUniforms,
      vertexShader: `
        varying vec2 vCourt;
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vCourt = w.xz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `
        uniform vec3 uBase, uGlow; uniform vec2 uValue; uniform float uFade;
        varying vec2 vCourt;
        void main(){
          float d = length(vCourt);
          bool three = vCourt.y < ${zi.toFixed(3)} ? abs(vCourt.x) >= ${C3.toFixed(3)} : d > ${R3.toFixed(3)};
          float v = three ? uValue.y : uValue.x;
          gl_FragColor = vec4(mix(uBase, uGlow, v * uFade), 1.0);
        }`,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.02, (BASE + HALF) / 2);
  scene.add(floor);
  const lineMat = new THREE.LineBasicMaterial({ color: token("--court-line"), transparent: true, opacity: 0.6 });
  const addLine = (pts) => scene.add(new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.01, z))), lineMat));
  const arc = (cx, cz, r, a0, a1, steps = 64) => {
    const p = [];
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      p.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
    return p;
  };
  addLine([[-25, HALF], [-25, BASE], [25, BASE], [25, HALF], [-25, HALF]]);
  addLine([[-6, BASE], [-6, BASE + 19], [6, BASE + 19], [6, BASE]]);
  addLine(arc(0, BASE + 19, 6, 0, Math.PI));
  const a3 = Math.atan2(zi, C3);
  addLine([[-C3, BASE], [-C3, zi], ...arc(0, 0, R3, Math.PI - a3, a3, 96).slice(1), [C3, BASE]]);
  addLine(arc(0, HALF, 6, Math.PI, 2 * Math.PI));
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.75, 0.07, 8, 40),
    new THREE.MeshBasicMaterial({ color: token("--court-line") }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.set(0, 10, 0);
  scene.add(rim);
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 3.5),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, side: THREE.DoubleSide }),
  );
  board.position.set(0, 11.4, -1.25);
  scene.add(board);
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(board.geometry), lineMat);
  edge.position.copy(board.position);
  scene.add(edge);

  /* Shots: 4 bytes each = x (ft), y + 2 (ft), day index, is_three. */
  const shot = new Float32Array(n * copies * 4);
  const copy = new Float32Array(n * copies);
  const jit = new Float32Array(n * copies);
  for (let i = 0; i < n; i++) {
    const o = i * stride * 4;
    const j = Math.random();
    const launch = ((raw[o + 2] + j) / days) * SEASON_SECONDS;
    for (let c = 0; c < copies; c++) {
      const k = i * copies + c;
      shot[k * 4] = raw[o] - 25;
      shot[k * 4 + 1] = raw[o + 1] - 3;
      shot[k * 4 + 2] = launch;
      shot[k * 4 + 3] = raw[o + 3];
      copy[k] = c;
      jit[k] = j;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * copies * 3), 3));
  geo.setAttribute("aShot", new THREE.BufferAttribute(shot, 4));
  geo.setAttribute("aCopy", new THREE.BufferAttribute(copy, 1));
  geo.setAttribute("aJit", new THREE.BufferAttribute(jit, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 18), 200);
  const uniforms = {
    uTime: { value: 0 },
    uFlight: { value: FLIGHT },
    uFade: { value: 1 },
    uScale: { value: 1 },
    // Same code as the rest of the page: gold = 3-point, gray = 2-point.
    uTwo: { value: new THREE.Color(0xc4bfc0) },
    uThree: { value: new THREE.Color(0xcfb991) },
    uFloor: { value: stride > 1 ? 1.6 : 1 }, // brighter floor dots when subsampled
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec4 aShot; attribute float aCopy; attribute float aJit;
      uniform float uTime, uFlight, uFade, uScale, uFloor;
      uniform vec3 uTwo, uThree;
      varying vec3 vColor; varying float vAlpha;
      void main(){
        vColor = aShot.w > 0.5 ? uThree : uTwo;
        vec3 p = vec3(0.0); float size = 0.0; vAlpha = 0.0;
        vec3 start = vec3(aShot.x, 6.6, aShot.y);
        if (aCopy < 0.5) {
          float age = uTime - aShot.z - uFlight;
          if (age > 0.0) {
            p = vec3(aShot.x + (aJit - 0.5), 0.06, aShot.y + (fract(aJit * 91.7) - 0.5));
            size = 0.46;
            vAlpha = (0.42 + 0.5 * exp(-age * 2.5)) * uFloor;
          }
        } else {
          float t = (uTime - aShot.z) / uFlight - (aCopy - 1.0) * 0.05;
          if (t >= 0.0 && t <= 1.0) {
            float apex = 2.5 + length(start.xz) * 0.22;
            p = mix(start, vec3(0.0, 10.15, 0.0), t);
            p.y += apex * 4.0 * t * (1.0 - t);
            size = 0.55 - (aCopy - 1.0) * 0.13;
            vAlpha = 1.0 - (aCopy - 1.0) * 0.3;
          }
        }
        vAlpha *= uFade;
        if (vAlpha <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = max(1.5, size * uScale / -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vColor; varying float vAlpha;
      void main(){
        float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(vColor * a * vAlpha, a * vAlpha);
      }`,
  });
  scene.add(new THREE.Points(geo, material));

  /* Season tags: HTML pinned to a spot inside the arc and one beyond it,
     re-projected every frame as the camera drifts. */
  const ZONES = [
    // side: which way the tag opens from its spot.
    { id: "two", name: "2-pointers", at: [8, 9], side: "right", pps: "pps2", acc: "p2" },
    { id: "three", name: "threes", at: [-12, 25], side: "center", pps: "pps3", acc: "p3" },
  ];
  for (const z of ZONES) z.anchor = new THREE.Vector3(z.at[0], 0, z.at[1]);
  // Floor glow from points per shot: this range spans every season of both shot types.
  const PPS_LO = 0.86;
  const PPS_HI = 1.0;
  const glowFor = (pps) => 0.03 + 0.34 * Math.min(1, Math.max(0, (pps - PPS_LO) / (PPS_HI - PPS_LO)));

  const overlay = document.createElement("div");
  overlay.className = "court-overlay";
  overlay.innerHTML = ZONES.map((z) => `
    <div class="zone-tag side-${z.side}${z.id === "three" ? " is-three" : ""}" data-zone="${z.id}">
      <span class="zt-value"><b>–</b> per shot</span>
      <span class="zt-label">${z.name}</span>
      <span class="zt-acc"></span>
    </div>`).join("") +
    `<p class="court-date"><span class="court-season"></span><span class="court-source">Animation uses shot locations from 2025–26 season</span></p>` +
    `<p class="court-key">Brighter floor: more points per shot</p>`;
  container.appendChild(overlay);
  const tags = ZONES.map((z) => overlay.querySelector(`[data-zone="${z.id}"]`));
  const seasonEl = overlay.querySelector(".court-season");
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const seasonName = (year) => `${year - 1}–${String(year).slice(2)} season`;
  const glowTarget = new THREE.Vector2();
  function showSeason(i) {
    const row = league[i];
    ZONES.forEach((z, k) => {
      tags[k].querySelector(".zt-value b").textContent = row[z.pps].toFixed(2);
      tags[k].querySelector(".zt-acc").textContent = `${pct(row[z.acc])} go in`;
    });
    seasonEl.textContent = seasonName(row.season);
    glowTarget.set(glowFor(row.pps2), glowFor(row.pps3));
  }
  const projected = new THREE.Vector3();
  function placeTags() {
    const [w, h] = size();
    ZONES.forEach((z, i) => {
      projected.copy(z.anchor).project(camera);
      tags[i].style.transform = `translate(${((projected.x + 1) / 2) * w}px, ${((1 - projected.y) / 2) * h}px)`;
    });
  }

  /* Camera: looks down the court at the basket and drifts slowly side to side.
     The target sits a little above the floor so the shot arcs have room to rise. */
  const target = new THREE.Vector3(0, 3, 13);
  const elevation = 0.88;
  // On wide screens the canvas runs under the title column too, so the court is
  // framed in the right part of the canvas: FOCUS_WIDTH of the width, centred at
  // FOCUS_CENTER. Narrow screens stack the title above and use the whole canvas.
  const wide = window.matchMedia("(min-width: 900px)");
  const FOCUS_CENTER = 0.68;
  const FOCUS_WIDTH = 0.6;
  function placeCamera(seconds) {
    const [w, h] = size();
    const focus = wide.matches ? FOCUS_WIDTH : 1;
    const aspect = (w * focus) / h;
    const hfov = 2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * aspect);
    // Far enough back that the 50 ft court width always fits its share of the canvas.
    const dist = Math.max(60, 30 / Math.tan(hfov / 2));
    const az = reduceMotion ? 0.2 : Math.sin(seconds * 0.07) * 0.35;
    camera.position.set(
      target.x + dist * Math.sin(az) * Math.cos(elevation),
      target.y + dist * Math.sin(elevation),
      target.z + dist * Math.cos(az) * Math.cos(elevation),
    );
    camera.lookAt(target);
    scene.fog.near = dist * 1.1;
    scene.fog.far = dist * 3.2;
  }
  function resize() {
    const [w, h] = size();
    camera.aspect = w / h;
    // Shift the picture so the court's centre lands at FOCUS_CENTER of the width.
    if (wide.matches) camera.setViewOffset(w, h, (0.5 - FOCUS_CENTER) * w, 0, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    uniforms.uScale.value = (h * renderer.getPixelRatio()) / 2;
  }
  resize();
  new ResizeObserver(resize).observe(container);
  wide.addEventListener("change", resize);

  const end = SEASON_SECONDS + FLIGHT + 1;
  if (reduceMotion) {
    // No motion: show the finished shot map as a still image.
    uniforms.uTime.value = end + 10;
    showSeason(league.length - 1);
    floorUniforms.uValue.value.copy(glowTarget);
    const still = () => { placeCamera(0); renderer.render(scene, camera); placeTags(); };
    still();
    new ResizeObserver(still).observe(container);
    return;
  }

  let visible = true;
  new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; }, { threshold: 0.02 }).observe(container);
  let clock = 0; // seconds within the current loop
  let shownSeason = -1;
  let wall = 0;  // seconds of total running time, for the camera drift
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (visible && !document.hidden) {
      clock += dt;
      wall += dt;
      if (clock > end + HOLD + FADE) clock = 0;
      uniforms.uTime.value = clock;
      const fade = clock > end + HOLD ? 1 - (clock - end - HOLD) / FADE : 1;
      uniforms.uFade.value = fade;
      floorUniforms.uFade.value = fade;
      overlay.style.opacity = String(fade);
      // Seasons advance evenly across the shot playback, 2013-14 first.
      const season = Math.min(league.length - 1, Math.floor((clock / SEASON_SECONDS) * league.length));
      if (season !== shownSeason) {
        shownSeason = season;
        showSeason(season);
      }
      // Ease the floor glow toward the season's values rather than jumping.
      floorUniforms.uValue.value.lerp(glowTarget, Math.min(1, dt * 3));
      placeCamera(wall);
      renderer.render(scene, camera);
      placeTags();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
