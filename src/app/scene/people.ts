/**
 * Low-poly seated people for the 08_PRESENTATION/Audience_People layer (display only).
 *
 * Each figure is built in a seat's local frame (origin = footprint centre at tier level, +X right,
 * +Y facing the screen, +Z up) from lofted torso rings, tapered limb tubes and a faceted head, then
 * jittered and flat-shaded so it reads like a white faceted massing model. A handful of variants
 * (build, legs, arms, lean, hair) is generated once and instanced over a random set of seats.
 */
import * as THREE from 'three';

type V = [number, number, number];

const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const lerp = (a: V, b: V, t: number): V => add(a, mul(sub(b, a), t));
const len = (a: V) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V): V => mul(a, 1 / (len(a) || 1));
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Deterministic 32-bit hash → [0, 1). */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Accumulates indexed triangle parts, then emits one flat-shaded non-indexed geometry. */
class Builder {
  pos: number[] = [];
  idx: number[] = [];
  vert(p: V) {
    this.pos.push(p[0], p[1], p[2]);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }
  /** Closed loft through rings (each ring has the same vertex count), capped at both ends. */
  loft(rings: V[][]) {
    const n = rings[0].length;
    const ids = rings.map((r) => r.map((p) => this.vert(p)));
    for (let k = 0; k + 1 < ids.length; k++)
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.tri(ids[k][i], ids[k][j], ids[k + 1][j]);
        this.tri(ids[k][i], ids[k + 1][j], ids[k + 1][i]);
      }
    const cap = (ring: number[], pts: V[], flip: boolean) => {
      const c = this.vert(mul(pts.reduce((s, p) => add(s, p), [0, 0, 0] as V), 1 / pts.length));
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (flip) this.tri(c, ring[j], ring[i]);
        else this.tri(c, ring[i], ring[j]);
      }
    };
    cap(ids[0], rings[0], true);
    cap(ids[ids.length - 1], rings[rings.length - 1], false);
  }
  /** Tapered tube from a to b (radius ra → rb), slightly bulged mid-way like a limb. */
  limb(a: V, b: V, ra: number, rb: number, sides = 6, bulge = 1.08, up: V = [0, 0, 1]) {
    const d = norm(sub(b, a));
    let u = cross(d, up);
    if (len(u) < 1e-3) u = cross(d, [1, 0, 0]);
    u = norm(u);
    const w = cross(u, d);
    const ring = (c: V, r: number, rot: number): V[] =>
      Array.from({ length: sides }, (_, i) => {
        const t = (i / sides) * Math.PI * 2 + rot;
        return add(c, add(mul(u, Math.cos(t) * r), mul(w, Math.sin(t) * r)));
      });
    const ext = mul(d, Math.min(ra, rb) * 0.35);
    this.loft([
      ring(sub(a, ext), ra * 0.75, 0),
      ring(a, ra, 0.4),
      ring(lerp(a, b, 0.45), ((ra + rb) / 2) * bulge, 0.15),
      ring(b, rb, 0.55),
      ring(add(b, ext), rb * 0.7, 0.2),
    ]);
  }
  /** Low-poly ellipsoid (lat/long), centre c, semi-axes (x, y, z). */
  blob(c: V, r: V, lat = 4, lon = 7) {
    const top = this.vert(add(c, [0, 0, r[2]]));
    const bottom = this.vert(add(c, [0, 0, -r[2]]));
    const rows: number[][] = [];
    for (let i = 1; i < lat; i++) {
      const phi = (i / lat) * Math.PI;
      const row: number[] = [];
      for (let j = 0; j < lon; j++) {
        const th = (j / lon) * Math.PI * 2 + (i % 2) * (Math.PI / lon);
        row.push(this.vert(add(c, [Math.sin(phi) * Math.cos(th) * r[0], Math.sin(phi) * Math.sin(th) * r[1], Math.cos(phi) * r[2]])));
      }
      rows.push(row);
    }
    for (let j = 0; j < lon; j++) this.tri(top, rows[0][j], rows[0][(j + 1) % lon]);
    for (let i = 0; i + 1 < rows.length; i++)
      for (let j = 0; j < lon; j++) {
        const j1 = (j + 1) % lon;
        this.tri(rows[i][j], rows[i + 1][j], rows[i + 1][j1]);
        this.tri(rows[i][j], rows[i + 1][j1], rows[i][j1]);
      }
    const last = rows[rows.length - 1];
    for (let j = 0; j < lon; j++) this.tri(bottom, last[(j + 1) % lon], last[j]);
  }
  geometry(jitter: number, rand: () => number): THREE.BufferGeometry {
    // Jitter each vertex a little so the facets break up like a scanned low-poly figure.
    const p = this.pos.slice();
    for (let i = 0; i < p.length; i++) p[i] += (rand() - 0.5) * 2 * jitter;
    // Shoe soles rest on the tier, never through it.
    for (let i = 2; i < p.length; i += 3) p[i] = Math.max(p[i], 0.004);
    const out = new Float32Array(this.idx.length * 3);
    this.idx.forEach((v, k) => out.set([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]], k * 3));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    g.computeVertexNormals(); // non-indexed → one normal per face: faceted
    g.computeBoundingSphere();
    return g;
  }
}

