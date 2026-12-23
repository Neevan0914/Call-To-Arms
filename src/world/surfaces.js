import * as THREE from 'three';
import {
  texture, uv, vec2, vec3, vec4, float, mix, smoothstep, clamp, max, abs, pow, sqrt, dot, normalize, materialColor, normalMap,
  positionWorld, normalWorldGeometry, cameraViewMatrix, mx_noise_float, uniform, time, cos, cameraPosition, length, transformNormalToView,
  reflector,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Simplex2 } from '../core/noise.js';

// Building surfaces and rock (textures: scripts/make-surfaces.py and the ground pack), plus
// a few shapes made for them: framed crates, bellied barrels, weathered boulders, water.

const unpackN = (nr, k = 1) => {
  const xy = nr.xy.mul(2).sub(1).mul(k);
  return vec3(xy, sqrt(max(0.0, float(1).sub(dot(xy, xy)))));
};

// A textured surface: albedo x ambient occlusion, relief, per-texel roughness, and
// world-space weathering so long walls never show the texture repeating.
//   moss: how much green settles on upward faces;  tone: albedo multiplier (sRGB hex)
export function surface(set, { tone = 0xffffff, repeat = [1, 1], relief = 1, moss = 0, grime = 0.3 } = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ color: tone, roughness: 1, metalness: 0 });
  const st = uv().mul(vec2(...repeat));
  const ca = texture(set.ca, st), nr = texture(set.nrh, st);
  const P = positionWorld;
  const n1 = mx_noise_float(P.mul(vec3(0.45, 0.28, 0.45))), n2 = mx_noise_float(P.mul(vec3(1.9, 0.7, 1.9)));
  const dirt = smoothstep(-0.55, 0.75, n1.add(n2.mul(0.5)));
  let col = ca.rgb.mul(materialColor).mul(mix(float(1 - grime), float(1 + grime * 0.45), dirt)).mul(mix(float(1), ca.a, 0.3));
  if (moss) {
    const up = smoothstep(0.35, 0.95, normalWorldGeometry.y).mul(smoothstep(-0.25, 0.45, n2.add(nr.a.sub(0.5))));
    col = mix(col, vec3(0.055, 0.075, 0.022).mul(ca.g.add(0.6)), up.mul(moss));
  }
  m.colorNode = col;
  m.aoNode = mix(float(1), ca.a, 0.75);
  m.roughnessNode = clamp(nr.b, 0.35, 1.0);
  m.normalNode = normalMap(unpackN(nr, relief).mul(0.5).add(0.5));
  return m;
}

// Rock in world space (no UVs needed, so no stretching on odd shapes): the ground pack's
// rock projected from three sides, moss on top.
export function rockSurface(ground, { tone = 0xffffff, scale = 0.42, moss = 0.75 } = {}) {
  const S = ground.rock, m = new THREE.MeshStandardNodeMaterial({ color: tone, roughness: 1, metalness: 0 });
  const P = positionWorld, N = normalWorldGeometry;
  const w0 = pow(abs(N), vec3(5)), w = w0.div(w0.x.add(w0.y).add(w0.z));
  const pl = [P.zy, P.xz, P.xy].map((p) => p.mul(scale));
  const C = pl.map((p) => texture(S.ca, p)), R = pl.map((p) => texture(S.nrh, p));
  const ca = C[0].mul(w.x).add(C[1].mul(w.y)).add(C[2].mul(w.z));
  const nr = R[0].mul(w.x).add(R[1].mul(w.y)).add(R[2].mul(w.z));
  const xy = (t) => t.xy.mul(2).sub(1).mul(1.9);
  const a = xy(R[0]), b = xy(R[1]), c = xy(R[2]);
  const n = normalize(N.add(vec3(0, a.y, a.x).mul(w.x)).add(vec3(b.x, 0, b.y).mul(w.y)).add(vec3(c.x, c.y, 0).mul(w.z)));
  const v = mx_noise_float(P.mul(0.8));
  const up = smoothstep(0.35, 0.85, n.y.add(v.mul(0.35))).mul(moss);
  const col = ca.rgb.mul(materialColor).mul(v.mul(0.25).add(1)).mul(mix(float(1), ca.a, 0.6));
  m.colorNode = mix(col, vec3(0.05, 0.072, 0.02).mul(nr.a.add(0.55)), up);
  m.aoNode = ca.a;
  m.roughnessNode = clamp(nr.b, 0.5, 1.0);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
  return m;
}

