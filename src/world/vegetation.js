import * as THREE from 'three';
import {
  uniform, attribute, texture, textureLoad, float, vec2, vec3, vec4, ivec2, sin, cos, pow, max, min, dot, normalize, mix, clamp,
  floor, fract, mod, length, step, smoothstep, abs, varying, positionLocal, positionGeometry, positionWorld, cameraPosition,
  diffuseColor, transformNormalToView,
} from 'three/tsl';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, Simplex2 } from '../core/noise.js';
import { WORLD_SIZE, SEG, FORT, SPAWN, BOUND } from './terrain.js';
import { TreeSystem, SPECIES } from './trees.js';
import { bakedMeshes } from '../core/assets.js';
import { surface } from './surfaces.js';

const TILE = 100;

function colorize(g, color) {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function prep(g) {
  let x = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(x.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) x.deleteAttribute(k);
  if (!x.attributes.uv) x.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(x.attributes.position.count * 2), 2));
  return x;
}

function merge(list) { return mergeGeometries(list.map(prep), false); }

// ------- tree geometry builders -------
function pineGeometry(seed, lod = 0) {
  const rnd = mulberry32(seed);
  const noise = new Simplex2(seed);
  const trunk = new THREE.CylinderGeometry(0.16, 0.34, 12, lod ? 5 : 8, lod ? 2 : 6, true);
  trunk.translate(0, 6, 0);
  // root flare
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    const f = 1 + Math.max(0, 1 - y / 1.2) * 0.45;
    tp.setX(i, tp.getX(i) * f); tp.setZ(i, tp.getZ(i) * f);
  }
  trunk.computeVertexNormals();

  const parts = [];
  const layers = lod ? 6 : 9;
  for (let l = 0; l < layers; l++) {
    const t = l / (layers - 1);
    const r = 3.2 * Math.pow(1 - t, 1.1) + 0.55;
    const h = 2.7 - t * 0.9;
    const y = 3.2 + t * 10.2;
    const radial = lod ? 10 : 22;
    const cone = new THREE.ConeGeometry(r, h, radial, lod ? 2 : 5, true);
    const p = cone.attributes.position;
    const col = new Float32Array(p.count * 3);
    const twist = rnd() * 6.28;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), yy = p.getY(i), z = p.getZ(i);
      const ang = Math.atan2(z, x) + twist;
      const rim = (0.5 - yy / h); // 1 at bottom rim
      // branch tips: spiky lobes around the rim + irregular noise
      const lobes = Math.pow(Math.abs(Math.sin(ang * 4.5 + l)), 3) * 0.32 * rim;
      const wob = 1 + noise.noise(Math.cos(ang) * 2.2 + l * 3, Math.sin(ang) * 2.2) * 0.22 + lobes - 0.1 * rim;
      x *= wob; z *= wob;
      yy -= rim * rim * (0.7 + lobes * 1.8) * (0.6 + rnd() * 0.5); // drooping tips
      p.setXYZ(i, x, yy + y, z);
      const n = noise.noise(x * 1.7 + l, z * 1.7 + yy);
      const shade = 0.5 + (1 - rim) * 0.08 + rim * 0.38 + lobes * 0.6 + n * 0.12;
      const warm = rnd() * 0.15;
      col[i * 3] = (0.06 + warm * 0.05) * shade; col[i * 3 + 1] = 0.15 * shade; col[i * 3 + 2] = 0.075 * shade;
    }
    cone.setAttribute('color', new THREE.BufferAttribute(col, 3));
    cone.computeVertexNormals();
    const nn = cone.attributes.normal;
    for (let i = 0; i < nn.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const v = new THREE.Vector3(x, 0.9, z).normalize();
      const n0 = new THREE.Vector3(nn.getX(i), nn.getY(i), nn.getZ(i)).lerp(v, 0.55).normalize();
      nn.setXYZ(i, n0.x, n0.y, n0.z);
    }
    parts.push(cone);
  }
  return { trunk: prep(colorize(trunk, 0xffffff)), foliage: merge(parts), height: 14, trunkR: 0.34 };
}