export type ArmPose = 'knee' | 'lap' | 'armrest';
export type LegPose = 'apart' | 'together' | 'crossed' | 'ankles';

export interface PersonSpec {
  /** Overall size factor (≈ stature / 1.75 m). */
  size: number;
  /** 0 = slim/narrow-shouldered, 1 = broad. */
  build: number;
  /** Wider hips, narrower shoulders, smaller head. */
  feminine: boolean;
  legs: LegPose;
  arms: [ArmPose, ArmPose] | 'folded';
  /** Torso lean back from vertical (rad). */
  lean: number;
  /** Head yaw (rad, + = turn left) and pitch (+ = look up). */
  headYaw: number;
  headPitch: number;
  hair: 'short' | 'long' | 'bun' | 'none';
  /** Jacket collar: thicker shoulders and a raised neck ring. */
  jacket: boolean;
}

export interface SeatDims {
  seatHeight: number;
  depth: number;
  width: number;
}

/** One seated figure in seat-local coordinates. */
export function personGeometry(s: PersonSpec, seat: SeatDims, seed: number): THREE.BufferGeometry {
  const b = new Builder();
  const rand = rng(seed);
  const k = s.size;
  const fem = s.feminine;
  const broad = 0.9 + s.build * 0.25;
  const back = Math.min(0.14, seat.depth * 0.25);

  // Pelvis sits on the pan, against the back.
  const hipZ = seat.seatHeight + 0.1 * k;
  const hipY = -seat.depth / 2 + back + 0.12 * k;
  const pelvis: V = [0, hipY, hipZ];
  const hipHalf = (fem ? 0.1 : 0.09) * k * broad;
  const torsoLen = 0.5 * k;
  const axis: V = [0, -Math.sin(s.lean), Math.cos(s.lean)];
  const fwd: V = [0, Math.cos(s.lean), Math.sin(s.lean)];
  const at = (t: number): V => add(pelvis, mul(axis, torsoLen * t));

  // Torso: elliptical rings (half-width, half-depth, forward offset) up the spine.
  const sh = (fem ? 0.17 : 0.2) * k * broad * (s.jacket ? 1.05 : 1);
  const tors: [number, number, number, number][] = [
    [-0.17, hipHalf + 0.02 * k, 0.1 * k * broad, 0.02],
    [-0.08, hipHalf + 0.075 * k, 0.135 * k * broad, 0.02],
    [0.1, hipHalf + 0.07 * k, 0.14 * k * broad, 0.03],
    [0.32, (fem ? 0.135 : 0.155) * k * broad, 0.125 * k * broad, 0.035],
    [0.58, sh * 0.94, 0.13 * k * broad, 0.045],
    [0.8, sh, 0.115 * k * broad, 0.02],
    [0.9, sh * 0.82, 0.095 * k * broad, 0.0],
    [0.98, sh * 0.42, 0.075 * k, -0.01],
  ];
  const ring = (t: number, rx: number, ry: number, off: number, n = 10): V[] =>
    Array.from({ length: n }, (_, i) => {
      const th = (i / n) * Math.PI * 2;
      return add(add(at(t), mul(fwd, off + Math.sin(th) * ry)), [Math.cos(th) * rx, 0, 0]);
    });
  b.loft(tors.map(([t, rx, ry, off]) => ring(t, rx, ry, off)));

  // Neck and head.
  const neckBase = at(0.97);
  const neckTop = add(neckBase, mul(norm(add(axis, [0, 0.12, 0])), 0.1 * k));
  b.limb(neckBase, neckTop, (s.jacket ? 0.08 : 0.065) * k, 0.055 * k, 7, 1);
  const headR: V = [(fem ? 0.08 : 0.086) * k, (fem ? 0.1 : 0.106) * k, (fem ? 0.118 : 0.126) * k];
  const head = add(neckTop, [0, 0.015 * k, headR[2] * 0.8]);
  const hb = new Builder();
  hb.blob([0, 0, 0], headR, 6, 10);
  // Nose, brow and chin give the face its read.
  hb.blob([0, headR[1] * 0.95, -0.005 * k], [0.014 * k, 0.022 * k, 0.026 * k], 2, 4);
  hb.blob([0, headR[1] * 0.72, -headR[2] * 0.68], [0.045 * k, 0.03 * k, 0.03 * k], 2, 5);
  hb.blob([0, headR[1] * 0.78, headR[2] * 0.28], [headR[0] * 0.85, 0.025 * k, 0.025 * k], 2, 5);
  if (s.hair === 'short') hb.blob([0, -0.008 * k, headR[2] * 0.18], [headR[0] * 1.08, headR[1] * 1.05, headR[2] * 0.9], 5, 10);
  if (s.hair === 'long') {
    hb.blob([0, -0.012 * k, headR[2] * 0.12], [headR[0] * 1.12, headR[1] * 1.07, headR[2] * 0.96], 5, 10);
    hb.blob([0, -headR[1] * 0.55, -headR[2] * 0.75], [headR[0] * 1.05, headR[1] * 0.55, headR[2] * 0.8], 3, 6);
  }
  if (s.hair === 'bun') {
    hb.blob([0, -0.006 * k, headR[2] * 0.15], [headR[0] * 1.07, headR[1] * 1.04, headR[2] * 0.9], 5, 10);
    hb.blob([0, -headR[1] * 0.85, headR[2] * 0.55], [0.04 * k, 0.04 * k, 0.038 * k], 3, 6);
  }
  // Rotate the head (yaw about Z, pitch about X) and place it.
  const cy = Math.cos(s.headYaw), sy = Math.sin(s.headYaw), cp = Math.cos(s.headPitch), sp = Math.sin(s.headPitch);
  const base = b.pos.length / 3;
  for (let i = 0; i < hb.pos.length; i += 3) {
    const [x, y, z] = [hb.pos[i], hb.pos[i + 1], hb.pos[i + 2]];
    const y1 = y * cp - z * sp, z1 = y * sp + z * cp;
    const x2 = x * cy - y1 * sy, y2 = x * sy + y1 * cy;
    b.vert(add(head, [x2, y2, z1]));
  }
  for (const i of hb.idx) b.idx.push(i + base);

  // Legs.
  const thigh = 0.43 * k;
  const thighR = (fem ? 0.1 : 0.097) * k * broad;
  const kneeR = 0.068 * k * (0.95 + 0.1 * s.build);
  const ankleR = 0.05 * k;
  const footLen = 0.26 * k;
  const hipL: V = [-hipHalf, hipY + 0.02, hipZ - 0.02];
  const hipR: V = [hipHalf, hipY + 0.02, hipZ - 0.02];
  const spread = s.legs === 'apart' ? 0.1 * k : s.legs === 'together' ? 0.02 * k : 0.04 * k;
  const kneeAt = (hip: V, side: number): V => add(hip, [side * spread, thigh * 0.98, 0.06 * k]);
  const foot = (ankle: V, toeDir: V, dropToFloor: boolean) => {
    const toe = add(ankle, mul(norm(toeDir), footLen * 0.8));
    if (dropToFloor) toe[2] = 0.03;
    b.limb(add(ankle, [0, -0.05 * k, -0.025 * k]), toe, 0.055 * k, 0.048 * k, 6, 1.08);
  };
  const leg = (hip: V, knee: V, ankle: V, toeDir: V, grounded: boolean) => {
    b.limb(hip, knee, thighR, kneeR * 1.1, 8, 1.04);
    b.limb(knee, ankle, kneeR, ankleR, 7, 1.25);
    foot(ankle, toeDir, grounded);
  };
  const kL = kneeAt(hipL, -1);
  const kR = kneeAt(hipR, 1);
  if (s.legs === 'crossed') {
    // Left foot planted; right thigh rests over the left knee, right shin hangs across.
    const aL: V = [kL[0] - 0.01, kL[1] + 0.06 * k, 0.09];
    leg(hipL, kL, aL, [0.05, 1, -0.2], true);
    const kX: V = [kL[0] + 0.05 * k, kL[1] - 0.01, kL[2] + 0.12 * k];
    const aX: V = [kL[0] - 0.08 * k, kX[1] + 0.12 * k, kX[2] - 0.36 * k];
    leg(hipR, kX, aX, [-0.2, 1, 0.35], false);
  } else if (s.legs === 'ankles') {
    const aL: V = [kL[0] + 0.07 * k, kL[1] + 0.2 * k, 0.09];
    const aR: V = [kR[0] - 0.07 * k, kR[1] + 0.19 * k, 0.1];
    leg(hipL, kL, aL, [0.1, 1, -0.3], true);
    leg(hipR, kR, aR, [-0.1, 1, -0.3], true);
  } else {
    const out = s.legs === 'apart' ? 0.04 * k : 0;
    const aL: V = [kL[0] - out, kL[1] + 0.04 * k, 0.09];
    const aR: V = [kR[0] + out, kR[1] + 0.07 * k, 0.09];
    leg(hipL, kL, aL, [-0.15, 1, -0.2], true);
    leg(hipR, kR, aR, [0.15, 1, -0.2], true);
  }

  // Arms.
  const upper = 0.29 * k;
  const armR = (0.062 + 0.014 * s.build) * k * (s.jacket ? 1.12 : 1);
  const wristR = 0.04 * k;
  const shoulder = (side: number): V => add(add(at(0.86), [side * (sh - 0.03 * k), 0, -0.02 * k]), mul(fwd, -0.01));
  const hand = (wrist: V, dir: V) => b.limb(wrist, add(wrist, mul(norm(dir), 0.12 * k)), 0.042 * k, 0.034 * k, 5, 1.3);
  const arm = (side: number, elbow: V, wrist: V, handDir: V) => {
    const sp = shoulder(side);
    b.blob(sp, [armR * 1.2, armR * 1.15, armR * 1.1], 3, 6);
    b.limb(sp, elbow, armR, armR * 0.8, 7, 1.06);
    b.limb(elbow, wrist, armR * 0.82, wristR, 7, 1.15);
    hand(wrist, handDir);
  };
  if (s.arms === 'folded') {
    for (const side of [-1, 1]) {
      const sp = shoulder(side);
      const elbow: V = add(sp, [side * 0.05 * k, 0.1 * k, -upper * 0.93]);
      const wrist: V = add(at(0.55), [-side * 0.12 * k, 0, 0]);
      const w2 = add(wrist, mul(fwd, 0.16 * k + (side > 0 ? 0.03 : 0)));
      arm(side, elbow, w2, [-side, 0.1, 0.2]);
    }
  } else {
    s.arms.forEach((pose, i) => {
      const side = i === 0 ? -1 : 1;
      const sp = shoulder(side);
      const knee = side < 0 ? kL : kR;
      if (pose === 'knee') {
        const wrist: V = add(knee, [side * 0.01, -0.06 * k, 0.07 * k]);
        const elbow: V = add(sp, [side * 0.05 * k, 0.12 * k, -upper * 0.92]);
        arm(side, elbow, wrist, [0, 0.6, -0.8]);
      } else if (pose === 'lap') {
        const wrist: V = [side * 0.05 * k, hipY + 0.26 * k, hipZ + 0.1 * k];
        const elbow: V = add(sp, [side * 0.04 * k, 0.04 * k, -upper * 0.97]);
        arm(side, elbow, wrist, [-side, 0.6, -0.2]);
      } else {
        const rest = seat.width / 2 - 0.02;
        const elbow: V = [side * rest, sp[1] - 0.03, 0.7];
        const wrist: V = [side * (rest - 0.01), elbow[1] + 0.26 * k, 0.71];
        arm(side, elbow, wrist, [0, 1, -0.25]);
      }
    });
  }

  const g = b.geometry(0.008 * k, rand);
  return g;
}

