// Second half of the people build: thins the meshes from build.py into the two versions the game
// shows (near, and past about 18 m), and packs them.   node scripts/people/lod.mjs <in dir> <out dir>
import { readdirSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { simplifyPrimitive, weldPrimitive, prune, quantize } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const [,, IN, OUT] = process.argv;
// target triangles: [near, far]; far 0 = not drawn at a distance
const BUDGET = { cloth: [15000, 3600], gear: [8000, 1500], metal: [1800, 0], trim: [48, 0], skin: [8600, 1700], eyes: [172, 0], brows: [192, 0], lashes: [240, 0], hair: [2600, 800], whiskers: [3600, 700] };
await MeshoptSimplifier.ready;
mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of readdirSync(IN).filter((n) => /^(uniform|head|hat)_.*\.glb$/.test(n))) {
  const doc = await io.read(join(IN, f)), root = doc.getRoot(), scene = root.listScenes()[0], stats = {};
  if (!f.startsWith('hat')) for (const node of [...scene.listChildren()]) {
    const name = node.getName(), [near, far] = BUDGET[name], src = node.getMesh().listPrimitives()[0];
    const thin = (n, error) => {
      const p = src.clone(); const count = src.getIndices().getCount() / 3;
      for (const s of p.listSemantics()) p.setAttribute(s, p.getAttribute(s).clone());
      p.setIndices(src.getIndices().clone());
      weldPrimitive(p);
      if (n < count) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: n / count, error, lockBorder: false });
      return p;
    };
    const a = thin(near, 0.004), b = far ? thin(far, 0.03) : null;
    node.setMesh(doc.createMesh(name).addPrimitive(a));
    if (b) scene.addChild(doc.createNode(`${name}_far`).setMesh(doc.createMesh(`${name}_far`).addPrimitive(b)).setExtras(node.getExtras()));
    stats[name] = [a, b].map((p) => (p ? p.getIndices().getCount() / 3 : 0)).join('/');
  }
  await doc.transform(prune({ keepExtras: true }), quantize({ pattern: /^(NORMAL|TEXCOORD|COLOR|WEIGHTS)(_\d)?$/ }));
  await io.write(join(OUT, f), doc);
  console.log(f, JSON.stringify(stats), Math.round(statSync(join(OUT, f)).size / 1024), 'KB');
}
