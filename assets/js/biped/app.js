// Interactive biped: MuJoCo (WASM) physics + the trained policy, drawn with three.js,
// next to a live view of the policy's hidden state projected onto 3 principal components.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { createSim } from "./core.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1); // MuJoCo is z-up; keep its frame everywhere

const root = document.getElementById("sim-lab");
const BASE = root.dataset.base;
const $ = (sel) => root.querySelector(sel);
const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();

// ---------------------------------------------------------------- loading
async function loadMeshes() {
  const [man, buf] = await Promise.all([
    fetch(BASE + "meshes.json").then((r) => r.json()),
    fetch(BASE + "meshes.bin").then((r) => r.arrayBuffer()),
  ]);
  const out = {};
  for (const [name, e] of Object.entries(man)) {
    const v = new Int16Array(buf, e.vOff, e.nV * 3);
    const f = new Uint16Array(buf, e.fOff, e.nF * 3);
    out[name] = (mirror) => {
      const pos = new Float32Array(e.nV * 3);
      for (let i = 0; i < pos.length; i++) pos[i] = v[i] * 2e-5; // 0.02 mm units -> m
      const idx = new Uint16Array(f);
      if (mirror) {
        for (let i = 1; i < pos.length; i += 3) pos[i] = -pos[i];
        for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      // smooth across gentle curves, sharp at real edges (plain vertex normals smear dark across corners)
      return toCreasedNormals(g, Math.PI / 6);
    };
  }
  return out;
}

// ---------------------------------------------------------------- robot view
function makeRobotView(canvas, sim, meshes, visuals) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.02, 50);
  camera.position.set(0.95, -1.08, 0.5);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0.27);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 0.6; controls.maxDistance = 4;
  controls.maxPolarAngle = Math.PI * 0.49;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a857c, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -0.6, right: 0.6, top: 0.6, bottom: -0.6, near: 0.1, far: 5 });
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);

  // ground: checker tiles in the page's own tones
  const tile = document.createElement("canvas");
  tile.width = tile.height = 128;
  const tc = tile.getContext("2d");
  const light = css("--sim-floor-a"), dark = css("--sim-floor-b");
  tc.fillStyle = light; tc.fillRect(0, 0, 128, 128);
  tc.fillStyle = dark; tc.fillRect(0, 0, 64, 64); tc.fillRect(64, 64, 64, 64);
  const tex = new THREE.CanvasTexture(tile);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(40, 40);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
  ground.receiveShadow = true;
  scene.add(ground);

  const partMat = new THREE.MeshStandardMaterial({ color: 0x2a2b2f, roughness: 0.55, metalness: 0.0 }); // black printed parts
  const motorMat = new THREE.MeshStandardMaterial({ color: 0xa3a5aa, roughness: 0.4, metalness: 0.45 }); // gray motors

  const bodies = sim.bodyNames.map(() => new THREE.Group());
  bodies.forEach((g) => scene.add(g));
  const idOf = (n) => sim.bodyNames.indexOf(n);
  for (const v of visuals) {
    const grp = bodies[idOf(v.body)];
    let mesh;
    if (v.motor) {
      // GO-M8010 from the design code, placed and spun to sit in its bracket (rot is a row-major 3x3)
      const r = v.rot;
      mesh = new THREE.Mesh(meshes.motor(false), motorMat);
      mesh.position.fromArray(v.pos);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().set(
        r[0][0], r[0][1], r[0][2], 0, r[1][0], r[1][1], r[1][2], 0, r[2][0], r[2][1], r[2][2], 0, 0, 0, 0, 1));
    } else if (v.file) {
      mesh = new THREE.Mesh(meshes[v.file](v.mirror), partMat);
      mesh.position.fromArray(v.pos);
    } else if (v.prim.type === "cylinder") {
      const p = v.prim.fromto.split(" ").map(Number);
      const a = new THREE.Vector3(p[0], p[1], p[2]), b = new THREE.Vector3(p[3], p[4], p[5]);
      const dir = b.clone().sub(a);
      const r = Number(v.prim.size);
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, dir.length(), 48), motorMat);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    } else continue; // battery sits inside the body shell
    mesh.castShadow = true;
    grp.add(mesh);
  }

  // Push gag: a log on two ropes swings in and knocks the robot. Purely visual; the push itself
  // is the same velocity kick as before, applied at the moment of contact.
  const LOG_R = 0.042, LOG_LEN = 0.55, ROPE = 1.1, HIT_Z = 0.34, REACH = 0.11;
  const SWING = { back: -1.1, rebound: -0.45, tHit: 0.55, tEnd: 1.9 };
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a4e2d, roughness: 0.9, transparent: true });
  const endMat = new THREE.MeshStandardMaterial({ color: 0xc8955f, roughness: 0.8, transparent: true });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xb79c6e, roughness: 1, transparent: true });
  const logRig = new THREE.Group(), logBody = new THREE.Mesh(
    new THREE.CylinderGeometry(LOG_R, LOG_R * 1.08, LOG_LEN, 20, 1, false), [woodMat, endMat, endMat]);
  logBody.castShadow = true;
  const ropes = [0, 1].map(() => new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 6), ropeMat));
  logRig.add(logBody, ...ropes); logRig.visible = false; scene.add(logRig);
  const swing = { active: false, t0: 0, dir: new THREE.Vector3(), side: new THREE.Vector3(), pivot: new THREE.Vector3(), hit: false, onHit: null };
  const up = new THREE.Vector3(0, 0, 1), tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  function swingAngle(t) {
    // ease down from the back swing to contact, then bounce back off the robot and settle
    if (t < SWING.tHit) { const u = t / SWING.tHit; return SWING.back * Math.cos(u * Math.PI / 2); }
    const u = (t - SWING.tHit) / (SWING.tEnd - SWING.tHit);
    return SWING.rebound * Math.sin(u * Math.PI) * Math.exp(-1.2 * u);
  }
  function placeLog(phi) {
    // log hangs ROPE below the pivot, swinging in the plane of the push direction
    const c = tmpA.copy(swing.pivot).addScaledVector(swing.dir, Math.sin(phi) * ROPE).addScaledVector(up, -Math.cos(phi) * ROPE);
    logBody.position.copy(c);
    logBody.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), swing.side);
    ropes.forEach((r, i) => {
      const k = (i ? 0.42 : -0.42) * LOG_LEN;
      const a = tmpB.copy(c).addScaledVector(swing.side, k);
      const b = swing.pivot.clone().addScaledVector(swing.side, k);
      r.position.copy(a).add(b).multiplyScalar(0.5);
      r.scale.set(1, a.distanceTo(b), 1);
      r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    });
  }

  // pose interpolation between 50 Hz physics ticks
  const nb = sim.nbody;
  const prev = new Float64Array(nb * 7), cur = new Float64Array(nb * 7);
  function capture(into) {
    const xp = sim.data.xpos, xq = sim.data.xquat;
    for (let b = 0; b < nb; b++) {
      into[b * 7] = xp[b * 3]; into[b * 7 + 1] = xp[b * 3 + 1]; into[b * 7 + 2] = xp[b * 3 + 2];
      into[b * 7 + 3] = xq[b * 4]; into[b * 7 + 4] = xq[b * 4 + 1]; into[b * 7 + 5] = xq[b * 4 + 2]; into[b * 7 + 6] = xq[b * 4 + 3];
    }
  }
  capture(prev); capture(cur);
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  const lastTarget = new THREE.Vector3(0, 0, 0.27);

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }

  function updateLog() {
    if (!swing.active) return;
    const t = (performance.now() - swing.t0) / 1000;
    if (!swing.hit) {   // track the robot until contact so the log meets it
      const tp = bodies[sim.torso].position;
      swing.pivot.set(tp.x, tp.y, HIT_Z + ROPE).addScaledVector(swing.dir, -(REACH + LOG_LEN / 2));
    }
    if (!swing.hit && t >= SWING.tHit) { swing.hit = true; swing.onHit(); }
    const fade = Math.min(1, Math.max(0, (SWING.tEnd - t) / 0.45));
    woodMat.opacity = endMat.opacity = ropeMat.opacity = fade;
    placeLog(swingAngle(Math.min(t, SWING.tEnd)));
    if (t >= SWING.tEnd) { swing.active = false; logRig.visible = false; }
  }

  return {
    // swing a log in along horizontal direction (dx, dy); onHit runs once at contact
    swingLog(dx, dy, onHit) {
      swing.dir.set(dx, dy, 0).normalize();
      swing.side.copy(swing.dir);   // battering-ram style: the log points along its swing
      swing.t0 = performance.now(); swing.hit = false; swing.onHit = onHit; swing.active = true;
      logRig.visible = true; updateLog();
    },
    get swinging() { return swing.active; },
    viewDir() { const v = new THREE.Vector3(); camera.getWorldDirection(v); v.z = 0; return v.normalize(); },
    afterTick() { prev.set(cur); capture(cur); },
    snap() { capture(prev); capture(cur); },
    render(alpha) {
      resize();
      for (let b = 1; b < nb; b++) {
        const o = b * 7, g = bodies[b];
        g.position.set(
          prev[o] + (cur[o] - prev[o]) * alpha,
          prev[o + 1] + (cur[o + 1] - prev[o + 1]) * alpha,
          prev[o + 2] + (cur[o + 2] - prev[o + 2]) * alpha);
        qa.set(prev[o + 4], prev[o + 5], prev[o + 6], prev[o + 3]);
        qb.set(cur[o + 4], cur[o + 5], cur[o + 6], cur[o + 3]);
        g.quaternion.slerpQuaternions(qa, qb, alpha);
      }
      updateLog();
      // follow the torso: move camera and target together, keep the user's orbit
      const t = bodies[sim.torso].position;
      const want = new THREE.Vector3(t.x, t.y, 0.27);
      const d = want.clone().sub(lastTarget).multiplyScalar(0.12);
      lastTarget.add(d);
      controls.target.add(d);
      camera.position.add(d);
      sun.position.set(lastTarget.x + 0.8, lastTarget.y - 0.5, 1.6);
      sun.target.position.copy(lastTarget);
      controls.update();
      renderer.render(scene, camera);
    },
  };
}

