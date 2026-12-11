// Biped v3 walking policy running live in MuJoCo (WebAssembly).
//
// This mirrors the deploy stack in walky_boi_3 (deploy/obs.py, deploy/policy.py,
// deploy/backends.py SimBackend): 50 Hz policy, 250 Hz physics, PD + torque-speed
// curve in the motor driver, one control tick of latency split across substeps.
// Sensors are noise-free here.

export const MUJOCO_URL = "https://cdn.jsdelivr.net/npm/mujoco@3.1.16/mujoco.js";

let mjPromise = null;
export function loadMujoco() {
  if (!mjPromise) mjPromise = import(MUJOCO_URL).then((m) => m.default());
  return mjPromise;
}

// ---- policy: 43 -> 512 -> 256 -> 128 -> 10, SiLU, tanh on the output ----
export class Policy {
  constructor(buf, meta) {
    const s = meta.sizes;
    const f = new Float32Array(buf);
    let o = 0;
    const take = (n) => { const a = f.subarray(o, o + n); o += n; return a; };
    this.mean = take(s[0]);
    this.std = take(s[0]);
    this.layers = [];
    for (let i = 0; i < 4; i++) this.layers.push({ W: take(s[i] * s[i + 1]), b: take(s[i + 1]), nin: s[i], nout: s[i + 1] });
    this.acts = this.layers.map((l) => new Float32Array(l.nout));
    this.x0 = new Float32Array(s[0]);
  }
  // Returns the action (Float32Array, length 10). this.acts[2] holds the last hidden layer.
  run(obs) {
    const x0 = this.x0;
    for (let i = 0; i < x0.length; i++) x0[i] = (Math.fround(obs[i]) - this.mean[i]) / this.std[i];
    let x = x0;
    for (let li = 0; li < 4; li++) {
      const { W, b, nin, nout } = this.layers[li];
      const y = this.acts[li];
      y.set(b);
      for (let i = 0; i < nin; i++) {
        const xi = x[i];
        if (xi === 0) continue;
        const row = i * nout;
        for (let j = 0; j < nout; j++) y[j] += xi * W[row + j];
      }
      if (li < 3) for (let j = 0; j < nout; j++) y[j] = y[j] / (1 + Math.exp(-y[j]));
      else for (let j = 0; j < nout; j++) y[j] = Math.tanh(y[j]);
      x = y;
    }
    return x;
  }
  get hidden() { return this.acts[2]; }
}

export class BipedSim {
  constructor(mj, xml, meta, policy) {
    this.mj = mj;
    this.meta = meta;
    this.policy = policy;
    try { mj.FS.mkdir("/biped"); } catch (e) { /* exists */ }
    mj.FS.writeFile("/biped/biped.xml", xml);
    this.model = mj.MjModel.mj_loadXML("/biped/biped.xml");
    this.data = new mj.MjData(this.model);
    const m = this.model;
    const id = (acc) => { const i = acc.id; acc.delete(); return i; };
    const jids = meta.joints.map((n) => id(m.jnt(n)));
    const qposadr = m.jnt_qposadr, dofadr = m.jnt_dofadr;
    this.qa = jids.map((j) => qposadr[j]);
    this.va = jids.map((j) => dofadr[j]);
    this.imu = id(m.site("imu"));
    this.gyroAdr = m.sensor_adr[id(m.sensor("angular_velocity"))];
    this.torso = id(m.body("torso"));
    this.nbody = m.nbody;
    this.bodyNames = [];
    for (let b = 0; b < m.nbody; b++) { const a = m.body(b); this.bodyNames.push(a.name); a.delete(); }
    this.n = meta.joints.length;
    this.nsub = Math.round(meta.ctrl_dt / meta.sim_dt);
    this.delay = meta.delay_substeps;
    this.phaseDt = 2 * Math.PI * meta.ctrl_dt * meta.gait_freq;
    this.def = Float64Array.from(meta.default_joint_pos);
    this.obs = new Float64Array(43);
    this.tgt = new Float64Array(this.n);
    this.prevTgt = new Float64Array(this.n);
    this.last = new Float64Array(this.n);
    this.phase = [0, Math.PI];
    this.gyro = [0, 0, 0];
    this.reset();
  }

