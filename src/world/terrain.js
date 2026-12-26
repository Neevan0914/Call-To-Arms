import * as THREE from 'three';
import {
  attribute, texture, positionWorld, positionGeometry, varying, cameraPosition, length, vec2, normalView, cameraViewMatrix, float, vec3, vec4, mix, max, sqrt, dot, normalize,
  smoothstep as tSmooth, clamp as tClamp, select, mx_noise_float,
} from 'three/tsl';
import { Simplex2, fbm } from '../core/noise.js';
import { smoothstep, lerp, clamp } from '../core/utils.js';

export const WORLD_SIZE = 800;
export const SEG = 320;
export const FORT = { x: 35, z: -330, half: 32 };
// Chapter II: the Kharzan stronghold, far north-west of the Thornwood clearing
export const KFORT = { x: -215, z: 205, half: 30 };
// Chapter III: Velmoran Command at Hollin Ridge (a second log fort, gate facing +z)
export const HQ = { x: 240, z: 150, half: 32 };
export const SPAWN = { x: 0, z: 0 };
// Chapter V: the millpond in the hollow north of Kharsk Keep, where the Seventh draws water
export const POND = { x: -219, z: 271, rx: 13, rz: 8.5 };
const POND_DEPTH = 0.95; // waist-deep
export const BOUND = 360;

// The dirt road: comes from the far west, passes ~65 m south of the clearing,
// winds south and ends inside the fort gate.
const PATH_CTRL = [
  [-330, 4], [-250, -14], [-170, -38], [-100, -56], [-45, -64], [-5, -68],
  [26, -92], [40, -130], [24, -174], [14, -212], [27, -250], [35, -276],
  [35, -298], [35, -322],
];

// Chapter III: the long road from Kharsk Keep's gate east to Hollin Ridge.
const ROAD2_CTRL = [
  [-215, 168], [-205, 148], [-172, 128], [-122, 118], [-72, 132], [-22, 158], [28, 186],
  [88, 210], [148, 228], [200, 230], [234, 214], [240, 196], [240, 180],
];