// ---------------------------------------------------------------- latent view
function makeLatentView(canvas, latent) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.6;

  // centre and scale the reference cloud
  const all = Object.values(latent.orbits).flat();
  const c = [0, 1, 2].map((i) => all.reduce((s, p) => s + p[i], 0) / all.length);
  let R = 0;
  for (const p of all) R = Math.max(R, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
  const S = 1 / R;
  const toV = (p, out = new THREE.Vector3()) => out.set((p[0] - c[0]) * S, (p[1] - c[1]) * S, (p[2] - c[2]) * S);
  camera.position.set(1.55, -1.85, 1.0);
  controls.target.set(0, 0, 0);

  // faint axes through the centre
  const axisMat = new THREE.LineBasicMaterial({ color: new THREE.Color(css("--line-strong")) });
  for (let i = 0; i < 3; i++) {
    const a = [0, 0, 0], b = [0, 0, 0]; a[i] = -1.05; b[i] = 1.05;
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]), axisMat));
  }

  const groups = { ref: new THREE.Group(), real: new THREE.Group() };
  scene.add(groups.ref, groups.real);
  const refStyle = {
    slow: css("--lat-walk-1"), walk: css("--lat-walk-2"), fast: css("--lat-walk-3"),
    left: css("--lat-turn"), right: css("--lat-turn"),
  };
  const refPts = []; // for "nearest gait" readout
  for (const [name, pts] of Object.entries(latent.orbits)) {
    pts.forEach((p) => refPts.push([toV(p), name]));
    if (name === "stand") {
      const ctr = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, s[2] + p[2] / pts.length], [0, 0, 0]);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 20, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(css("--ink-soft")) }));
      toV(ctr, dot.position);
      groups.ref.add(dot);
      continue;
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts.slice(-60).map((p) => toV(p))); // ~2 gait cycles
    groups.ref.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(refStyle[name]), transparent: true, opacity: 0.55 })));
  }
  for (const run of latent.real) {
    const geo = new THREE.BufferGeometry().setFromPoints(run.map((p) => toV(p)));
    const line = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: new THREE.Color(css("--ink-soft")), dashSize: 0.025, gapSize: 0.02, transparent: true, opacity: 0.8 }));
    line.computeLineDistances();
    groups.real.add(line);
  }
  groups.real.visible = false;

  // live trail: fades from the page background to the accent
  const N = 90;
  const trailPos = new Float32Array(N * 3), trailCol = new Float32Array(N * 3);
  const trailGeo = new LineGeometry();
  trailGeo.setPositions(trailPos);
  trailGeo.setColors(trailCol);
  const trailMat = new LineMaterial({ vertexColors: true, linewidth: 3.5, worldUnits: false });
  const trail = new Line2(trailGeo, trailMat);
  trail.frustumCulled = false;
  scene.add(trail);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.045, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(css("--lat-live")) }));
  scene.add(head);
  const bg = new THREE.Color(css("--surface")), live = new THREE.Color(css("--lat-live"));
  let count = 0;
  const v = new THREE.Vector3(), p3 = [0, 0, 0];

  function project(h) {
    for (let k = 0; k < 3; k++) {
      let s = 0;
      const row = latent.V[k];
      for (let j = 0; j < row.length; j++) s += (h[j] - latent.mu[j]) * row[j];
      p3[k] = s;
    }
    return p3;
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      trailMat.resolution.set(w, h);
      // fit the reference cloud in whichever field of view is narrower
      const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
      const half = Math.min(vHalf, Math.atan(Math.tan(vHalf) * camera.aspect));
      camera.position.setLength(1.0 / Math.sin(half)); // whole unit sphere in view
    }
  }
  return {
    groups, camera,
    push(hidden) {
      toV(project(hidden), v);
      trailPos.copyWithin(0, 3);
      trailPos.set([v.x, v.y, v.z], (N - 1) * 3);
      count = Math.min(N, count + 1);
      for (let i = 0; i < N; i++) {
        const age = N - 1 - i;
        const f = age < count ? Math.pow(1 - age / N, 1.6) : 0;
        const col = bg.clone().lerp(live, f);
        trailCol.set([col.r, col.g, col.b], i * 3);
      }
      // keep unused points stacked on the head so they don't draw from the origin
      for (let i = 0; i < N - count; i++) trailPos.set([v.x, v.y, v.z], i * 3);
      trailGeo.setPositions(trailPos);
      trailGeo.setColors(trailCol);
      head.position.copy(v);
      let best = Infinity, name = "";
      for (const [q, n] of refPts) { const d = q.distanceToSquared(v); if (d < best) { best = d; name = n; } }
      return name;
    },
    clear() { count = 0; },
    render() { resize(); controls.update(); renderer.render(scene, camera); },
  };
}

