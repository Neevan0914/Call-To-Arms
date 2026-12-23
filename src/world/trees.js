import * as THREE from 'three';
import {
  uniform, attribute, texture, float, vec2, vec3, fract, dot, select, screenCoordinate, positionGeometry, cameraPosition,
  normalize, atan, mod, floor, max, clamp, varying, textureSize, dFdx, dFdy, log2,
} from 'three/tsl';
import { bakedMeshes } from '../core/assets.js';

// Model-based forest: three species (pine, birch, oak), each with two mesh LODs from the
// asset file (nodes lod0_*, lod1_*) and a billboard impostor for distance. Visibility and
// LOD are chosen per tree every frame, with frustum culling (plus a margin for shadow casters).

export const SPECIES = {
  pine: { trunkR: 0.3, wind: 0.012, transl: 0.45 },
  birch: { trunkR: 0.19, wind: 0.02, transl: 0.65 },
  oak: { trunkR: 0.42, wind: 0.016, transl: 0.6 },
};

const PINE_BARK = new THREE.Color(0.5, 0.78, 1.0); // the model's bark is brick red; bring it to grey-brown
const FRAMES = 8;

// Dithered LOD cross-fade. aFade <= 1: keep pixels whose dither value < aFade;
// aFade > 1: keep pixels whose dither value >= aFade - 1. The two LODs of a tree in a
// transition band get complementary values, so together they always cover the tree once.
export const BAKING = uniform(0); // impostor bake: draw everything
const ditherKeep = (fade) => {
  const d = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715)))));
  return select(fade.lessThanEqual(1.0), d.lessThan(fade), d.greaterThanEqual(fade.sub(1.0))).or(BAKING.greaterThan(0.5));
};
function ditherFade(mat) {
  if (mat.userData.dither) return;
  mat.userData.dither = true;
  mat.maskNode = ditherKeep(attribute('aFade', 'float'));
  mat.needsUpdate = true;
}
const FOLIAGE = /leaf|needle/i;

// Billboard impostor: per-instance origin+scale (aImp) and yaw/tint/fade (aImp2); picks the
// atlas frame facing the camera, lit by a sun term so it matches the mesh LODs.
function impostorMaterial(R, H, sunDir) {
  const u = {
    tAtlas: texture(new THREE.DataTexture(new Uint8Array(4), 1, 1)),
    uSunDir: uniform(sunDir.clone()), uAmb: uniform(0.62), uSunI: uniform(0.75), uSunCol: uniform(new THREE.Color(1.0, 0.86, 0.66)),
  };
  const imp = attribute('aImp', 'vec4'), imp2 = attribute('aImp2', 'vec4');
  const wp = imp.xyz, s = imp.w, yaw = imp2.x;
  const toCam = normalize(vec3(cameraPosition.x.sub(wp.x), 0, cameraPosition.z.sub(wp.z)).add(vec3(1e-4, 0, 0)));
  const right = vec3(toCam.z, 0, toCam.x.negate());
  const pos = wp.add(right.mul(positionGeometry.x.mul(R).mul(s))).add(vec3(0, positionGeometry.y.mul(H).mul(s), 0));
  const ang = atan(toCam.x, toCam.z).sub(yaw);
  const f = mod(floor(ang.div(Math.PI * 2).mul(FRAMES).add(0.5)).add(FRAMES * 4), FRAMES);
  const col = mod(f, 4.0), row = floor(f.div(4.0));
  const vUv = varying(vec2(col.add(positionGeometry.x.mul(0.5).add(0.5)).div(4.0), row.add(positionGeometry.y).div(2.0)));
  const n = normalize(right.mul(positionGeometry.x.mul(0.9)).add(toCam.mul(0.55)).add(vec3(0, positionGeometry.y.mul(0.5), 0)));
  const vSun = varying(max(dot(n, u.uSunDir), 0.0));
  const vTint = varying(imp2.y), vFade = varying(imp2.z);
  // cap the mip level: averaged alpha in small mips would turn silhouettes into blocks
  const tsz = vec2(textureSize(u.tAtlas, 0));
  const dx = dFdx(vUv.mul(tsz)), dy = dFdy(vUv.mul(tsz));
  const lod = log2(max(dot(dx, dx), dot(dy, dy))).mul(0.5);
  const t = u.tAtlas.sample(vUv).level(clamp(lod.sub(0.5), 0.0, 2.0));
  const m = new THREE.MeshBasicNodeMaterial({ fog: true });
  m.positionNode = pos;
  m.colorNode = t.rgb.mul(vTint).mul(u.uSunCol.mul(u.uSunI).mul(vSun).add(u.uAmb));
  m.maskNode = t.a.greaterThanEqual(0.5).and(ditherKeep(vFade));
  m.userData.u = u;
  return m;
}