// Every material the forts, keep, roadside and mill share. `S` = loaded surface sets.
export function buildingMaterials(S) {
  if (!S) return {};
  return {
    plank: surface(S.planks, { tone: 0xe6dccb }),
    logs: surface(S.logwall, { tone: 0xe8dccb }),
    bark: surface(S.bark, { tone: 0xd8cbb8, repeat: [1.5, 3], relief: 0.9 }),
    roof: surface(S.shingles, { tone: 0xd2cbc4 }),
    sack: surface(S.sacking, { tone: 0xf4ead6, repeat: [1.4, 1.1], grime: 0.18 }),
    stone: surface(S.masonry, { tone: 0xffffff, moss: 0.6, grime: 0.4 }),
  };
}

// ---------- shapes ----------
const boxed = (w, h, d, x, y, z, s, along = 'x') => {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  const p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i);
    const a = Math.abs(n.getX(i)) > 0.5 ? [Z, Y] : Math.abs(n.getY(i)) > 0.5 ? [X, Z] : [X, Y];
    const flip = along === 'y' && Math.abs(n.getY(i)) < 0.5;
    t.setXY(i, a[flip ? 1 : 0] / s + x * 0.37 + z * 0.21, a[flip ? 0 : 1] / s + y * 0.43 + z * 0.17);
  }
  return g.translate(x, y, z);
};

// a 1 m packing crate: recessed boards inside a frame, with a diagonal brace on each side
export function crateGeometry() {
  const L = [boxed(0.93, 0.93, 0.93, 0, 0, 0, 0.9)], e = 0.455, t = 0.09;
  for (const a of [-e, e]) for (const b of [-e, e]) {
    L.push(boxed(t, 1, t, a, 0, b, 1.1, 'y'));
    L.push(boxed(0.82, t, t, 0, a, b, 1.1));
    L.push(boxed(0.82, t, t, 0, a, b, 1.1).rotateY(Math.PI / 2));
  }
  for (let k = 0; k < 4; k++) L.push(boxed(1.12, 0.085, 0.03, 0, 0, 0, 1.1).rotateZ(k % 2 ? 0.78 : -0.78).translate(0, 0, 0.475).rotateY(k * Math.PI / 2));
  return mergeGeometries(L);
}

// a barrel with a belly and staves running up it (0.95 m tall, centred)
export function barrelGeometry() {
  const pts = [[0, -0.455], [0.27, -0.455], [0.275, -0.475]];
  for (let i = 0; i <= 8; i++) { const y = -0.475 + (i / 8) * 0.95, k = y / 0.475; pts.push([0.345 - 0.065 * k * k, y]); }
  pts.push([0.255, 0.475], [0.25, 0.445], [0, 0.445]);
  const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), 20).toNonIndexed();
  const t = g.attributes.uv, p = g.attributes.position;
  for (let i = 0; i < t.count; i++) {
    const lid = Math.hypot(p.getX(i), p.getZ(i)) < 0.272;
    if (lid) t.setXY(i, p.getX(i) / 1.2, p.getZ(i) / 1.2); else t.setXY(i, p.getY(i) / 1.4, t.getX(i) * 3);
  }
  return g;
}
export function hoopGeometry(y) { // iron band at height y on the barrel above
  const k = y / 0.475, r = 0.349 - 0.065 * k * k;
  return new THREE.CylinderGeometry(r, r, 0.045, 20, 1, true).translate(0, y, 0);
}