// Terrain shading with the texture pack's PBR ground sets. Each set is packed into two
// textures (see scripts/pack-ground.py): albedo + AO, and normal XY + roughness + height.
// Layers (grass, forest floor + moss, rock, dirt road) are blended by the splat weights,
// sharpened by each material's height so dirt settles into the grass and rock pokes
// through; two-scale anti-tiling, world-aligned normal mapping, per-texel roughness and AO.
function groundMaterial(G, T) {
  const wxz = positionWorld.xz;
  const splat = attribute('aSplat', 'vec3');
  const tex = (t) => texture(t);
  // parallax: up close each layer's height map shifts its texture along the view ray, so
  // stones, ruts and roots look raised instead of painted on (fades out by 28 m)
  const toEye = cameraPosition.sub(positionWorld);
  const eyeDist = length(toEye);
  const V = toEye.div(max(eyeDist, 1e-3));
  const par = vec2(V.x, V.z).div(max(V.y, 0.25)).mul(float(1).sub(tSmooth(12.0, 28.0, eyeDist)));
  const sampleLayer = (C, N, uvA0, uvB, wB, uvPerM = 0.7, depth = 0.05) => {
    const uvA = uvA0.add(par.mul(N.sample(uvA0).a.sub(0.5)).mul(depth * uvPerM));
    const ca = mix(C.sample(uvA), C.sample(uvB), wB);
    const nr = mix(N.sample(uvA), N.sample(uvB), wB);
    const xy = nr.xy.mul(2.0).sub(1.0);
    return { c: ca.rgb, ao: ca.a, n: vec3(xy, sqrt(max(0.0, float(1).sub(dot(xy, xy))))), r: nr.b, h: nr.a };
  };
  const mixL = (a, b, t) => ({ c: mix(a.c, b.c, t), ao: mix(a.ao, b.ao, t), n: normalize(mix(a.n, b.n, t)), r: mix(a.r, b.r, t), h: mix(a.h, b.h, t) });
  const hb = (ha, hbv, w, k) => tSmooth(0.0, 1.0, tClamp(w.sub(0.5).mul(2.2).add(hbv.sub(ha).mul(k)).add(0.5), 0.0, 1.0));
  const gC = tex(G.grass.ca), gN = tex(G.grass.nrh), fC = tex(G.forest_floor.ca), fN = tex(G.forest_floor.nrh);
  const dC = tex(G.dirt.ca), dN = tex(G.dirt.nrh), rC = tex(G.rock.ca), rN = tex(G.rock.nrh), mC = tex(G.moss.ca), mN = tex(G.moss.nrh);
  const tMacro = tex(T.macro);
  const uvA = wxz.mul(0.7), uvB = wxz.mul(0.173).add(0.37);
  const wB = 0.35;
  // large-scale variation is low frequency: sampled per vertex (keeps the fragment stage
  // under WebGPU's 16-texture limit alongside shadow cascades and the environment)
  const pg = positionGeometry.xz;
  const mac = varying(tMacro.sample(pg.mul(0.0035)).rgb);
  const mac2 = varying(tMacro.sample(pg.mul(0.027)).g);
  const Gl = sampleLayer(gC, gN, uvA, uvB, wB, 0.7, 0.04);
  Gl.c = Gl.c.mul(mix(0.86, 1.12, mac2));
  Gl.c = mix(Gl.c, Gl.c.mul(vec3(1.1, 1.03, 0.76)), tSmooth(0.58, 0.82, mac.b)); // sun-dried patches
  let F = sampleLayer(fC, fN, uvA.mul(0.8), uvB, wB, 0.56, 0.06);
  const Mo = sampleLayer(mC, mN, uvA.mul(0.6), uvB.mul(0.9), 0.25, 0.42, 0.04);
  F = mixL(F, Mo, tSmooth(0.45, 0.75, mac.g).mul(0.6));
  let R = sampleLayer(rC, rN, uvA.mul(0.3), uvB.mul(0.5), 0.3, 0.21, 0.14);
  R = mixL(R, Mo, tSmooth(0.5, 0.8, mac.b).mul(0.25));
  const D = sampleLayer(dC, dN, uvA.mul(0.6), uvB, wB, 0.42, 0.08);
  // mid-scale life for ground beyond the grass blades: mottled turf, worn and mossy patches
  const m1 = mx_noise_float(wxz.mul(0.09)), m2 = mx_noise_float(wxz.mul(0.38)), m3 = mx_noise_float(wxz.mul(1.7));
  const patch = m1.mul(0.55).add(m2.mul(0.35)).add(m3.mul(0.2));
  Gl.c = Gl.c.mul(patch.mul(0.42).add(1)).mul(mix(vec3(1), vec3(1.22, 1.08, 0.72), tSmooth(0.12, 0.5, m2.add(m1.mul(0.6))).mul(0.55)));
  const wf = tClamp(splat.y.add(mac.r.sub(0.5).mul(0.4)), 0.0, 1.0);
  const wd = tClamp(splat.x.add(mac2.sub(0.5).mul(0.25)), 0.0, 1.0);
  const L1 = mixL(Gl, F, hb(Gl.h, F.h, wf, 1.1));
  const L2 = mixL(L1, R, select(splat.z.greaterThan(0.001), hb(L1.h, R.h.add(0.15), tClamp(splat.z.mul(patch.mul(1.5).add(1.0)), 0.0, 1.0), 1.6), float(0)));
  const gL = mixL(L2, D, select(wd.greaterThan(0.001), hb(L2.h, D.h, wd, 1.4), float(0)));
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0 });
  const gLc = gL.c.toVar(), gLao = gL.ao.toVar(), gLn = gL.n.toVar(), gLr = gL.r.toVar();
  // the pack's ambient occlusion: crevices, under grass blades (direct + ambient)
  m.colorNode = gLc.mul(mix(0.88, 1.08, mac.r)).mul(mix(float(1), gLao, 0.6));
  m.aoNode = gLao;
  // world-aligned tangent frame (u = +x, v = +z) in view space
  const nT = normalize(vec3(gLn.xy.mul(1.05), gLn.z));
  const Nn = normalView;
  const Tv0 = normalize(cameraViewMatrix.mul(vec4(1, 0, 0, 0)).xyz);
  const Bv0 = normalize(cameraViewMatrix.mul(vec4(0, 0, 1, 0)).xyz);
  const Tv = normalize(Tv0.sub(Nn.mul(dot(Nn, Tv0))));
  const Bv = normalize(Bv0.sub(Nn.mul(dot(Nn, Bv0))).sub(Tv.mul(dot(Tv, Bv0))));
  m.normalNode = normalize(Tv.mul(nT.x).add(Bv.mul(nT.y)).add(Nn.mul(nT.z)));
  m.roughnessNode = tClamp(mix(0.55, 1.0, gLr), 0.45, 1.0);
  return m;
}