/** A spread of figures: mixed builds, poses, hair and lean, chosen to look like a real crowd. */
export function personVariants(count: number, seed = 7): PersonSpec[] {
  const r = rng(seed * 7919 + 13);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length) % xs.length];
  const out: PersonSpec[] = [];
  for (let i = 0; i < count; i++) {
    const feminine = i % 2 === 1;
    const armChoice = r();
    const arms: PersonSpec['arms'] =
      armChoice < 0.15 ? 'folded' : [pick<ArmPose>(['knee', 'lap', 'armrest', 'armrest']), pick<ArmPose>(['knee', 'lap', 'armrest', 'armrest'])];
    out.push({
      size: (feminine ? 0.93 : 1.0) + (r() - 0.5) * 0.1,
      build: r(),
      feminine,
      legs: pick<LegPose>(feminine ? ['crossed', 'together', 'ankles', 'apart'] : ['apart', 'apart', 'together', 'crossed', 'ankles']),
      arms,
      lean: 0.12 + r() * 0.16,
      headYaw: (r() - 0.5) * 0.5,
      headPitch: 0.05 + r() * 0.18,
      hair: feminine ? pick(['long', 'bun', 'short', 'long'] as const) : pick(['short', 'short', 'none'] as const),
      jacket: r() < 0.45,
    });
  }
  return out;
}