function broadleafGeometry(seed, lod = 0) {
  const rnd = mulberry32(seed);
  const noise = new Simplex2(seed + 3);
  const tparts = [];
  const trunk = new THREE.CylinderGeometry(0.22, 0.42, 7, 8, 4, true);
  trunk.translate(0, 3.5, 0);
  tparts.push(colorize(trunk, 0xffffff));
  const branches = [];
  for (let i = 0; i < 4; i++) {
    const b = new THREE.CylinderGeometry(0.07, 0.15, 3.6, 6, 1, true);
    b.translate(0, 1.8, 0);
    const a = (i / 4) * Math.PI * 2 + rnd();
    b.rotateZ(0.7 + rnd() * 0.3);
    b.rotateY(a);
    b.translate(0, 4.8 + rnd() * 1.6, 0);
    branches.push(colorize(b, 0xffffff));
    tparts.push(branches[branches.length - 1]);
  }
  const leaves = [];
  const blobs = 9;
  for (let i = 0; i < blobs; i++) {
    const r = 1.7 + rnd() * 1.4;
    let s = new THREE.IcosahedronGeometry(r, lod ? 1 : 2);
    s.deleteAttribute('uv'); s.deleteAttribute('normal'); s = mergeVertices(s);
    const p = s.attributes.position;
    const a = rnd() * Math.PI * 2, d = i === 0 ? 0 : 1.5 + rnd() * 1.8;
    const cx = Math.cos(a) * d, cz = Math.sin(a) * d, cy = 8.0 + rnd() * 2.8 - d * 0.3;
    const col = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const n = 1 + noise.noise(x * 0.9 + i * 7, y * 0.9 + z * 0.7) * 0.25;
      p.setXYZ(k, x * n + cx, y * n * 0.82 + cy, z * n + cz);
      const shade = 0.6 + (y / r) * 0.25 + (rnd() - 0.5) * 0.14;
      col[k * 3] = 0.12 * shade; col[k * 3 + 1] = 0.2 * shade; col[k * 3 + 2] = 0.06 * shade;
    }
    s.setAttribute('color', new THREE.BufferAttribute(col, 3));
    s.computeVertexNormals();
    const nn = s.attributes.normal;
    for (let k = 0; k < nn.count; k++) {
      const v = new THREE.Vector3(p.getX(k) - 0, p.getY(k) - 8.5, p.getZ(k)).normalize();
      const n0 = new THREE.Vector3(nn.getX(k), nn.getY(k), nn.getZ(k)).lerp(v, 0.55).normalize();
      nn.setXYZ(k, n0.x, n0.y, n0.z);
    }
    leaves.push(s);
  }
  return { trunk: merge(tparts), foliage: merge(leaves), height: 11, trunkR: 0.42 };
}

function bushGeometry(seed) {
  const rnd = mulberry32(seed);
  const noise = new Simplex2(seed);
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const r = 0.45 + rnd() * 0.35;
    let s = new THREE.IcosahedronGeometry(r, 1);
    s.deleteAttribute('uv'); s.deleteAttribute('normal'); s = mergeVertices(s);
    const p = s.attributes.position;
    const cx = (rnd() - 0.5) * 0.9, cz = (rnd() - 0.5) * 0.9, cy = r * 0.7;
    const col = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const n = 1 + noise.noise(x * 3 + i, z * 3 + y) * 0.25;
      p.setXYZ(k, x * n + cx, y * n * 0.8 + cy, z * n + cz);
      const shade = 0.55 + (y / r) * 0.3;
      col[k * 3] = 0.11 * shade; col[k * 3 + 1] = 0.19 * shade; col[k * 3 + 2] = 0.06 * shade;
    }
    s.setAttribute('color', new THREE.BufferAttribute(col, 3));
    s.computeVertexNormals();
    parts.push(s);
  }
  return merge(parts);
}

function fernGeometry(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  const fronds = 9;
  for (let f = 0; f < fronds; f++) {
    const len = 0.7 + rnd() * 0.5;
    const segs = 6;
    const pos = [], col = [], idx = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = Math.sin(t * Math.PI) * 0.16 * len;
      const y = Math.sin(t * Math.PI * 0.75) * 0.55 * len;
      const z = t * len;
      pos.push(-w, y, z, w, y, z, 0, y + 0.03, z);
      const sh = 0.6 + t * 0.4;
      for (let k = 0; k < 3; k++) col.push(0.09 * sh, 0.2 * sh, 0.05 * sh);
      if (s < segs) {
        const b = s * 3;
        idx.push(b, b + 3, b + 2, b + 2, b + 3, b + 5, b + 2, b + 5, b + 1, b + 1, b + 5, b + 4);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.rotateY((f / fronds) * Math.PI * 2 + rnd() * 0.4);
    g.computeVertexNormals();
    parts.push(g);
  }
  const m = merge(parts);
  // up-facing normals to avoid harsh lighting on thin fronds
  const n = m.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.3, 0.95, n.getZ(i) * 0.3);
  return m;
}