// Fallback (no texture pack): procedural layers.
function proceduralGroundMaterial(T) {
  const wxz = positionWorld.xz;
  const splat = attribute('aSplat', 'vec3');
  const tuv = wxz.mul(0.21);
  const mt = texture(T.macro);
  const mac = mt.sample(wxz.mul(0.0035)).rgb;
  const mac2 = mt.sample(wxz.mul(0.027)).g;
  const tg = texture(T.grass), tf = texture(T.forest), td = texture(T.dirt), tr = texture(T.rock);
  let cg = mix(tg.sample(tuv).rgb, tg.sample(tuv.mul(0.23).add(0.37)).rgb, 0.45).mul(mix(0.8, 1.2, mac2));
  cg = mix(cg, cg.mul(vec3(1.15, 1.05, 0.7)), tSmooth(0.55, 0.8, mac.b));
  const cf = mix(tf.sample(tuv.mul(0.8)).rgb, tf.sample(tuv.mul(0.19).add(0.21)).rgb, 0.35);
  const cd = mix(td.sample(tuv.mul(0.7)).rgb, td.sample(tuv.mul(0.17)).rgb, 0.35);
  const cr = tr.sample(tuv.mul(0.3)).rgb;
  const dirtW = tSmooth(0.0, 1.0, splat.x.add(mac2.sub(0.5).mul(0.25)));
  let col = mix(cg, cf, tClamp(splat.y.add(mac.r.sub(0.5).mul(0.4)), 0.0, 1.0));
  col = mix(col, cr, splat.z);
  col = mix(col, cd, dirtW);
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0 });
  m.colorNode = col.mul(mix(0.82, 1.12, mac.r));
  m.roughnessNode = mix(0.97, 0.88, splat.z);
  return m;
}

