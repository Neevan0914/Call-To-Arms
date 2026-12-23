import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { positionGeometry, vec2, vec3, float, mix, smoothstep, abs, max, exp, materialColor, materialRoughness, texture, mx_noise_float } from 'three/tsl';
import { bakedMeshes } from '../core/assets.js';
import { BONE_NAMES } from './humanoid.js';

// Runtime auto-rigging for the static soldier models.
// The models arrive without a skeleton, so each vertex is skinned to the game's procedural
// skeleton (the one the animation code already drives) in the models' bind pose:
//  - primary bone = nearest bone capsule among the bones allowed for that material
//    (so e.g. sleeves never stick to the torso and puttees never follow a hand)
//  - smooth blending only with bones adjacent to the primary (elbows, knees, shoulders)
// The result is shared geometry; every soldier gets SkinnedMeshes bound to its own bones.

const TORSO = ['hips', 'spine', 'chest'];
const LEGS = ['thL', 'knL', 'ftL', 'thR', 'knR', 'ftR'];
const ALLOW = {
  tunic: ['hips', 'spine', 'chest', 'neck', 'shL', 'elL', 'shR', 'elR'],
  trousers: ['hips', 'spine', 'thL', 'knL', 'thR', 'knR'],
  puttee: LEGS, boot: LEGS, sole: LEGS,
  skin: ['head', 'neck', 'chest', 'elL', 'handL', 'elR', 'handR'],
  hair: ['head', 'neck'], eye: ['head'], iris: ['head'], helmet: ['head'],
  leather: [...TORSO, 'neck', 'head'], steel: [...TORSO, 'neck', 'head'], brass: [...TORSO, 'neck', 'head'],
  canvas: TORSO, blanket: TORSO, wood: TORSO,
};
const ADJ = {
  hips: ['spine', 'thL', 'thR'], spine: ['hips', 'chest'], chest: ['spine', 'neck', 'shL', 'shR'], neck: ['chest', 'head'], head: ['neck'],
  shL: ['chest', 'elL'], elL: ['shL', 'handL'], handL: ['elL'], shR: ['chest', 'elR'], elR: ['shR', 'handR'], handR: ['elR'],
  thL: ['hips', 'knL'], knL: ['thL', 'ftL'], ftL: ['knL'], thR: ['hips', 'knR'], knR: ['thR', 'ftR'], ftR: ['knR'],
};
const RADIUS = { neck: 0.06, head: 0.1, shL: 0.06, elL: 0.05, handL: 0.04, shR: 0.06, elR: 0.05, handR: 0.04, thL: 0.085, knL: 0.06, ftL: 0.05, thR: 0.085, knR: 0.06, ftR: 0.05 };
const SIGMA = 0.028;

const PLAIN_METAL = /steel|brass/i;
const HELMET = /helmet/i;

function segDist(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = a.x + abx * t, cy = a.y + aby * t, cz = a.z + abz * t;
  return { d: Math.hypot(p.x - cx, p.y - cy, p.z - cz), cx, cy, cz };
}

// Split an indexed geometry into triangles below / above a height (any vertex above -> high).
function splitByHeight(g, y) {
  if (!g.index) return [g, null];
  const I = g.index.array, P = g.attributes.position;
  const lo = [], hi = [];
  for (let t = 0; t < I.length; t += 3) {
    const up = P.getY(I[t]) > y && P.getY(I[t + 1]) > y && P.getY(I[t + 2]) > y;
    (up ? hi : lo).push(I[t], I[t + 1], I[t + 2]);
  }
  const mk = (list) => { if (!list.length) return null; const c = g.clone(); c.setIndex(list); return c; };
  return [mk(lo), mk(hi)];
}