function rockGeometry(seed) {
  const noise = new Simplex2(seed);
  let g = new THREE.IcosahedronGeometry(1, 3);
  g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + noise.noise(x * 1.3, y * 1.3 + z) * 0.28 + noise.noise(x * 4, z * 4 + y * 3) * 0.06;
    p.setXYZ(i, x * n, Math.max(-0.4, y * n * 0.62), z * n);
    uv[i * 2] = (x + z * 0.7) * 0.6; uv[i * 2 + 1] = y * 0.6;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function twigGeometry(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  const main = new THREE.CylinderGeometry(0.018, 0.035, 1, 5, 1);
  main.rotateZ(Math.PI / 2);
  parts.push(main);
  for (let i = 0; i < 3; i++) {
    const b = new THREE.CylinderGeometry(0.008, 0.016, 0.3 + rnd() * 0.25, 4, 1);
    b.translate(0, 0.15, 0);
    b.rotateZ(Math.PI / 2 - 0.6 - rnd() * 0.4);
    b.rotateY((rnd() - 0.5) * 1.2);
    b.translate(-0.35 + i * 0.3, 0, 0);
    parts.push(b);
  }
  return merge(parts.map((g) => colorize(g, 0xffffff)));
}

function mushroomGeometry(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const h = 0.05 + rnd() * 0.07, r = 0.03 + rnd() * 0.035;
    const ox = (rnd() - 0.5) * 0.18, oz = (rnd() - 0.5) * 0.18;
    const stem = new THREE.CylinderGeometry(r * 0.28, r * 0.35, h, 6);
    stem.translate(ox, h / 2, oz);
    parts.push(colorize(stem, 0xd9cdb0));
    const cap = new THREE.SphereGeometry(r, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.scale(1, 0.6, 1);
    cap.translate(ox, h, oz);
    parts.push(colorize(cap, i === 0 ? 0x8a3a1c : 0xa0682e));
  }
  return merge(parts);
}

function flowerGeometry(seed) {
  const rnd = mulberry32(seed);
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const h = 0.16 + rnd() * 0.2;
    const ox = (rnd() - 0.5) * 0.25, oz = (rnd() - 0.5) * 0.25;
    const stem = new THREE.CylinderGeometry(0.004, 0.006, h, 3);
    stem.translate(ox, h / 2, oz);
    parts.push(colorize(stem, 0x3a6a24));
    const petals = new THREE.CircleGeometry(0.032 + rnd() * 0.02, 6);
    petals.rotateX(-Math.PI / 2 + (rnd() - 0.5) * 0.6);
    petals.translate(ox, h, oz);
    parts.push(colorize(petals, 0xffffff));
    const eye = new THREE.CircleGeometry(0.01, 5);
    eye.rotateX(-Math.PI / 2);
    eye.translate(ox, h + 0.003, oz);
    parts.push(colorize(eye, 0xe0b030));
  }
  return merge(parts);
}

