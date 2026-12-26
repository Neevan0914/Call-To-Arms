// Far versions of the rifles and helmets: every part of a model merged into one thinned mesh
// with vertex colours, so a soldier across the field costs one draw for his rifle instead of
// five.   node scripts/far-gear.mjs
import { Document, NodeIO } from '@gltf-transform/core';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const A = 'public/assets/', OUT = `${A}characters/gear_far.glb`;
// target triangles
const MODELS = {
  rifle: [`${A}weapons/rifle.glb`, 800], lmg: [`${A}weapons/lmg_wz28.glb`, 900],
  ...Object.fromEntries(['flared', 'crested', 'deep', 'brodie'].map((k) => [`helmet_${k}`, [`${A}characters/helmet_${k}.glb`, 500]])),
};
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

async function colourOf(mat) {
  const c = mat.getBaseColorFactor().slice(0, 3), t = mat.getBaseColorTexture();
  if (!t) return c;
  const s = await sharp(Buffer.from(t.getImage())).stats();
  return c.map((v, i) => v * linear(s.channels[Math.min(i, s.channels.length - 1)].mean / 255));
}

await MeshoptSimplifier.ready;
const io = new NodeIO(), doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene();
const mat = doc.createMaterial('far').setRoughnessFactor(0.55).setMetallicFactor(0.25);
for (const [name, [file, target]] of Object.entries(MODELS)) {
  const root = (await io.read(file)).getRoot();
  const parts = [];
  for (const node of root.listNodes()) for (const p of node.getMesh()?.listPrimitives() || []) {
    // corners at the same place become one vertex, so the simplifier can close seams
    const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), I = p.getIndices(), M = node.getWorldMatrix();
    const ids = new Map(), pos = [], nor = [], idx = [], v = [], n = [];
    const at = (i) => {
      P.getElement(i, v); N.getElement(i, n);
      const w = [0, 1, 2].map((r) => M[r] * v[0] + M[4 + r] * v[1] + M[8 + r] * v[2] + M[12 + r]);
      const key = w.map((x) => Math.round(x * 5000)).join();
      let k = ids.get(key);
      if (k === undefined) { k = ids.size; ids.set(key, k); pos.push(...w); nor.push(0, 0, 0); }
      for (let r = 0; r < 3; r++) nor[k * 3 + r] += M[r] * n[0] + M[4 + r] * n[1] + M[8 + r] * n[2];
      return k;
    };
    const count = I ? I.getCount() : P.getCount();
    for (let i = 0; i < count; i += 3) {
      const t = [0, 1, 2].map((k) => at(I ? I.getScalar(i + k) : i + k));
      if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) idx.push(...t);
    }
    parts.push({ pos, nor, idx, rgb: await colourOf(p.getMaterial()) });
  }
  const total = parts.reduce((a, p) => a + p.idx.length / 3, 0);
  const pos = [], nor = [], col = [], idx = [];
  for (const p of parts) {
    const want = Math.max(12, Math.round((p.idx.length / 3) * (target / total))) * 3;
    const [out] = MeshoptSimplifier.simplify(new Uint32Array(p.idx), new Float32Array(p.pos), 3, want, 0.05, ['Prune']);
    const map = new Map();
    for (const i of out) {
      if (!map.has(i)) {
        map.set(i, pos.length / 3);
        const l = Math.hypot(...p.nor.slice(i * 3, i * 3 + 3)) || 1;
        pos.push(...p.pos.slice(i * 3, i * 3 + 3)); nor.push(...p.nor.slice(i * 3, i * 3 + 3).map((x) => x / l)); col.push(...p.rgb);
      }
      idx.push(map.get(i));
    }
  }
  const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const prim = doc.createPrimitive().setMaterial(mat).setIndices(acc('SCALAR', new Uint16Array(idx)))
    .setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor))).setAttribute('COLOR_0', acc('VEC3', new Float32Array(col)));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  console.log(name, total, '->', idx.length / 3, 'triangles');
}
await io.write(OUT, doc);