// Build the shared skinned geometry for one soldier model (+ its LOD).
// `H` is a Humanoid instance used only for its bind-pose bones.
export function buildSoldierTemplate(lodScenes, H) {
  H.root.position.set(0, 0, 0);
  H.root.rotation.set(0, 0, 0);
  H.setBindPose();
  H.root.updateMatrixWorld(true);
  const bones = BONE_NAMES.map((n) => H[n]);
  const boneInverses = bones.map((b) => b.matrixWorld.clone().invert());
  const wp = (b) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
  const P = {}; BONE_NAMES.forEach((n) => { P[n] = wp(H[n]); });
  const handTip = (n) => { const d = new THREE.Vector3(0, -1, 0).transformDirection(H[n].matrixWorld); return P[n].clone().addScaledVector(d, 0.12); };
  const SEG = {
    hips: [P.hips.clone().add(new THREE.Vector3(0, -0.06, 0)), P.spine],
    spine: [P.spine, P.chest],
    chest: [P.chest, P.neck],
    neck: [P.neck, P.head.clone().add(new THREE.Vector3(0, -0.07, 0.02))],
    head: [P.head.clone().add(new THREE.Vector3(0, -0.07, 0.02)), P.head.clone().add(new THREE.Vector3(0, 0.1, 0))],
    shL: [P.shL, P.elL], elL: [P.elL, P.handL], handL: [P.handL, handTip('handL')],
    shR: [P.shR, P.elR], elR: [P.elR, P.handR], handR: [P.handR, handTip('handR')],
    thL: [P.thL, P.knL], knL: [P.knL, P.ftL], ftL: [P.ftL, P.ftL.clone().add(new THREE.Vector3(0, -0.05, 0.16))],
    thR: [P.thR, P.knR], knR: [P.knR, P.ftR], ftR: [P.ftR, P.ftR.clone().add(new THREE.Vector3(0, -0.05, 0.16))],
  };
  const boneIndex = Object.fromEntries(BONE_NAMES.map((n, i) => [n, i]));
  const tmp = new THREE.Vector3();

  // signed distance to a bone "capsule"; the torso is elliptical (wide, shallow)
  const score = (name, p) => {
    const [a, b] = SEG[name];
    const r = segDist(p, a, b);
    if (name === 'hips' || name === 'spine' || name === 'chest') {
      const dx = (p.x - r.cx) / 0.19, dz = (p.z - r.cz - 0.005) / 0.115, dy = (p.y - r.cy) / 0.115;
      return (Math.sqrt(dx * dx + dy * dy + dz * dz) - 1) * 0.115;
    }
    return r.d - RADIUS[name];
  };

  const lods = lodScenes.map((sceneRoot) => {
    const meshes = bakedMeshes(sceneRoot);
    const groups = { plain: [], metal: [], helmet: [] };
    const textured = [];
    for (const m of meshes) {
      const matName = (m.material.name || m.name).toLowerCase();
      const key = Object.keys(ALLOW).find((k) => matName.includes(k));
      const allowed = key ? ALLOW[key] : BONE_NAMES;
      const g = m.geometry;
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      const pos = g.attributes.position;
      const n = pos.count;
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        tmp.fromBufferAttribute(pos, i);
        let best = allowed[0], bd = Infinity;
        for (const b of allowed) { const d = score(b, tmp); if (d < bd) { bd = d; best = b; } }
        const cand = [[best, 1]];
        for (const nb of ADJ[best]) {
          if (!allowed.includes(nb)) continue;
          const w = Math.exp(-(score(nb, tmp) - bd) / SIGMA);
          if (w > 0.04) cand.push([nb, w]);
        }
        cand.sort((x, y) => y[1] - x[1]);
        const c4 = cand.slice(0, 4);
        const tot = c4.reduce((s, x) => s + x[1], 0);
        c4.forEach(([b, w], k) => { si[i * 4 + k] = boneIndex[b]; sw[i * 4 + k] = w / tot; });
      }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      const mat = m.material;
      if (mat.map) {
        // the helmet's chin strap is textured leather: it belongs to the helmet too
        if (key === 'leather') {
          const [low, high] = splitByHeight(g, 1.47);
          if (high) { textured.push({ geometry: high, material: mat, key: 'helmet' }); textured.push({ geometry: low, material: mat, key }); continue; }
        }
        textured.push({ geometry: g, material: mat, key: key || 'other' });
        continue;
      }
      // untextured: bake the material color into vertex colors so they can be merged
      const col = mat.color || new THREE.Color(1, 1, 1);
      const ca = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { ca[i * 3] = col.r; ca[i * 3 + 1] = col.g; ca[i * 3 + 2] = col.b; }
      if (key === 'eye' || key === 'iris') shapeEye(pos, ca, key);
      g.setAttribute('color', new THREE.BufferAttribute(ca, 3));
      if (HELMET.test(matName)) { groups.helmet.push(g); continue; }
      // the helmet's chin strap/fittings live in leather/steel: move anything around the
      // head into the helmet part so it hides together with the helmet
      const [low, high] = /leather|steel|brass/.test(matName) ? splitByHeight(g, 1.5) : [g, null];
      if (high) groups.helmet.push(high);
      if (low) (PLAIN_METAL.test(matName) ? groups.metal : groups.plain).push(low);
    }
    const parts = textured.map((t) => ({ geometry: t.geometry, material: CLOTH.test(t.key) ? clothify(t.material) : t.key === 'skin' ? facePaint(t.material) : t.material, key: t.key }));
    const plainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 });
    const metalMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.75 });
    const helmetMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
    if (groups.plain.length) parts.push({ geometry: mergeGeometries(groups.plain), material: plainMat, key: 'plain' });
    if (groups.metal.length) parts.push({ geometry: mergeGeometries(groups.metal), material: metalMat, key: 'metal' });
    if (groups.helmet.length) parts.push({ geometry: mergeGeometries(groups.helmet), material: helmetMat, key: 'helmet' });
    return parts;
  });
  H.root.updateMatrixWorld(true);
  return { lods, boneInverses, materialCache: new Map() };
}