// a weathered boulder about 1 m in radius: smooth-shaded, with flattened broken faces
export function boulderGeometry(seed, detail = 12) {
  const n = new Simplex2(seed), n2 = new Simplex2(seed + 71);
  const g = new THREE.SphereGeometry(1, detail * 2, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  const cuts = Array.from({ length: 16 }, (_, i) => {
    const a = n.noise(i * 7.3, 1.7) * 6.3, y = n.noise(i * 3.1, 9.2);
    return { d: new THREE.Vector3(Math.cos(a), y, Math.sin(a)).normalize(), r: 0.66 + Math.abs(n2.noise(i * 5.7, 2)) * 0.26 };
  });
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    if (Math.hypot(v.x, v.z) < 1e-4) { v.x = 0; v.z = 0; }
    let r = 1 + n.noise(v.x * 1.2 + v.y, v.z * 1.2 - v.y) * 0.16;
    for (const c of cuts) { const k = v.dot(c.d); if (k > 0.05) r = Math.min(r, c.r / k); } // planes sliced off
    r += n2.noise(v.x * 3 + v.y * 2, v.z * 3 + v.y * 3) * 0.045 - Math.abs(n.noise(v.x * 6 - v.y * 5, v.z * 6 + v.y * 4)) * 0.035; // chips and clefts
    p.setXYZ(i, v.x * r, v.y * r * 0.85, v.z * r);
  }
  g.computeVertexNormals();
  // close the seam: the first and last column are the same points
  const N = g.attributes.normal, row = detail * 2 + 1, a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let y = 0; y <= detail; y++) {
    const i = y * row, j = i + row - 1;
    a.fromBufferAttribute(N, i).add(b.fromBufferAttribute(N, j)).normalize();
    N.setXYZ(i, a.x, a.y, a.z); N.setXYZ(j, a.x, a.y, a.z);
  }
  return g;
}

// ---------- water ----------
// Rippled water. With `mirror`, the scene is rendered from below the surface and reflected
// (only while the water is on screen); otherwise the
// sky comes from the environment map. Returns { material, ripple, mirror }.
export function waterMaterial({ deep = [0.010, 0.020, 0.017], shallow = [0.035, 0.05, 0.036], ripple = 0.018, mirror = false } = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.12, metalness: 0 });
  const p = positionWorld.xz, t = time, amp = uniform(1);
  const wave = (x, z, k, s) => cos(p.x.mul(x).add(p.y.mul(z)).add(t.mul(s))).mul(k);
  // slope: a few travelling ripples broken up by drifting noise
  const q = p.mul(0.9).add(vec2(t.mul(0.12), t.mul(-0.09)));
  const nx = mx_noise_float(vec3(q, t.mul(0.22))), nz = mx_noise_float(vec3(q.add(31.7), t.mul(0.22)));
  const fx = mx_noise_float(vec3(p.mul(4.3), t.mul(0.6))), fz = mx_noise_float(vec3(p.mul(4.3).add(9.1), t.mul(0.6)));
  const k = amp.mul(ripple);
  const dx = wave(1.3, 0, 1.3, 0.9).add(wave(3.1, 3.1, 0.9, 1.8)).add(nx.mul(1.1)).add(fx.mul(1.5)).mul(k);
  const dz = wave(0, 1.7, 1.7, -0.7).add(wave(3.1, 3.1, 0.9, 1.8)).add(nz.mul(1.1)).add(fz.mul(1.5)).mul(k);
  const n = normalize(vec3(dx.negate(), 1, dz.negate()));
  m.normalNode = transformNormalToView(n);
  const V = normalize(cameraPosition.sub(positionWorld));
  const fres = pow(float(1).sub(max(dot(n, V), 0.0)), 4.0).mul(0.9).add(0.03);
  const body = mix(vec3(...deep), vec3(...shallow), smoothstep(0.5, 0.0, V.y));
  let R = null;
  if (mirror) {
    R = reflector({ resolutionScale: 0.5, bounces: false });
    R.target.rotateX(-Math.PI / 2);
    R.uvNode = R.uvNode.add(vec2(dx, dz).mul(1.0));
    m.envMapIntensity = 0;
    m.colorNode = body.mul(float(1).sub(fres));
    m.emissiveNode = R.rgb.mul(fres).mul(0.75);
  } else m.colorNode = body;
  return { material: m, ripple: amp, mirror: R };
}