  reset() {
    const { mj, model, data } = this;
    mj.mj_resetData(model, data);
    const qpos = data.qpos;
    qpos.set([0, 0, 0.4459 + 0.003, 1, 0, 0, 0], 0);
    for (let i = 0; i < this.n; i++) qpos[this.qa[i]] = this.def[i];
    mj.mj_forward(model, data);
    this.last.fill(0);
    this.prevTgt.set(this.def);
    this.phase = [0, Math.PI];
    const sd = data.sensordata;
    this.gyro = [sd[this.gyroAdr], sd[this.gyroAdr + 1], sd[this.gyroAdr + 2]];
    this.ticks = 0;
  }

  _pd(target) {
    const { meta, data } = this;
    const qpos = data.qpos, qvel = data.qvel, ctrl = data.ctrl;
    const span = meta.speed_no_load - meta.speed_full_torque;
    for (let i = 0; i < this.n; i++) {
      const q = qpos[this.qa[i]], qd = qvel[this.va[i]];
      const tau = meta.kp * (target[i] - q) - meta.kd * qd;
      const curve = meta.torque_limit * Math.min(1, Math.max(0, (meta.speed_no_load - Math.abs(qd)) / span));
      const lim = tau * qd > 0 ? curve : meta.torque_limit;
      ctrl[i] = Math.min(lim, Math.max(-lim, tau));
    }
  }

  buildObs(cmd) {
    const { data, obs } = this;
    const R = data.site_xmat; // row-major 3x3 per site
    const r = this.imu * 9;
    // gravity in the IMU frame: R^T (0,0,-1) = -(third row of R)
    obs[0] = this.gyro[0]; obs[1] = this.gyro[1]; obs[2] = this.gyro[2];
    obs[3] = -R[r + 6]; obs[4] = -R[r + 7]; obs[5] = -R[r + 8];
    const lo = [this.meta.lin_vel_x[0], this.meta.lin_vel_y[0], this.meta.ang_vel_yaw[0]];
    const hi = [this.meta.lin_vel_x[1], this.meta.lin_vel_y[1], this.meta.ang_vel_yaw[1]];
    for (let i = 0; i < 3; i++) obs[6 + i] = Math.min(hi[i], Math.max(lo[i], cmd[i]));
    const qpos = data.qpos, qvel = data.qvel;
    for (let i = 0; i < this.n; i++) {
      obs[9 + i] = qpos[this.qa[i]] - this.def[i];
      obs[19 + i] = qvel[this.va[i]];
      obs[29 + i] = this.last[i];
    }
    obs[39] = Math.cos(this.phase[0]); obs[40] = Math.cos(this.phase[1]);
    obs[41] = Math.sin(this.phase[0]); obs[42] = Math.sin(this.phase[1]);
    return obs;
  }

  // One 50 Hz control tick.
  step(cmd) {
    const { mj, model, data, meta } = this;
    const obs = this.buildObs(cmd);
    const a = this.policy.run(obs);
    for (let i = 0; i < this.n; i++) this.tgt[i] = this.def[i] + a[i] * meta.action_scale;
    const g = [0, 0, 0];
    for (let s = 0; s < this.nsub; s++) {
      this._pd(s < this.delay ? this.prevTgt : this.tgt);
      mj.mj_step(model, data);
      const sd = data.sensordata;
      g[0] += sd[this.gyroAdr]; g[1] += sd[this.gyroAdr + 1]; g[2] += sd[this.gyroAdr + 2];
    }
    this.gyro = [g[0] / this.nsub, g[1] / this.nsub, g[2] / this.nsub];
    this.prevTgt.set(this.tgt);
    for (let i = 0; i < this.n; i++) this.last[i] = a[i];
    for (let k = 0; k < 2; k++) {
      const p = this.phase[k] + this.phaseDt + Math.PI;
      this.phase[k] = (p % (2 * Math.PI)) - Math.PI; // matches np.fmod for p >= 0
    }
    this.ticks++;
    return a;
  }

  yaw() {
    const q = this.data.qpos;
    const w = q[3], x = q[4], y = q[5], z = q[6];
    return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  }
  fallen() {
    const xm = this.data.xmat;
    return xm[this.torso * 9 + 8] < 0.5 || this.data.qpos[2] < 0.25;
  }
  push(vx, vy) {
    const qvel = this.data.qvel;
    qvel[0] += vx; qvel[1] += vy;
  }
}

export async function createSim(base) {
  const [mj, xml, meta, wbuf] = await Promise.all([
    loadMujoco(),
    fetch(base + "biped.xml").then((r) => r.text()),
    fetch(base + "policy.json").then((r) => r.json()),
    fetch(base + "policy.bin").then((r) => r.arrayBuffer()),
  ]);
  return new BipedSim(mj, xml, meta, new Policy(wbuf, meta));
}