// Faction tints applied to the uniform's textured cloth.
const TINTS = {
  velmora: null,
  officer: new THREE.Color(0.86, 0.86, 0.8),
  kharzan: new THREE.Color(0.8, 0.92, 1.55),
  kharzanCoat: new THREE.Color(0.72, 0.82, 1.4),
  ghost: new THREE.Color(0.58, 0.66, 0.68), // weathered charcoal, sun-faded
  bandit: new THREE.Color(1.3, 0.92, 0.62),
};
const CLOTH = /tunic|trousers/;

// Wool and canvas: a soft sheen at grazing angles (fabric reads as fabric, not plastic).
const _cloth = new Map();
function clothify(m) {
  if (_cloth.has(m)) return _cloth.get(m);
  const p = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(p, m);
  p.sheen = 0.35;
  p.sheenRoughness = 0.85;
  p.sheenColor = new THREE.Color(0.3, 0.3, 0.27);
  p.roughness = Math.max(p.roughness, 0.8);
  p.name = m.name;
  _cloth.set(m, p);
  return p;
}

// The models' eyes are bare spheres, which stare. Flatten them, dull the whites, and colour
// the top and bottom as eyelids. (Bind-pose metres: both models share one head.)
const EYE = { x: 0.031, y: 1.658, z: 0.072 }, LID = [0.13, 0.055, 0.032];
function shapeEye(pos, col, key) {
  for (let i = 0; i < pos.count; i++) {
    const dx = Math.abs(pos.getX(i)) - EYE.x, dy = pos.getY(i) - EYE.y;
    const set = (r, g, b) => { col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b; };
    if (key === 'eye') {
      const lid = dy > 0.0027 - dx * dx * 18 || dy < -0.0052 + dx * dx * 16;
      if (lid) set(...LID); else set(0.36, 0.33, 0.29);
      // lids sit a hair proud of the eyeball
      pos.setXYZ(i, pos.getX(i), EYE.y + dy * 0.86, pos.getZ(i) - 0.0022 + (lid ? 0.0009 : 0));
    } else {
      const r = Math.hypot(dx, dy);
      if (r < 0.0026) set(0.004, 0.003, 0.003); else set(0.075, 0.045, 0.024);
      if (dy > 0.0027) set(...LID.map((v) => v * 0.55)); // lashes' shadow
      pos.setXYZ(i, pos.getX(i), EYE.y + dy * 0.86, pos.getZ(i) - 0.0022);
    }
  }
}