function pebbleGeometry() {
  let g = new THREE.IcosahedronGeometry(1, 1);
  g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  const n = new Simplex2(9);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + n.noise(x * 2 + y, z * 2) * 0.25;
    p.setXYZ(i, x * k, y * k * 0.55, z * k);
    uv[i * 2] = x * 0.3; uv[i * 2 + 1] = z * 0.3;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// Shared sun uniforms for subsurface-style translucency (leaves glow when backlit).
export const SUN_UNIFORMS = {
  uSunDir: uniform(new THREE.Vector3(0, 1, 0)),
  uSunCol: uniform(new THREE.Color(1.0, 0.82, 0.55).multiplyScalar(2.2)),
};

// Light through leaves: strong when looking toward the sun through the foliage, plus a
// little wrap so canopies never go flat black on the shadow side.
const translucency = (transl, k = 5) => {
  const viewDir = normalize(positionWorld.sub(cameraPosition));
  const back = pow(max(dot(viewDir, SUN_UNIFORMS.uSunDir), 0.0), k);
  return diffuseColor.rgb.mul(SUN_UNIFORMS.uSunCol).mul(back.mul(transl).add(0.04));
};

// Adds wind sway + backlit translucency to an (instanced) foliage material.
export function windify(mat, uniforms, strength = 0.12, heightRef = 12, transl = 0.5) {
  const t = uniforms.uTime;
  // positionLocal already includes the instance transform here; positionGeometry is the raw model
  const wp = positionLocal;
  const hh = max(positionGeometry.y, 0.0).div(heightRef);
  const k = hh.mul(hh).mul(heightRef);
  const gust = sin(t.mul(0.35).add(wp.x.mul(0.013)).add(wp.z.mul(0.011))).mul(0.35).add(0.85);
  const sw = sin(t.mul(1.1).add(wp.x.mul(0.07)).add(wp.z.mul(0.05))).mul(0.6)
    .add(sin(t.mul(2.3).add(wp.x.mul(0.31)).add(positionGeometry.y.mul(0.4))).mul(0.25)).mul(gust);
  const flutter = sin(t.mul(7.0).add(wp.x.mul(2.1)).add(wp.y.mul(1.7)).add(wp.z.mul(1.9))).mul(0.012).mul(hh);
  mat.positionNode = wp.add(vec3(
    sw.mul(strength).mul(k).add(flutter),
    flutter.mul(0.5),
    cos(t.mul(1.3).add(wp.z.mul(0.06))).mul(strength * 0.5).mul(k).add(flutter),
  ));
  mat.emissiveNode = translucency(transl);
  mat.needsUpdate = true;
}

export class Vegetation {
  constructor(scene, terrain, physics, T, quality, assets = {}, renderer = null, sunDir = null) {
    this.scene = scene;
    this.terrain = terrain;
    this.uniforms = { uTime: uniform(0) };
    this.tiles = [];
    const rnd = mulberry32(1234);

    let barkMat;
    if (T.surfaces) barkMat = surface(T.surfaces.bark, { tone: 0xc9bba6, repeat: [1.5, 2.5], moss: 0.7 });
    else {
      barkMat = new THREE.MeshStandardMaterial({ map: T.bark, normalMap: T.barkN, roughness: 0.95, color: 0xb8a690 });
      barkMat.map.repeat.set(2, 3); barkMat.normalMap.repeat.set(2, 3);
    }
    const pineMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    const bushMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const fernMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    windify(pineMat, this.uniforms, 0.012, 14, 0.45);
    windify(leafMat, this.uniforms, 0.016, 11, 0.6);
    windify(fernMat, this.uniforms, 0.06, 0.8, 0.7);
    windify(bushMat, this.uniforms, 0.03, 1.5, 0.5);
    const rockMat = new THREE.MeshStandardMaterial({ map: T.rock, normalMap: T.rockN, roughness: 0.92, color: 0xc8c4bc });

    const pine = pineGeometry(11);
    const oak = broadleafGeometry(21);
    const pineFar = pineGeometry(11, 1);
    const oakFar = broadleafGeometry(21, 1);
    const twig = twigGeometry(61), mush = mushroomGeometry(71), flower = flowerGeometry(81), pebble = pebbleGeometry();
    const plainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    const flowerMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
    windify(flowerMat, this.uniforms, 0.08, 0.4, 0.6);
    const bush = bushGeometry(31);
    const fern = fernGeometry(41);
    const rock = rockGeometry(51);
    const logGeo = new THREE.CylinderGeometry(0.32, 0.38, 1, 9, 1);
    logGeo.rotateZ(Math.PI / 2);
    const stumpGeo = new THREE.CylinderGeometry(0.35, 0.48, 0.7, 9);
    stumpGeo.translate(0, 0.3, 0);

    const density = quality === 'low' ? 0.6 : quality === 'medium' ? 0.8 : 1;
    // Undergrowth models from the asset pack: { kind: [variant parts...] } (null -> procedural)
    const propModels = {};
    const FOLIAGE = /leaf|fern_/i;
    const prepProp = (keys, windH) => {
      const vars = keys.filter((k) => assets[k]).map((k) => bakedMeshes(assets[k]));
      if (!vars.length) return null;
      for (const parts of vars) for (const p of parts) {
        if (FOLIAGE.test(p.material.name) && !p.material.userData.windy) {
          p.material.userData.windy = true;
          p.material.side = THREE.DoubleSide;
          windify(p.material, this.uniforms, windH > 1.5 ? 0.03 : 0.06, windH, 0.6);
        }
      }
      return vars;
    };
    propModels.bush = prepProp(['bush_hazel', 'bush_berry'], 2.3);
    propModels.fern = prepProp(['fern_clump', 'fern_small'], 0.9);
    propModels.rock = prepProp(['rock_boulder', 'rock_slab', 'rock_cluster'], 0);
    // scale from the procedural stand-in's size to the model's
    const PROP_SCALE = { bush: 0.45, fern: 0.62, rock: 0.8 };
    const useModels = !!(assets.pine || assets.birch || assets.oak) && renderer;
    const treeList = [];
    // Placement on a jittered grid; dense in the playable corridor.
    const buckets = new Map(); // tileKey -> {pine:[], oak:[], bush:[], fern:[], rock:[], log:[], stump:[]}
    const tileOf = (x, z) => {
      const tx = Math.floor((x + WORLD_SIZE / 2) / TILE), tz = Math.floor((z + WORLD_SIZE / 2) / TILE);
      const k = tx * 100 + tz;
      let b = buckets.get(k);
      if (!b) { b = { tx, tz, pine: [], oak: [], bush: [], fern: [], rock: [], log: [], stump: [], twig: [], mush: [], flower: [], pebble: [] }; buckets.set(k, b); }
      return b;
    };
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
    const mat = (x, y, z, ry, sc, sx = sc, sz = sc, rx = 0, rz = 0) => {
      e.set(rx, ry, rz); q.setFromEuler(e); s.set(sx, sc, sz); p.set(x, y, z);
      return m4.compose(p, q, s).clone();
    };
    const half = WORLD_SIZE / 2 - 4;
    const step = 5.2;
    const inCorridor = (x, z) => {
      const pq = terrain.pathQuery(x, z);
      return Math.hypot(x - SPAWN.x, z - SPAWN.z) < 150 || pq.d < 90 || terrain.fortDist(x, z) < 130;
    };
    for (let gx = -half; gx < half; gx += step) {
      for (let gz = -half; gz < half; gz += step) {
        const corridor = inCorridor(gx, gz);
        if (!corridor && rnd() > (quality === 'high' ? 0.8 : 0.55)) continue;
        const x = gx + rnd() * step, z = gz + rnd() * step;
        const pq = terrain.pathQuery(x, z);
        const f = terrain.forestDensity(x, z, pq.d);
        const r = rnd();
        const b = tileOf(x, z);
        const y = terrain.getHeight(x, z);
        if (r < f * 0.82 * density && useModels) {
          // model forest: pine-dominated, with oak groves and birch along open edges
          const zone = terrain.noise.noise(x * 0.011 + 300, z * 0.011 - 200);
          const rr = rnd();
          let sp = zone > 0.3 ? (rr < 0.6 ? 'oak' : rr < 0.8 ? 'birch' : 'pine')
            : zone < -0.35 ? (rr < 0.55 ? 'birch' : 'pine')
            : (rr < 0.74 ? 'pine' : rr < 0.88 ? 'birch' : 'oak');
          if (f < 0.45 && rnd() < 0.35) sp = 'birch';
          if (!assets[sp]) sp = ['pine', 'birch', 'oak'].find((k) => assets[k]);
          const sc = sp === 'pine' ? 0.72 + rnd() * 0.55 : sp === 'birch' ? 0.8 + rnd() * 0.35 : 0.85 + rnd() * 0.4;
          treeList.push({ x, y: y - 0.1, z, ry: rnd() * 6.28, s: sc, species: sp, c: 0.82 + rnd() * 0.3 });
          physics.addCircle(x, z, SPECIES[sp].trunkR * sc, 12 * sc, 'wood');
        } else if (r < f * 0.82 * density) {
          const isPine = rnd() < 0.68;
          const sc = isPine ? 0.7 + rnd() * 0.75 : 0.75 + rnd() * 0.55;
          const geo = isPine ? pine : oak;
          b[isPine ? 'pine' : 'oak'].push({ m: mat(x, y - 0.15, z, rnd() * 6.28, sc, sc, sc, (rnd() - 0.5) * 0.06, (rnd() - 0.5) * 0.06), c: 0.8 + rnd() * 0.4 });
          physics.addCircle(x, z, geo.trunkR * sc * 0.95, geo.height * sc, 'wood');
        } else if (r < f * 0.82 * density + 0.05 && pq.d > 3.5 && terrain.fortDist(x, z) > FORT.half + 3) {
          // undergrowth near forest
          if (rnd() < 0.55) b.bush.push({ m: mat(x, y - 0.1, z, rnd() * 6.28, 0.8 + rnd() * 0.9), c: 0.8 + rnd() * 0.4 });
          else b.stump.push({ m: mat(x, y - 0.05, z, rnd() * 6.28, 0.7 + rnd() * 0.6), c: 1 });
        }
        // ferns / bushes in the forest understory
        if (corridor && f > 0.25 && pq.d > 3 && rnd() < (propModels.fern ? 0.35 : 0.75) * density) {
          for (let k = 0; k < (propModels.fern ? 1 : 2); k++) {
            const fx = x + (rnd() - 0.5) * step, fz = z + (rnd() - 0.5) * step;
            b.fern.push({ m: mat(fx, terrain.getHeight(fx, fz) - 0.05, fz, rnd() * 6.28, 0.7 + rnd() * 0.8), c: 0.75 + rnd() * 0.5 });
          }
        }
        // ground clutter (near the playable corridor only)
        if (corridor && pq.d > 2.2 && terrain.fortDist(x, z) > FORT.half + 2) {
          const put = (list, n, sc0, sc1, yo = 0, tilt = 0) => {
            for (let k = 0; k < n; k++) {
              const cx = x + (rnd() - 0.5) * step, cz = z + (rnd() - 0.5) * step;
              const sc = sc0 + rnd() * (sc1 - sc0);
              list.push({ m: mat(cx, terrain.getHeight(cx, cz) + yo * sc, cz, rnd() * 6.28, sc, sc, sc, (rnd() - 0.5) * tilt, (rnd() - 0.5) * tilt), c: 0.8 + rnd() * 0.4 });
            }
          };
          put(b.pebble, Math.floor(rnd() * 4 * density), 0.05, 0.22, 0.1, 0.5);
          if (f > 0.3 && rnd() < 0.45 * density) put(b.twig, 1, 0.6, 1.5, 0.03, 0.15);
          if (f > 0.45 && rnd() < 0.18) put(b.mush, 1, 0.8, 1.4);
          if (f < 0.35 && rnd() < 0.6 * density) {
            const n = 2 + Math.floor(rnd() * 5);
            const pal = [[0.95, 0.93, 0.85], [1.0, 0.8, 0.25], [0.7, 0.45, 0.9], [0.95, 0.45, 0.4]][Math.floor(rnd() * 4)];
            const start = b.flower.length;
            put(b.flower, n, 0.8, 1.4);
            for (let k = start; k < b.flower.length; k++) b.flower[k].col = pal;
          }
        }
        if (rnd() < 0.035 && pq.d > 4 && terrain.fortDist(x, z) > FORT.half + 4 && Math.hypot(x, z) > 8 && terrain.pondDist(x, z) > 1.6) {
          const sc = 0.35 + rnd() * rnd() * 2.4;
          b.rock.push({ m: mat(x, y - sc * 0.15, z, rnd() * 6.28, sc, sc * (0.8 + rnd() * 0.6), sc * (0.8 + rnd() * 0.5)), c: 0.85 + rnd() * 0.3 });
          if (sc > 0.7) physics.addCircle(x, z, sc * 0.85, sc * 0.6, 'stone');
        }
        if (corridor && f > 0.5 && rnd() < 0.02 && pq.d > 6) {
          const len = 4 + rnd() * 5, ry = rnd() * 6.28;
          b.log.push({ m: mat(x, y + 0.2, z, ry, 1, len, 1), c: 1 });
          for (let k = -1; k <= 1; k++) {
            const lx = x + Math.cos(ry) * k * len * 0.35, lz = z - Math.sin(ry) * k * len * 0.35;
            physics.addCircle(lx, lz, 0.45, 0.7, 'wood');
          }
        }
      }
    }

    const make = (geo, material, list, cast, recv = true) => {
      if (!list.length) return null;
      const im = new THREE.InstancedMesh(geo, material, list.length);
      const col = new THREE.Color();
      list.forEach((it, i) => {
        im.setMatrixAt(i, it.m);
        if (it.col) col.setRGB(it.col[0] * it.c, it.col[1] * it.c, it.col[2] * it.c); else col.setScalar(it.c);
        im.setColorAt(i, col);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = cast; im.receiveShadow = recv;
      im.computeBoundingSphere();
      return im;
    };

    // nothing grows out of the millpond
    for (const b of buckets.values()) for (const k of ['bush', 'stump', 'log', 'fern']) b[k] = b[k].filter(({ m }) => terrain.pondDist(m.elements[12], m.elements[14]) > 1.1);
    for (const b of buckets.values()) {
      const group = new THREE.Group();
      const near = [
        make(pine.trunk, barkMat, b.pine, true), make(pine.foliage, pineMat, b.pine, true),
        make(oak.trunk, barkMat, b.oak, true), make(oak.foliage, leafMat, b.oak, true),
      ].filter(Boolean);
      const far = [
        make(pineFar.trunk, barkMat, b.pine, true), make(pineFar.foliage, pineMat, b.pine, true),
        make(oakFar.trunk, barkMat, b.oak, true), make(oakFar.foliage, leafMat, b.oak, true),
      ].filter(Boolean);
      // instanced model props: split a tile's list between variants, one InstancedMesh per part
      const variants = (kind, list, cast) => {
        const vars = propModels[kind];
        if (!vars) return null;
        const out = [];
        const sc = new THREE.Vector3().setScalar(PROP_SCALE[kind]);
        vars.forEach((parts, vi) => {
          const sub = list.filter((it, i) => (Math.floor(it.m.elements[12] * 7.31 + it.m.elements[14] * 3.17) % vars.length + vars.length) % vars.length === vi)
            .map((it) => ({ ...it, m: it.m.clone().scale(sc) }));
          for (const p of parts) out.push(make(p.geometry, p.material, sub, cast));
        });
        return out;
      };
      const mid = [
        ...(variants('bush', b.bush, true) || [make(bush, bushMat, b.bush, true)]),
        ...(variants('rock', b.rock, true) || [make(rock, rockMat, b.rock, true)]),
        make(logGeo, barkMat, b.log, true), make(stumpGeo, barkMat, b.stump, true),
      ].filter(Boolean);
      const detail = [
        ...(variants('fern', b.fern, false) || [make(fern, fernMat, b.fern, false)]), make(twig, barkMat, b.twig, true), make(mush, plainMat, b.mush, false),
        make(flower, flowerMat, b.flower, false), make(pebble, rockMat, b.pebble, false),
      ].filter(Boolean);
      [...near, ...far, ...mid, ...detail].forEach((m) => group.add(m));
      // undergrowth shadows: only near enough to see, and not for moss and berries
      mid.forEach((m) => { m.userData.shadowDist = /moss|berry$/.test(m.material.name) ? 0 : /leaf/.test(m.material.name) ? 20 : 70; });
      far.forEach((m) => { m.visible = false; });
      const cx = -WORLD_SIZE / 2 + (b.tx + 0.5) * TILE, cz = -WORLD_SIZE / 2 + (b.tz + 0.5) * TILE;
      group.userData = { center: new THREE.Vector3(cx, terrain.getHeight(cx, cz), cz), near, far, mid, detail, lod: -1 };
      scene.add(group);
      this.tiles.push(group);
    }
    this.lodNear = quality === 'low' ? 110 : 160;
    this.drawDist = quality === 'low' ? 330 : 470;

    this.treeSystem = null;
    if (useModels && treeList.length) {
      this.treeSystem = new TreeSystem(scene, renderer, assets, treeList, { windify, uniforms: this.uniforms, quality, sunDir: sunDir || new THREE.Vector3(0, 1, 0) });
    }
    this.shafts = [];
    if (!new URLSearchParams(location.search).has('noshafts')) this._addLightShafts(T);
  }

  _addLightShafts(T) {
    // Soft volumetric-looking light shafts drifting through the canopy near the start.
    const mat = new THREE.MeshBasicMaterial({
      map: T.shaft, color: new THREE.Color(1.0, 0.85, 0.6).multiplyScalar(0.05), transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.shafts = [];
    const geo = new THREE.PlaneGeometry(3.5, 34);
    geo.translate(0, 17, 0);
    const rnd = mulberry32(77);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 17), THREE.MathUtils.degToRad(128));
    for (let i = 0; i < 26; i++) {
      const a = rnd() * Math.PI * 2, d = 6 + rnd() * 40;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, this.terrain.getHeight(x, z) - 1, z);
      // tilt toward the sun
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDir.clone().setY(Math.max(sunDir.y, 0.75)).normalize());
      m.scale.x = 0.6 + rnd() * 1.4;
      m.renderOrder = 2;
      this.scene.add(m);
      this.shafts.push(m);
    }
  }

  update(dt, camera) {
    this.uniforms.uTime.value += dt;
    if (this.treeSystem) this.treeSystem.update(camera);
    const cp = camera.position;
    for (const t of this.tiles) {
      const u = t.userData;
      // distance to the tile's footprint (not its center) so nearby tiles never pop
      const dx = Math.max(0, Math.abs(u.center.x - cp.x) - TILE / 2), dz = Math.max(0, Math.abs(u.center.z - cp.z) - TILE / 2);
      const d = Math.hypot(dx, dz);
      t.visible = d < this.drawDist;
      const lod = d < this.lodNear ? 0 : 1;
      if (lod !== u.lod) {
        u.lod = lod;
        u.near.forEach((m) => { m.visible = lod === 0; });
        u.far.forEach((m) => { m.visible = lod === 1; });
      }
      u.mid.forEach((m) => { m.visible = d < 220; m.castShadow = d < m.userData.shadowDist; });
      u.detail.forEach((m) => { m.visible = d < 90; });
    }
    for (const s of this.shafts) {
      // billboard around the shaft's own axis
      const dx = cp.x - s.position.x, dz = cp.z - s.position.z;
      s.rotation.y = Math.atan2(dx, dz);
    }
  }
}

// GPU grass that wraps around the camera. Heights/density come from a data texture.
// Curved, tapered blades grow in clumps; their colour comes from the grass ground texture
// under them (so the meadow and the terrain read as one surface), darker at the roots,
// sun-bleached at the tips, and they glow when backlit. Two rings share this class: fine
// blades around the camera, and (`far`) broad tufts that carry the meadow on to 90 m, so the
// field no longer stops in a line where the blades end.
export class Grass {
  constructor(scene, terrain, count, { ground = null, macro = null, far = false } = {}) {
    this.area = far ? 180 : 60;
    this.far = far;
    const segs = far ? 2 : 3, blades = far ? 3 : 2;
    const pos = [], uv = [], idx = [];
    // z holds the blade's number within its tuft
    for (let q = 0; q < blades; q++) for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const w = 0.5 * (1 - Math.pow(t, 1.6) * 0.97); // tapered to a point
      pos.push(-w, t, q, w, t, q);
      uv.push(0, t, 1, t);
      if (i < segs) { const b = (q * (segs + 1) + i) * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    }
    const base = new THREE.BufferGeometry();
    base.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    base.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    base.setIndex(idx);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes.position = base.attributes.position;
    g.attributes.uv = base.attributes.uv;
    this.maxCount = far ? 60000 : 180000;
    const off = new Float32Array(this.maxCount * 4);
    const rnd = mulberry32(far ? 98 : 99);
    for (let i = 0; i < this.maxCount; i++) {
      off[i * 4] = rnd() * this.area; off[i * 4 + 1] = rnd() * this.area;
      off[i * 4 + 2] = rnd(); off[i * 4 + 3] = rnd();
    }
    g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 4));
    g.instanceCount = Math.min(count, this.maxCount);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.geometry = g;

    const U = this.uniforms = {
      uTime: uniform(0), uCenter: uniform(new THREE.Vector3()), uPlayer: uniform(new THREE.Vector3(0, -999, 0)),
      uArea: uniform(this.area),
    };
    const hTex = terrain.dataTexture;
    const res = SEG;
    const off4 = attribute('aOffset', 'vec4');
    // terrain sample (bilinear over the float data texture)
    const sampleTerrain = (wp) => {
      const gg = clamp(wp.add(WORLD_SIZE / 2).div(WORLD_SIZE).mul(res), vec2(0), vec2(res - 0.001));
      const i0 = ivec2(floor(gg));
      const f = fract(gg);
      const ta = textureLoad(texture(hTex), i0), tb = textureLoad(texture(hTex), i0.add(ivec2(1, 0)));
      const tc = textureLoad(texture(hTex), i0.add(ivec2(0, 1))), td = textureLoad(texture(hTex), i0.add(ivec2(1, 1)));
      return mix(mix(ta, tb, f.x), mix(tc, td, f.x), f.y);
    };
    const hash1 = (p) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
    const bl = positionGeometry.z;
    const wp0 = U.uCenter.xz.add(mod(off4.xy.sub(U.uCenter.xz).add(U.uArea.mul(0.5)), U.uArea)).sub(U.uArea.mul(0.5));
    const r = fract(off4.w.add(bl.mul(0.377)));
    const wp = wp0.add(vec2(cos(r.mul(41.0)), sin(r.mul(41.0))).mul(bl.mul(far ? 0.22 : 0.09)));
    const td = sampleTerrain(wp);
    const dist = length(wp.sub(U.uCenter.xz));
    const fade = far ? smoothstep(17.0, 27.0, dist).mul(float(1).sub(smoothstep(62.0, 88.0, dist)))
      : float(1).sub(smoothstep(U.uArea.mul(0.34), U.uArea.mul(0.5), dist));
    const keep = step(off4.z, td.g.mul(1.08));
    // clumps (~1.2 m cells): shared height, lean and hue
    const cell = floor(wp.div(1.2));
    const ch = hash1(cell), ch2 = hash1(cell.add(17.3));
    const bladeH = mix(0.16, 0.6, pow(r, 1.6)).mul(mix(0.65, 1.3, ch)).mul(mix(1.0, 0.65, td.b)).mul(fade).mul(keep);
    const bladeW = mix(far ? 0.07 : 0.016, far ? 0.15 : 0.038, fract(r.mul(7.3))).mul(step(0.001, bladeH));
    const ang = fract(off4.z.mul(13.7).add(r.mul(7.1))).mul(Math.PI * 2);
    const ca = cos(ang), sa = sin(ang);
    const t = positionGeometry.y;
    // static curvature + clump lean
    const leanDir = vec2(cos(ch2.mul(6.283)), sin(ch2.mul(6.283)));
    const curve = mix(0.15, 0.55, fract(r.mul(3.1)));
    // wind: rolling gusts sweep across the meadow
    const tt = U.uTime;
    const gust = sin(tt.mul(0.9).sub(wp.x.mul(0.09)).sub(wp.y.mul(0.05))).mul(0.5).add(0.5);
    const wind = sin(tt.mul(1.8).add(wp.x.mul(0.13)).add(wp.y.mul(0.09))).mul(0.35)
      .add(sin(tt.mul(3.7).add(wp.x.mul(0.6)).add(wp.y.mul(0.4))).mul(0.12)).add(gust.mul(0.55));
    const away = wp.sub(U.uPlayer.xz);
    const pd = length(away);
    const near = step(pd, 1.1).mul(step(abs(U.uPlayer.y.sub(td.r)), 2.0));
    const bend = vec2(wind.mul(0.32), wind.mul(0.14)).add(leanDir.mul(0.18)).add(vec2(ca, sa).mul(curve.mul(0.35)))
      .add(normalize(away.add(1e-4)).mul(float(1.1).sub(pd).mul(1.1)).mul(near));
    const t2 = t.mul(t);
    const side = vec2(sa.negate(), ca); // blade width axis
    const px = positionGeometry.x.mul(bladeW);
    const off3 = vec3(side.x.mul(px), t.mul(bladeH), side.y.mul(px));
    const bendW = bend.mul(t2).mul(bladeH);
    const blade = off3.add(vec3(bendW.x, length(bendW).mul(-0.45), bendW.y));
    const P = vec3(wp.x, td.r.sub(0.03), wp.y).add(blade);
    // rounded blade normal: across the width, tilted with the bend, biased up for soft lighting
    const faceN = normalize(vec3(ca, 0, sa).add(vec3(side.x, 0, side.y).mul(positionGeometry.x.mul(1.4))).add(vec3(bend.x, 0, bend.y).mul(t)));
    const vN = varying(normalize(mix(faceN, vec3(0, 1, 0), 0.55)));
    const vT = varying(t);
    const vRoot = varying(vec4(wp.x, wp.y, ch, r));
    const vDist = varying(dist);

    const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: far ? 0.85 : 0.62, metalness: 0 });
    mat.positionNode = P;
    mat.normalNode = transformNormalToView(vN);
    // colour from the ground texture at the root
    const gC = ground && ground.grass ? texture(ground.grass.ca) : null;
    const rootXZ = vRoot.xy;
    let baseCol = vec3(0.11, 0.17, 0.05);
    if (gC) {
      const gc = mix(gC.sample(rootXZ.mul(0.7)).rgb, gC.sample(rootXZ.mul(0.173).add(0.37)).rgb, 0.35);
      baseCol = gc.mul(1.05);
    }
    if (macro) {
      const mt = texture(macro);
      const mac = mt.sample(rootXZ.mul(0.0035)).rgb, mac2 = mt.sample(rootXZ.mul(0.027)).g;
      baseCol = baseCol.mul(mix(0.86, 1.12, mac2));
      baseCol = mix(baseCol, baseCol.mul(vec3(1.1, 1.03, 0.76)), smoothstep(0.58, 0.82, mac.b));
    }
    const hue = vRoot.z; // per clump
    // a touch fresher than the ground texture: living blades over thatch
    const fresh = mix(baseCol, baseCol.mul(vec3(0.85, 1.12, 0.7)), 0.6);
    const tipCol = fresh.mul(mix(vec3(1.35, 1.5, 1.0), vec3(1.7, 1.6, 0.85), hue.mul(hue)));
    const rootCol = baseCol.mul(0.45);
    const col = mix(rootCol, tipCol, smoothstep(0.0, 1.0, vT)).mul(mix(0.85, 1.12, vRoot.w));
    // far blades converge to the ground colour so the field edge never shows
    // dead stalks among the green, and seed heads catching the light
    const dry = smoothstep(0.86, 0.93, fract(vRoot.w.mul(9.7))).mul(0.55);
    const col2 = mix(col, vec3(0.30, 0.24, 0.115).mul(mix(0.5, 1.15, vT)), dry);
    mat.colorNode = far ? mix(col2, baseCol, smoothstep(35.0, 85.0, vDist).mul(0.8)) : mix(col2, mix(col2, baseCol, 0.35), smoothstep(14.0, 28.0, vDist));
    mat.aoNode = mix(far ? 0.6 : 0.4, 1.0, smoothstep(0.0, 0.55, vT));
    mat.emissiveNode = translucency(0.9, 4).mul(vT);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.layers.set(1); // the pond's mirror camera doesn't draw this layer
    this.mesh.visible = count > 0;
    scene.add(this.mesh);
  }

  setCount(n) { this.geometry.instanceCount = Math.min(n, this.maxCount); this.mesh.visible = n > 0; }

  update(dt, camera, player) {
    this.uniforms.uTime.value += dt;
    // center slightly ahead of the camera
    const c = this.uniforms.uCenter.value;
    c.copy(camera.position);
    const f = this._f || (this._f = new THREE.Vector3());
    camera.getWorldDirection(f);
    f.y = 0; f.normalize();
    c.addScaledVector(f, this.far ? 0 : this.area * 0.18);
    if (player) this.uniforms.uPlayer.value.copy(player);
  }
}