// half-float (or float) linear RGBA -> sRGB 8-bit (alpha stays linear)
function toSRGB8(raw) {
  const n = raw.length, out = new Uint8Array(n);
  const half = raw instanceof Uint16Array;
  for (let i = 0; i < n; i++) {
    let v = half ? THREE.DataUtils.fromHalfFloat(raw[i]) : raw[i];
    v = Math.min(1, Math.max(0, v));
    if ((i & 3) !== 3) v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    out[i] = Math.round(v * 255);
  }
  return out;
}

function lodParts(root, lod) {
  return bakedMeshes(root, (o) => o.name.startsWith(`lod${lod}_`) || (o.parent && o.parent.name.startsWith(`lod${lod}_`)));
}

export class TreeSystem {
  constructor(scene, renderer, assets, trees, { windify, uniforms, quality, sunDir }) {
    this.scene = scene;
    this.trees = trees;
    this.species = {};
    const Q = quality;
    this.setQuality(Q);
    this.draw = Q === 'high' ? 470 : Q === 'medium' ? 400 : 320;
    this.margin = 32;
    const counts = {};
    for (const t of trees) counts[t.species] = (counts[t.species] || 0) + 1;

    for (const name of Object.keys(SPECIES)) {
      const root = assets[name];
      if (!root || !counts[name]) continue;
      const cap = counts[name];
      const sp = { name, lods: [], height: 1, radius: 1 };
      const parts0 = lodParts(root, 0);
      const parts1 = lodParts(root, 1);
      // bounds from LOD0
      let R = 0, Hh = 0;
      for (const p of parts0) {
        const a = p.geometry.attributes.position;
        for (let i = 0; i < a.count; i++) {
          R = Math.max(R, Math.hypot(a.getX(i), a.getZ(i)));
          Hh = Math.max(Hh, a.getY(i));
        }
      }
      sp.radius = R; sp.height = Hh;
      // prepare materials: wind + translucency on foliage
      const seen = new Set();
      for (const p of [...parts0, ...parts1]) {
        const m = p.material;
        if (seen.has(m)) continue;
        seen.add(m);
        if (FOLIAGE.test(m.name)) {
          m.side = THREE.DoubleSide;
          if (m.alphaTest > 0) m.alphaTest = Math.max(m.alphaTest, 0.4);
          windify(m, uniforms, SPECIES[name].wind, Hh, SPECIES[name].transl);
        }
        else if (name === 'pine') m.color.multiply(PINE_BARK);
        ditherFade(m);
      }
      for (const [li, parts] of [[0, parts0], [1, parts1]]) {
        const matAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
        matAttr.setUsage(THREE.DynamicDrawUsage);
        const colAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        colAttr.setUsage(THREE.DynamicDrawUsage);
        const fadeAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
        fadeAttr.setUsage(THREE.DynamicDrawUsage);
        const meshes = parts.map((p) => {
          p.geometry.setAttribute('aFade', fadeAttr);
          const im = new THREE.InstancedMesh(p.geometry, p.material, cap);
          im.instanceMatrix = matAttr;
          im.instanceColor = colAttr;
          im.frustumCulled = false;
          im.castShadow = true;
          im.receiveShadow = true;
          im.count = 0;
          scene.add(im);
          return im;
        });
        sp.lods.push({ meshes, matAttr, colAttr, fadeAttr, count: 0 });
      }
      // impostor (atlas baked asynchronously in bake())
      const g0 = new THREE.PlaneGeometry(2, 1);
      g0.translate(0, 0.5, 0);
      const g = new THREE.InstancedBufferGeometry();
      g.index = g0.index; g.attributes.position = g0.attributes.position; g.attributes.uv = g0.attributes.uv;
      const imat = impostorMaterial(R, Hh, sunDir);
      (this.impostorMats || (this.impostorMats = [])).push(imat);
      const iA = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); iA.setUsage(THREE.DynamicDrawUsage);
      const iB = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); iB.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aImp', iA); g.setAttribute('aImp2', iB);
      g.instanceCount = 0;
      const imp = new THREE.Mesh(g, imat);
      imp.frustumCulled = false; imp.castShadow = false; imp.receiveShadow = false;
      scene.add(imp);
      sp.lods.push({ meshes: [imp], imp: true, iA, iB, geo: g, count: 0 });
      this._bakeJobs = this._bakeJobs || [];
      this._bakeJobs.push({ sp, parts: parts0, R, Hh, cell: Q === 'low' ? 256 : 512, mat: imat });
      this.species[name] = sp;
    }

    // per-tree matrices
    const n = trees.length;
    this.mats = new Float32Array(n * 16);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3(), p = new THREE.Vector3();
    trees.forEach((t, i) => {
      q.setFromAxisAngle(up, t.ry);
      m.compose(p.set(t.x, t.y, t.z), q, s.setScalar(t.s));
      m.toArray(this.mats, i * 16);
    });
    this._frustum = new THREE.Frustum();
    this._pm = new THREE.Matrix4();
    this._sph = new THREE.Sphere();
  }

  // Bake every species' impostor atlas (8 views around the tree, 4x2 grid).
  async bake(renderer) {
    for (const j of this._bakeJobs || []) {
      try {
        const tex = await this._bake(renderer, j.parts, j.R, j.Hh, j.cell);
        j.mat.userData.u.tAtlas.value = tex;
        j.sp.atlas = tex;
      } catch (e) { console.warn('[trees] impostor bake failed', e); }
    }
    this._bakeJobs = null;
  }

  async _bake(renderer, parts, R, H, cell) {
    // linear half-float target; converted to sRGB bytes on readback (no double encoding on either backend)
    const rt = new THREE.RenderTarget(cell, cell, { samples: 4, generateMipmaps: false, type: THREE.HalfFloatType });
    const sc = new THREE.Scene();
    for (const p of parts) sc.add(new THREE.Mesh(p.geometry, p.material));
    sc.add(new THREE.HemisphereLight(0xffffff, 0x8a8a7a, 2.3));
    const cam = new THREE.OrthographicCamera(-R, R, H, 0, 0.1, 200);
    const key = new THREE.DirectionalLight(0xffffff, 0.9);
    key.position.set(0.3, 1, 1);
    cam.add(key);
    sc.add(cam);
    const prevTarget = renderer.getRenderTarget();
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    const prevShadow = renderer.shadowMap.enabled;
    const prevTM = renderer.toneMapping;
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0x2c3a22, 0);
    BAKING.value = 1;
    const w = cell * 4, h = cell * 2;
    const px = new Uint8Array(w * h * 4);
    // WebGPU reads rows top-down, WebGL bottom-up; the atlas wants row 0 = the tree's base
    const flip = !!renderer.backend.isWebGPUBackend;
    for (let k = 0; k < FRAMES; k++) {
      const a = (k / FRAMES) * Math.PI * 2;
      cam.position.set(Math.sin(a) * 60, 0, Math.cos(a) * 60);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(sc, cam);
      const raw = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, cell, cell);
      const img = toSRGB8(raw);
      const col = k % 4, row = Math.floor(k / 4);
      for (let y = 0; y < cell; y++) {
        const sy = flip ? cell - 1 - y : y;
        px.set(img.subarray(sy * cell * 4, (sy + 1) * cell * 4), ((row * cell + y) * w + col * cell) * 4);
      }
    }
    BAKING.value = 0;
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
    renderer.shadowMap.enabled = prevShadow;
    renderer.toneMapping = prevTM;
    rt.dispose();
    // transparent texels get their neighbours' colour so distant foliage has no dark fringes
    for (let pass = 0; pass < 4; pass++) {
      const src = px.slice();
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) * 4;
        if (src[i + 3] > 0) continue;
        let r = 0, g2 = 0, b = 0, n = 0;
        for (const o of [-4, 4, -w * 4, w * 4]) if (src[i + o + 3] > 0) { r += src[i + o]; g2 += src[i + o + 1]; b += src[i + o + 2]; n++; }
        if (n) { px[i] = r / n; px[i + 1] = g2 / n; px[i + 2] = b / n; px[i + 3] = 1; }
      }
    }
    for (let i = 3; i < px.length; i += 4) if (px[i] === 1) px[i] = 0;
    const tex = new THREE.DataTexture(px, w, h, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  setSunset(dir) {
    for (const m of this.impostorMats || []) {
      m.userData.u.uSunDir.value.copy(dir);
      m.userData.u.uAmb.value = 0.5;
      m.userData.u.uSunI.value = 0.85;
      m.userData.u.uSunCol.value.set(1.0, 0.66, 0.42);
    }
  }

  setDay() {
    for (const m of this.impostorMats || []) {
      m.userData.u.uAmb.value = 0.62;
      m.userData.u.uSunI.value = 0.75;
      m.userData.u.uSunCol.value.set(1.0, 0.86, 0.66);
    }
  }

  // moonlit impostors (Chapter III)
  setNight() {
    for (const m of this.impostorMats || []) {
      m.userData.u.uAmb.value = 0.32;
      m.userData.u.uSunI.value = 0.85;
      m.userData.u.uSunCol.value.set(0.55, 0.68, 1.0);
    }
  }

  setQuality(q) {
    this.l0 = q === 'high' ? 38 : q === 'medium' ? 28 : 17;
    this.l1 = q === 'high' ? 105 : q === 'medium' ? 80 : 52;
    this.band0 = q === 'low' ? 6 : 10; // cross-fade band widths (m)
    this.band1 = q === 'low' ? 12 : 22;
  }

  update(camera) {
    camera.updateMatrixWorld();
    this._pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._pm);
    const cx = camera.position.x, cz = camera.position.z;
    const dr = this.draw * this.draw;
    const a0 = this.l0 - this.band0 / 2, a1 = this.l0 + this.band0 / 2;
    const b0 = this.l1 - this.band1 / 2, b1 = this.l1 + this.band1 / 2;
    for (const k in this.species) for (const L of this.species[k].lods) L.count = 0;
    const T = this.trees, M = this.mats, sph = this._sph, fr = this._frustum;
    const put = (L, i, t, fade) => {
      const j = L.count++;
      if (L.imp) {
        const A = L.iA.array, B = L.iB.array;
        A[j * 4] = t.x; A[j * 4 + 1] = t.y; A[j * 4 + 2] = t.z; A[j * 4 + 3] = t.s;
        B[j * 4] = t.ry; B[j * 4 + 1] = t.c; B[j * 4 + 2] = fade;
        return;
      }
      const a = L.matAttr.array, o = i * 16, p = j * 16;
      for (let k = 0; k < 16; k++) a[p + k] = M[o + k];
      L.colAttr.array[j * 3] = t.c; L.colAttr.array[j * 3 + 1] = t.c; L.colAttr.array[j * 3 + 2] = t.c;
      L.fadeAttr.array[j] = fade;
    };
    for (let i = 0; i < T.length; i++) {
      const t = T[i];
      const sp = this.species[t.species];
      if (!sp) continue;
      const dx = t.x - cx, dz = t.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > dr) continue;
      const d = Math.sqrt(d2);
      const meshLod = d < b1;
      const h = sp.height * t.s;
      sph.center.set(t.x, t.y + h * 0.5, t.z);
      sph.radius = Math.max(h * 0.55, sp.radius * t.s) + (meshLod ? this.margin : 0);
      if (!fr.intersectsSphere(sph)) continue;
      const L = sp.lods;
      if (d < a0) put(L[0], i, t, 1);
      else if (d < a1) { const f = (d - a0) / (a1 - a0); put(L[0], i, t, 1 - f); put(L[1], i, t, 2 - f); }
      else if (d < b0) put(L[1], i, t, 1);
      else if (d < b1) { const f = (d - b0) / (b1 - b0); put(L[1], i, t, 1 - f); put(L[2], i, t, 2 - f); }
      else put(L[2], i, t, 1);
    }
    for (const k in this.species) {
      for (const L of this.species[k].lods) {
        if (L.imp) {
          L.iA.needsUpdate = true; L.iB.needsUpdate = true;
          L.geo.instanceCount = L.count;
          L.meshes[0].visible = L.count > 0;
          continue;
        }
        L.matAttr.needsUpdate = true;
        L.colAttr.needsUpdate = true;
        L.fadeAttr.needsUpdate = true;
        L.matAttr.addUpdateRange?.(0, L.count * 16);
        for (const m of L.meshes) { m.count = L.count; m.visible = L.count > 0; }
      }
    }
  }
}