// Features painted on the bare skin model in bind-pose space: hairline, brows, lips,
// stubble, colour in the cheeks and nose, shaded eye sockets.
const _faces = new Map();
function facePaint(m) {
  if (_faces.has(m)) return _faces.get(m);
  const n = new THREE.MeshStandardNodeMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(n, m);
  n.name = m.name;
  const P = positionGeometry, ax = abs(P.x), front = smoothstep(0.02, 0.05, P.z), head = smoothstep(1.49, 1.51, P.y);
  const blob = (x, y, rx, ry) => { const d = vec2(ax.sub(x).div(rx), P.y.sub(y).div(ry)); return exp(d.dot(d).negate()); };
  const grit = mx_noise_float(P.mul(vec3(900, 260, 900))), soft = mx_noise_float(P.mul(70));
  let c = texture(m.map).rgb.mul(materialColor).mul(soft.mul(0.12).add(1));
  const f = front.mul(head);
  c = c.mul(mix(vec3(1), vec3(1.16, 0.82, 0.78), blob(0.042, 1.622, 0.022, 0.016).add(blob(0, 1.625, 0.014, 0.012)).mul(f).mul(0.7)));
  c = c.mul(float(1).sub(blob(0.031, 1.663, 0.019, 0.012).mul(f).mul(0.42)));                                    // sockets
  c = c.mul(mix(vec3(1), vec3(0.62, 0.66, 0.7), smoothstep(1.605, 1.575, P.y).mul(f).mul(grit.mul(0.35).add(0.6)))); // stubble
  const lipW = smoothstep(0.026, 0.018, ax), lip = lipW.mul(exp(P.y.sub(1.583).div(0.0058).pow(2).negate())).mul(f);
  c = mix(c, vec3(0.23, 0.075, 0.055), lip.mul(0.75));
  c = c.mul(float(1).sub(lipW.mul(exp(P.y.sub(ax.mul(0.06)).sub(1.5835).div(0.0013).pow(2).negate())).mul(f).mul(0.8))); // where the lips meet
  const hair = vec3(0.022, 0.013, 0.008).mul(grit.mul(0.5).add(1));
  const browY = P.y.sub(1.6765).add(ax.sub(0.034).mul(ax.sub(0.034)).mul(9));
  const brow = smoothstep(0.012, 0.017, ax).mul(smoothstep(0.052, 0.044, ax)).mul(smoothstep(0.0042, 0.0018, abs(browY))).mul(f);
  c = mix(c, hair, brow.mul(grit.mul(0.3).add(0.8)));
  // a real hairline: dips at the temples, ragged edge
  const line = float(1.712).sub(ax.mul(ax).mul(6.5)).add(grit.mul(0.0035)).add(soft.mul(0.003));
  const h = max(smoothstep(-0.0015, 0.0025, P.y.sub(line)), smoothstep(0.055, 0.062, ax).mul(smoothstep(1.63, 1.64, P.y)).mul(smoothstep(0.045, 0.035, P.z))).mul(head);
  n.colorNode = mix(c, hair, h);
  n.roughnessNode = mix(materialRoughness.mul(0.8).add(soft.mul(0.08)), float(0.7), h);
  _faces.set(m, n);
  return n;
}

export function materialFor(template, part, tintKey) {
  const tint = TINTS[tintKey];
  if (!tint || !CLOTH.test(part.key)) return part.material;
  const k = part.key + '|' + tintKey;
  let m = template.materialCache.get(k);
  if (!m) {
    m = part.material.clone();
    m.color.multiply(tint);
    template.materialCache.set(k, m);
  }
  return m;
}