// ---------------------------------------------------------------- input
function makeInput(pad) {
  const keys = new Set();
  const padCmd = { x: 0, y: 0, active: false };
  const knob = pad.querySelector(".pad-knob");
  addEventListener("keydown", (e) => {
    if (!root.classList.contains("is-running")) return;
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
      const r = root.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return; // only while the lab is on screen
      keys.add(k);
      e.preventDefault();
    }
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  addEventListener("blur", () => keys.clear());

  function setPad(e) {
    const r = pad.getBoundingClientRect();
    let x = (e.clientX - r.left) / r.width * 2 - 1;
    let y = -((e.clientY - r.top) / r.height * 2 - 1);
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    padCmd.x = x; padCmd.y = y;
  }
  pad.addEventListener("pointerdown", (e) => {
    try { pad.setPointerCapture(e.pointerId); } catch (_) { /* synthetic events have no capturable pointer */ }
    padCmd.active = true; setPad(e);
  });
  pad.addEventListener("pointermove", (e) => { if (padCmd.active) setPad(e); });
  const end = () => { padCmd.active = false; padCmd.x = padCmd.y = 0; };
  pad.addEventListener("pointerup", end);
  pad.addEventListener("pointercancel", end);

  // smoothed command, so key taps don't jerk the policy around
  const cmd = { vx: 0, wz: 0 };
  return {
    cmd,
    update(dt) {
      let fx = 0, tz = 0;
      if (keys.has("w") || keys.has("arrowup")) fx += 1;
      if (keys.has("s") || keys.has("arrowdown")) fx -= 1;
      if (keys.has("a") || keys.has("arrowleft")) tz += 1;
      if (keys.has("d") || keys.has("arrowright")) tz -= 1;
      if (padCmd.active) { fx = padCmd.y; tz = -padCmd.x; }
      const wantVx = fx >= 0 ? fx * 0.45 : fx * 0.2;
      const wantWz = tz * 0.7;
      const a = 1 - Math.exp(-dt * 4);
      cmd.vx += (wantVx - cmd.vx) * a;
      cmd.wz += (wantWz - cmd.wz) * a;
      knob.style.transform = `translate(${(-cmd.wz / 0.7) * 34}px, ${(-cmd.vx / (cmd.vx >= 0 ? 0.45 : 0.2)) * 34}px)`;
    },
  };
}

// ---------------------------------------------------------------- main
export async function start() {
  root.classList.add("is-loading");
  $(".sim-start").disabled = true;
  $(".sim-status").textContent = "Starting the physics engine…";
  let sim, meshes, visuals, latent;
  try {
    [sim, meshes, visuals, latent] = await Promise.all([
      createSim(BASE),
      loadMeshes(),
      fetch(BASE + "visuals.json").then((r) => r.json()),
      fetch(BASE + "latent.json").then((r) => r.json()),
    ]);
  } catch (err) {
    root.classList.remove("is-loading");
    throw err;
  }
  root.classList.remove("is-loading");

  const robot = makeRobotView($(".sim-robot canvas"), sim, meshes, visuals);
  const lat = makeLatentView($(".sim-latent canvas"), latent);
  const input = makeInput($(".pad"));
  const out = {
    vx: $("[data-out=vx]"), wz: $("[data-out=wz]"), speed: $("[data-out=speed]"), gait: $("[data-out=gait]"),
  };
  const gaitLabel = { stand: "standing", slow: "walking 0.15 m/s", walk: "walking 0.3 m/s", fast: "walking 0.45 m/s", left: "turning left", right: "turning right" };

  let heading = 0, fallenAt = null, acc = 0, last = performance.now(), visible = true, raf = 0;
  const DT = sim.meta.ctrl_dt;

  function reset() {
    sim.reset();
    heading = 0; fallenAt = null;
    robot.snap();
    lat.clear();
    $(".sim-toast").hidden = true;
  }
  $("[data-act=reset]").onclick = reset;
  const pushBtn = $("[data-act=push]");
  // Nudge people toward Bonk! a few seconds in, until they've used it once.
  let bonkHintT = 0;
  pushBtn.onclick = () => {
    clearTimeout(bonkHintT);
    root.classList.remove("show-bonk-hint");
    if (robot.swinging) return;
    const v = robot.viewDir();
    const th = Math.atan2(v.y, v.x) + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2 + (Math.random() - 0.5) * 0.6;
    const mag = 0.35 + Math.random() * 0.2;
    pushBtn.disabled = true;
    robot.swingLog(Math.cos(th), Math.sin(th), () => sim.push(Math.cos(th) * mag, Math.sin(th) * mag));
    setTimeout(() => { pushBtn.disabled = false; }, 1900);
  };
  const realToggle = $("[data-act=real]");
  realToggle.onchange = () => { lat.groups.real.visible = realToggle.checked; };

  function tick() {
    const c = input.cmd;
    let wz = c.wz;
    // heading hold for straight walking (same idea as the real-robot runs)
    if (Math.abs(wz) < 0.05) {
      const e = Math.atan2(Math.sin(sim.yaw() - heading), Math.cos(sim.yaw() - heading));
      wz = Math.max(-0.4, Math.min(0.4, -2 * e));
    } else heading = sim.yaw();
    sim.step([c.vx, 0, wz]);
    robot.afterTick();
    const g = lat.push(sim.policy.hidden);
    if (sim.ticks % 5 === 0) {
      out.vx.textContent = c.vx.toFixed(2);
      out.wz.textContent = c.wz.toFixed(2);
      const qv = sim.data.qvel;
      out.speed.textContent = Math.hypot(qv[0], qv[1]).toFixed(2);
      out.gait.textContent = gaitLabel[g] || g;
    }
    if (sim.fallen() && fallenAt === null) { fallenAt = performance.now(); $(".sim-toast").hidden = false; }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!visible) return;
    input.update(dt);
    acc += dt;
    let n = 0;
    while (acc >= DT && n < 4) { tick(); acc -= DT; n++; }
    if (n === 4) acc = 0;
    if (fallenAt !== null && now - fallenAt > 1500) reset();
    robot.render(Math.min(1, acc / DT));
    lat.render();
  }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) last = performance.now(); }).observe(root);
  document.addEventListener("visibilitychange", () => { last = performance.now(); });
  root.classList.add("is-running");
  bonkHintT = setTimeout(() => root.classList.add("show-bonk-hint"), 5000);
  raf = requestAnimationFrame(frame);
  window.__bipedLab = { sim, robot, lat, input }; // handy for poking at it in devtools
}