export class Terrain {
  constructor(seed = 7) {
    this.noise = new Simplex2(seed);
    this.n = SEG + 1;
    this.cell = WORLD_SIZE / SEG;
    this.half = WORLD_SIZE / 2;
    this._pq = { d: Infinity, s: 0, h: 0, i: 0 };
    this._buildPath();
    this.road2 = this._buildRoad(ROAD2_CTRL, 900);
    this.fortH = this.raw(FORT.x, FORT.z) + 1.5;
    this.kfortH = this.raw(KFORT.x, KFORT.z) + 0.8;
    this.hqH = this.raw(HQ.x, HQ.z) + 1.2;
    this.clearH = this.raw(SPAWN.x, SPAWN.z);
    // water level: just under the lowest point of the pond's rim
    let rim = Infinity;
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      rim = Math.min(rim, this.baseHeight(POND.x + Math.cos(a) * POND.rx * 1.05, POND.z + Math.sin(a) * POND.rz * 1.05));
    }
    this.pondY = rim - 0.12;
    this._computePathHeights();
    this._computeField();
  }

  raw(x, z) {
    const n = this.noise;
    let h = fbm(n, x * 0.0032, z * 0.0032, 4) * 20;
    h += fbm(n, x * 0.011 + 100, z * 0.011 - 40, 3) * 4.5;
    h += n.noise(x * 0.06, z * 0.06) * 0.35;
    // gentle rise around the outer edge so the world feels enclosed by hills
    const e = Math.max(Math.abs(x), Math.abs(z));
    h += smoothstep(300, 400, e) * 28;
    return h;
  }

  _buildPath() {
    const curve = new THREE.CatmullRomCurve3(PATH_CTRL.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const pts = curve.getSpacedPoints(760);
    this.path = pts.map((p) => ({ x: p.x, z: p.z, s: 0, h: 0 }));
    let s = 0;
    for (let i = 1; i < this.path.length; i++) {
      s += Math.hypot(this.path[i].x - this.path[i - 1].x, this.path[i].z - this.path[i - 1].z);
      this.path[i].s = s;
    }
    this.pathLength = s;
    // bucket grid for fast nearest-segment queries
    this.bucketSize = 16;
    this.buckets = new Map();
    const R = 26;
    for (let i = 0; i < this.path.length - 1; i++) {
      const a = this.path[i], b = this.path[i + 1];
      const x0 = Math.floor((Math.min(a.x, b.x) - R) / this.bucketSize), x1 = Math.floor((Math.max(a.x, b.x) + R) / this.bucketSize);
      const z0 = Math.floor((Math.min(a.z, b.z) - R) / this.bucketSize), z1 = Math.floor((Math.max(a.z, b.z) + R) / this.bucketSize);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const k = gx * 4096 + gz;
        let arr = this.buckets.get(k);
        if (!arr) { arr = []; this.buckets.set(k, arr); }
        arr.push(i);
      }
    }
  }

  // a second road: polyline + its own bucket grid
  _buildRoad(ctrl, n) {
    const curve = new THREE.CatmullRomCurve3(ctrl.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const path = curve.getSpacedPoints(n).map((p) => ({ x: p.x, z: p.z, s: 0, h: 0 }));
    let s = 0;
    for (let i = 1; i < path.length; i++) { s += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z); path[i].s = s; }
    const buckets = new Map(), R = 26, B = this.bucketSize;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const x0 = Math.floor((Math.min(a.x, b.x) - R) / B), x1 = Math.floor((Math.max(a.x, b.x) + R) / B);
      const z0 = Math.floor((Math.min(a.z, b.z) - R) / B), z1 = Math.floor((Math.max(a.z, b.z) + R) / B);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const k = gx * 4096 + gz;
        let arr = buckets.get(k);
        if (!arr) { arr = []; buckets.set(k, arr); }
        arr.push(i);
      }
    }
    return { path, length: s, buckets };
  }

  _queryRoad(road, x, z, q) {
    const arr = road.buckets.get(Math.floor(x / this.bucketSize) * 4096 + Math.floor(z / this.bucketSize));
    if (!arr) return q;
    for (const i of arr) {
      const a = road.path[i], b = road.path[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      const l2 = abx * abx + abz * abz;
      let t = l2 > 0 ? ((x - a.x) * abx + (z - a.z) * abz) / l2 : 0;
      t = clamp(t, 0, 1);
      const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
      if (d < q.d) { q.d = d; q.i = i; q.s = lerp(a.s, b.s, t); q.h = lerp(a.h, b.h, t); q.road = 1; }
    }
    return q;
  }

  // nearest point on the long road (Chapter III); returns {d, s, h, i}
  road2Query(x, z) {
    const q = this._pq2 || (this._pq2 = { d: Infinity, s: 0, h: 0, i: -1, road: 1 });
    q.d = Infinity; q.s = 0; q.h = 0; q.i = -1;
    return this._queryRoad(this.road2, x, z, q);
  }

  road2PointAtS(s) {
    const P = this.road2.path;
    s = clamp(s, 0, this.road2.length);
    let lo = 0, hi = P.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s < s) lo = m; else hi = m; }
    const a = P[lo], b = P[hi];
    const t = (s - a.s) / Math.max(1e-6, b.s - a.s);
    return { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) };
  }

  // nearest point on either road; returns shared object {d, s, h, i, road}
  pathQuery(x, z) {
    const q = this._pathQuery0(x, z);
    q.road = 0;
    if (this.road2) this._queryRoad(this.road2, x, z, q);
    return q;
  }

  _pathQuery0(x, z) {
    const q = this._pq;
    q.d = Infinity; q.s = 0; q.h = 0; q.i = -1;
    const arr = this.buckets.get(Math.floor(x / this.bucketSize) * 4096 + Math.floor(z / this.bucketSize));
    if (!arr) return q;
    for (const i of arr) {
      const a = this.path[i], b = this.path[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      const l2 = abx * abx + abz * abz;
      let t = l2 > 0 ? ((x - a.x) * abx + (z - a.z) * abz) / l2 : 0;
      t = clamp(t, 0, 1);
      const px = a.x + abx * t, pz = a.z + abz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < q.d) { q.d = d; q.i = i; q.s = lerp(a.s, b.s, t); q.h = lerp(a.h, b.h, t); }
    }
    return q;
  }

  // distance to the nearest fort's centre (square), expressed against FORT.half so the
  // same clearance thresholds work for both forts
  fortDist(x, z) {
    const a = Math.max(Math.abs(x - FORT.x), Math.abs(z - FORT.z));
    const b = Math.max(Math.abs(x - KFORT.x), Math.abs(z - KFORT.z)) - (KFORT.half - FORT.half);
    const c = Math.max(Math.abs(x - HQ.x), Math.abs(z - HQ.z)) - (HQ.half - FORT.half);
    return Math.min(a, b, c);
  }
  kfortDist(x, z) { return Math.max(Math.abs(x - KFORT.x), Math.abs(z - KFORT.z)); }

  // The lowest a camera may go at (x, z): over the ground, and over the pond's surface (seen
  // from below, the water isn't there).
  cameraFloor(x, z, clear) {
    const h = this.getHeight(x, z) + clear;
    return this.pondDist(x, z) < 1.45 ? Math.max(h, this.pondY + 0.22) : h;
  }

  // 1 at the pond's rim, 0 at its centre
  pondDist(x, z) { return Math.hypot((x - POND.x) / POND.rx, (z - POND.z) / POND.rz); }

  baseHeight(x, z) {
    let h = this.raw(x, z);
    const fm = 1 - smoothstep(FORT.half + 6, FORT.half + 36, this.fortDist(x, z));
    h = lerp(h, this.fortH, fm);
    const km = 1 - smoothstep(KFORT.half + 6, KFORT.half + 34, this.kfortDist(x, z));
    if (km > 0) h = lerp(h, this.kfortH, km);
    const hm = 1 - smoothstep(HQ.half + 6, HQ.half + 36, Math.max(Math.abs(x - HQ.x), Math.abs(z - HQ.z)));
    if (hm > 0) h = lerp(h, this.hqH, hm);
    const dc = Math.hypot(x - SPAWN.x, z - SPAWN.z);
    h = lerp(h, this.clearH, (1 - smoothstep(8, 28, dc)) * 0.8);
    // the millpond: a smooth bowl scooped out of the hollow
    const pd = this.pondDist(x, z);
    if (pd < 1.9) h -= 2.3 * (1 - smoothstep(0.15, 1.7, pd));
    if (pd < 1.3 && this.pondY !== undefined) h = Math.max(h, this.pondY - POND_DEPTH); // shallow enough to wade
    return h;
  }

  _computePathHeights() {
    this._smoothRoad(this.path);
    if (this.road2) this._smoothRoad(this.road2.path);
  }

  _smoothRoad(P) {
    const raw = P.map((p) => this.baseHeight(p.x, p.z));
    let a = raw;
    for (let pass = 0; pass < 3; pass++) {
      const b = new Array(a.length);
      const K = 9;
      for (let i = 0; i < a.length; i++) {
        let s = 0, c = 0;
        for (let k = -K; k <= K; k++) { const j = clamp(i + k, 0, a.length - 1); s += a[j]; c++; }
        b[i] = s / c;
      }
      a = b;
    }
    for (let i = 0; i < P.length; i++) P[i].h = a[i];
  }

  forestDensity(x, z, pathD) {
    let f = smoothstep(-0.4, 0.2, fbm(this.noise, x * 0.008 + 40, z * 0.008 - 70, 3));
    f *= smoothstep(15, 30, Math.hypot(x - SPAWN.x, z - SPAWN.z));
    f *= smoothstep(5, 12, pathD);
    f *= smoothstep(FORT.half + 40, FORT.half + 95, this.fortDist(x, z));
    return f;
  }

  _computeField() {
    const n = this.n, N = n * n;
    const H = (this.heights = new Float32Array(N));
    this.splat = new Float32Array(N * 3);
    this.grassDensity = new Float32Array(N);
    this.forest = new Float32Array(N);
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const x = -this.half + ix * this.cell, z = -this.half + iz * this.cell;
        const i = iz * n + ix;
        let h = this.baseHeight(x, z);
        const q = this.pathQuery(x, z);
        let pathDirt = 0;
        if (q.d < 14) {
          const pm = 1 - smoothstep(2.5, 11, q.d);
          h = lerp(h, q.h, pm);
          h -= 0.14 * (1 - smoothstep(1.4, 3.0, q.d));
          h -= 0.06 * (1 - smoothstep(0.1, 0.45, Math.abs(q.d - 0.95))); // wheel ruts
          pathDirt = 1 - smoothstep(1.7, 3.6, q.d + this.noise.noise(x * 0.3, z * 0.3) * 0.7);
        }
        H[i] = h;
        const fd = this.fortDist(x, z);
        const fortDirt = (1 - smoothstep(FORT.half - 6, FORT.half + 4, fd)) * clamp(0.55 + this.noise.noise(x * 0.12, z * 0.12) * 0.6, 0, 1);
        const dirt = Math.max(pathDirt, fortDirt);
        const forest = this.forestDensity(x, z, q.d);
        this.forest[i] = forest;
        this.splat[i * 3] = dirt;
        this.splat[i * 3 + 1] = forest * (1 - dirt) * 0.9;
        this.grassDensity[i] = (1 - dirt) * (1 - 0.55 * forest) * (fd < FORT.half - 1 ? 0.25 : 1);
        // the millpond: no grass under water, mud along the waterline
        if (this.pondY !== undefined && this.pondDist(x, z) < 2.2) {
          const above = h - this.pondY;
          const mud = (1 - smoothstep(0.1, 0.75, above)) * clamp(0.8 + this.noise.noise(x * 0.4, z * 0.4) * 0.3, 0, 1);
          this.splat[i * 3] = Math.max(this.splat[i * 3], mud);
          this.grassDensity[i] *= smoothstep(0.08, 0.5, above);
        }
        // Kharsk Keep: a bare, trodden courtyard (and no grass through the cell floor)
        const kd = this.kfortDist(x, z);
        if (kd < KFORT.half + 2) {
          const kw = 1 - smoothstep(KFORT.half - 3, KFORT.half + 2, kd);
          this.splat[i * 3] = Math.max(this.splat[i * 3], kw * clamp(0.75 + this.noise.noise(x * 0.15, z * 0.15) * 0.3, 0, 1));
          this.grassDensity[i] *= 1 - kw;
        }
      }
    }
    // rock on steep slopes
    for (let iz = 1; iz < n - 1; iz++) for (let ix = 1; ix < n - 1; ix++) {
      const i = iz * n + ix;
      const dx = (H[i + 1] - H[i - 1]) / (2 * this.cell), dz = (H[i + n] - H[i - n]) / (2 * this.cell);
      const slope = Math.hypot(dx, dz);
      const r = smoothstep(0.55, 0.95, slope);
      this.splat[i * 3 + 2] = r;
      this.grassDensity[i] *= 1 - r;
    }
  }

  getHeight(x, z) {
    let gx = (x + this.half) / this.cell, gz = (z + this.half) / this.cell;
    gx = clamp(gx, 0, SEG - 1e-4); gz = clamp(gz, 0, SEG - 1e-4);
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const u = gx - ix, v = gz - iz;
    const n = this.n, H = this.heights;
    const ha = H[iz * n + ix], hb = H[(iz + 1) * n + ix], hc = H[(iz + 1) * n + ix + 1], hd = H[iz * n + ix + 1];
    if (u + v <= 1) return ha + (hd - ha) * u + (hb - ha) * v;
    return hc + (hb - hc) * (1 - u) + (hd - hc) * (1 - v);
  }

  sampleField(arr, x, z) {
    const gx = clamp(Math.round((x + this.half) / this.cell), 0, SEG), gz = clamp(Math.round((z + this.half) / this.cell), 0, SEG);
    return arr[gz * this.n + gx];
  }

  dirtAt(x, z) {
    const gx = clamp(Math.round((x + this.half) / this.cell), 0, SEG), gz = clamp(Math.round((z + this.half) / this.cell), 0, SEG);
    return this.splat[(gz * this.n + gx) * 3];
  }

  getNormal(x, z, out = new THREE.Vector3()) {
    const e = 0.5;
    out.set(this.getHeight(x - e, z) - this.getHeight(x + e, z), 2 * e, this.getHeight(x, z - e) - this.getHeight(x, z + e));
    return out.normalize();
  }

  buildMesh(T, ground = null) {
    const n = this.n;
    const pos = new Float32Array(n * n * 3);
    const uv = new Float32Array(n * n * 2);
    for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
      const i = iz * n + ix;
      pos[i * 3] = -this.half + ix * this.cell;
      pos[i * 3 + 1] = this.heights[i];
      pos[i * 3 + 2] = -this.half + iz * this.cell;
      uv[i * 2] = ix / SEG; uv[i * 2 + 1] = iz / SEG;
    }
    const idx = new Uint32Array(SEG * SEG * 6);
    let k = 0;
    for (let iz = 0; iz < SEG; iz++) for (let ix = 0; ix < SEG; ix++) {
      const a = iz * n + ix, b = (iz + 1) * n + ix, c = (iz + 1) * n + ix + 1, d = iz * n + ix + 1;
      idx[k++] = a; idx[k++] = b; idx[k++] = d;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aSplat', new THREE.BufferAttribute(this.splat, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();

    const mat = ground ? groundMaterial(ground, T) : proceduralGroundMaterial(T);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    this.mesh = mesh;

    // Data texture for GPU grass: r = height, g = grass density, b = forest
    const data = new Float32Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      data[i * 4] = this.heights[i];
      data[i * 4 + 1] = this.grassDensity[i];
      data[i * 4 + 2] = this.forest[i];
      data[i * 4 + 3] = this.splat[i * 3];
    }
    const dt = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
    dt.minFilter = dt.magFilter = THREE.NearestFilter;
    dt.needsUpdate = true;
    this.dataTexture = dt;
    return mesh;
  }

  // closest point on the path (for objectives)
  closestPathPoint(x, z) {
    let best = null, bd = Infinity;
    for (const p of this.path) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  pointAtS(s) {
    const P = this.path;
    s = clamp(s, 0, this.pathLength);
    let lo = 0, hi = P.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s < s) lo = m; else hi = m; }
    const a = P[lo], b = P[hi];
    const t = (s - a.s) / Math.max(1e-6, b.s - a.s);
    return { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) };
  }
}
