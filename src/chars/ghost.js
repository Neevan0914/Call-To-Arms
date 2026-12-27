import * as THREE from 'three';
import { buildRifle } from './weapons.js';
import {
  uniform, materialColor, positionWorld, positionLocal, smoothstep, mix, vec4, vec3, float, abs, dot, clamp, sin, time,
  normalView, positionViewDirection,
} from 'three/tsl';

// A cold rim of light along his silhouette: he stands out against the hills and the mist,
// stronger in cutscenes (GHOST_LOOK.rim is driven by the story), never on the face itself.
export const GHOST_LOOK = { rim: uniform(0.16), sway: uniform(0) };
const RIM_COL = vec3(0.62, 0.68, 0.74);
const rimTerm = () => float(1).sub(abs(dot(normalView, positionViewDirection))).pow(3.0).mul(GHOST_LOOK.rim);

// The Ghost: a Kharzan marksman the whole front tells stories about. Built on the regular
// soldier model, then dressed so he reads differently from any other figure at a distance:
// a weathered peaked cap worn low, a dark cloth pulled up over
// his nose and mouth so only his eyes show, a ragged ash-grey shroud over the shoulders and back, and a
// scoped rifle wrapped in strips of the same cloth.

let MATS = null;
function ghostMaterials() {
  if (MATS) return MATS;
  // shroud: mottled ash and lichen, frayed into strips at the hem, stained with mud
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#8d8f86'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const v = Math.random();
    x.fillStyle = v < 0.4 ? 'rgba(96,100,88,0.35)' : v < 0.75 ? 'rgba(160,160,150,0.3)' : 'rgba(70,64,52,0.3)';
    const r = 3 + Math.random() * 12;
    x.beginPath(); x.ellipse(Math.random() * 256, Math.random() * 256, r, r * (0.4 + Math.random() * 0.8), Math.random() * 3, 0, 6.3); x.fill();
  }
  // mud creeping up from the hem
  const gr = x.createLinearGradient(0, 150, 0, 256);
  gr.addColorStop(0, 'rgba(60,50,36,0)'); gr.addColorStop(1, 'rgba(60,50,36,0.75)');
  x.fillStyle = gr; x.fillRect(0, 150, 256, 106);
  // frayed hem: cut strips out of the bottom (alpha)
  x.globalCompositeOperation = 'destination-out';
  for (let sx = 0; sx < 256; sx += 6 + Math.random() * 10) {
    const w = 2 + Math.random() * 5, d = 20 + Math.random() * 70;
    x.fillRect(sx, 256 - d, w, d);
  }
  for (let i = 0; i < 40; i++) { x.beginPath(); x.arc(Math.random() * 256, 60 + Math.random() * 190, 1 + Math.random() * 3, 0, 6.3); x.fill(); }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  MATS = {
    shroud: new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95 }),
    cap: new THREE.MeshStandardMaterial({ color: 0x2c302b, roughness: 0.9 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x15120f, roughness: 0.45, metalness: 0.1 }),
    brass: new THREE.MeshStandardMaterial({ color: 0x77705a, roughness: 0.5, metalness: 0.7 }),
    pouch: new THREE.MeshStandardMaterial({ color: 0x33291d, roughness: 0.8 }),
    blued: new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.35, metalness: 0.85 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0a0d10, roughness: 0.05, metalness: 0.9 }),
    wrap: new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }),
    mask: maskMaterial(),
  };
  for (const k of ['shroud', 'cap', 'wrap', 'mask']) MATS[k].emissiveNode = RIM_COL.mul(rimTerm());
  // the shroud stirs: the hem lifts and swings in the air, and trails when he moves
  const hem = clamp(float(0.335).sub(positionLocal.y).div(0.835), 0.0, 1.0).pow(2.0);
  const sway = vec3(
    sin(time.mul(1.7).add(positionLocal.z.mul(6.0))).mul(0.018),
    0,
    sin(time.mul(1.25).add(positionLocal.x.mul(5.0))).mul(0.03).sub(GHOST_LOOK.sway.mul(0.06)),
  ).mul(hem);
  MATS.shroud.positionNode = positionLocal.add(sway);
  return MATS;
}

const mesh = (geo, mat, pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...pos); m.rotation.set(...rot); m.scale.set(...scl);
  m.castShadow = true; m.receiveShadow = true;
  m.userData.ghostKit = true;
  return m;
};

// ---- the mask ----
// A dark wool cloth pulled up over his nose and mouth and tucked into the collar; only his eyes show.
// It is cut from his own head: the bind-pose skin and hair are measured all the way round, the cloth
// is laid a few millimetres over that, and it borrows the skin's bone weights, so it stays snug as he
// turns, nods and talks. Heights and depths are the bind pose's (metres, see skeleton.js).
const AXIS_Z = 0.01; // the measuring axis runs up through the neck
const FIT = { y0: 1.462, y1: 1.614, rows: 39, cols: 96 };
// the top edge, by angle from straight ahead: over the nose, down across the cheeks, under the ears, round the nape
const MASK_EDGE = [[0, 1.602], [25, 1.594], [50, 1.58], [75, 1.567], [100, 1.562], [180, 1.566]];
const MASK_HEM = 1.472; // the bottom, inside the collar

function edgeHeight(angle) {
  const d = Math.abs(angle) * 180 / Math.PI;
  let i = 0;
  while (i < MASK_EDGE.length - 2 && d > MASK_EDGE[i + 1][0]) i++;
  const [a, ya] = MASK_EDGE[i], [b, yb] = MASK_EDGE[i + 1];
  return THREE.MathUtils.lerp(ya, yb, THREE.MathUtils.clamp((d - a) / (b - a), 0, 1));
}

// How far the head reaches from the axis, by height and angle: cut every triangle at every height,
// and keep the outermost crossing.
function measureHead(geos) {
  const { y0, y1, rows, cols } = FIT, dy = (y1 - y0) / (rows - 1), da = Math.PI * 2 / cols;
  const R = Array.from({ length: rows }, () => new Float32Array(cols));
  const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const g of geos) {
    const p = g.attributes.position, ix = g.index, n = ix ? ix.count : p.count;
    for (let t = 0; t < n; t += 3) {
      for (let k = 0; k < 3; k++) { P[k].fromBufferAttribute(p, ix ? ix.getX(t + k) : t + k); P[k].z -= AXIS_Z; }
      if (P.some((q) => Math.hypot(q.x, q.z) > 0.17)) continue; // hands
      const lo = Math.min(P[0].y, P[1].y, P[2].y), hi = Math.max(P[0].y, P[1].y, P[2].y);
      for (let j = Math.max(0, Math.ceil((lo - y0) / dy)); j < rows && y0 + j * dy <= hi; j++) {
        const y = y0 + j * dy, cut = [];
        for (let k = 0; k < 3; k++) {
          const A = P[k], B = P[(k + 1) % 3];
          if ((A.y <= y) !== (B.y <= y)) { const u = (y - A.y) / (B.y - A.y); cut.push([A.x + (B.x - A.x) * u, A.z + (B.z - A.z) * u]); }
        }
        if (cut.length < 2) continue;
        const [[ax, az], [bx, bz]] = cut, steps = 1 + Math.ceil(Math.hypot(bx - ax, bz - az) / 0.0015);
        for (let q = 0; q <= steps; q++) {
          const x = ax + (bx - ax) * q / steps, z = az + (bz - az) * q / steps;
          const i = Math.round((Math.atan2(x, z) + Math.PI) / da) % cols;
          R[j][i] = Math.max(R[j][i], Math.hypot(x, z));
        }
      }
    }
  }
  // where the skin has been trimmed away (under the collar) carry on straight down
  for (let j = rows - 1; j >= 0; j--) for (let i = 0; i < cols; i++) if (!R[j][i]) R[j][i] = j < rows - 1 ? R[j + 1][i] : Math.max(R[j][(i + 1) % cols], R[j][(i + cols - 1) % cols], 0.05);
  return R;
}

// Lay cloth over the measurements: pulled taut across the hollows beside the nose and under the lip.
function drape(R) {
  const { y0, y1, rows, cols } = FIT, dy = (y1 - y0) / (rows - 1), da = Math.PI * 2 / cols;
  // nothing above the top edge (the ears, above all) may push the cloth out
  for (let i = 0; i < cols; i++) {
    const e = Math.min(rows - 1, Math.ceil((edgeHeight(i * da - Math.PI) - y0) / dy));
    for (let j = e + 1; j < rows; j++) R[j][i] = R[e][i];
  }
  let C = R.map((row) => {
    const out = Float32Array.from(row);
    // across: between any two points up to 60 degrees apart the cloth can run straight, but never far off the skin
    for (let i = 0; i < cols; i++) for (let w = 2; w <= 16; w++) {
      const r1 = row[i], r2 = row[(i + w) % cols];
      for (let k = 1; k < w; k++) {
        const m = (i + k) % cols, chord = r1 * r2 * Math.sin(w * da) / (r1 * Math.sin(k * da) + r2 * Math.sin((w - k) * da));
        out[m] = Math.max(out[m], Math.min(chord, row[m] + 0.006));
      }
    }
    return out;
  });
  // down: it hangs from the nose and cheeks to the chin, then turns in under the jaw
  for (let j = rows - 2; j >= 0; j--) {
    const slope = y0 + j * dy > 1.512 ? 0.35 : 3;
    for (let i = 0; i < cols; i++) C[j][i] = Math.max(C[j][i], C[j + 1][i] - slope * dy);
  }
  for (let pass = 0; pass < 2; pass++) {
    C = C.map((row, j) => row.map((v, i) => {
      const up = C[Math.min(rows - 1, j + 1)][i], dn = C[Math.max(0, j - 1)][i];
      return Math.max(R[j][i] + 0.002, v * 0.4 + (up + dn + row[(i + 1) % cols] + row[(i + cols - 1) % cols]) * 0.15);
    }));
  }
  return (y, a) => {
    const u = ((a + Math.PI) / da + cols) % cols, v = THREE.MathUtils.clamp((y - y0) / dy, 0, rows - 1.001);
    const i = Math.floor(u) % cols, j = Math.floor(v), fu = u - Math.floor(u), fv = v - j, n = (i + 1) % cols;
    return (C[j][i] * (1 - fu) + C[j][n] * fu) * (1 - fv) + (C[j + 1][i] * (1 - fu) + C[j + 1][n] * fu) * fv;
  };
}

function clothGeometry(pos, uv, na, rows) {
  const idx = [];
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < na; i++) {
    const a = j * (na + 1) + i, b = a + na + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the seam at the nape: both sides share one normal
  const N = g.attributes.normal, p = new THREE.Vector3(), q = new THREE.Vector3();
  for (let j = 0; j < rows; j++) {
    const a = j * (na + 1), b = a + na;
    p.fromBufferAttribute(N, a).add(q.fromBufferAttribute(N, b)).normalize();
    N.setXYZ(a, p.x, p.y, p.z); N.setXYZ(b, p.x, p.y, p.z);
  }
  return g;
}

let MASK_GEO = null;
function maskGeometry(skin, hair) {
  if (MASK_GEO) return MASK_GEO;
  const radius = drape(measureHead(hair ? [skin, hair] : [skin]));
  const na = 96, ny = 34, pos = [], uv = [];
  for (let j = -1; j <= ny; j++) {
    const k = Math.max(0, j) / ny;
    for (let i = 0; i <= na; i++) {
      const a = (i / na * 2 - 1) * Math.PI, top = edgeHeight(a), y = top + (MASK_HEM - top) * k;
      // shallow creases running from the nose back and down towards the nape
      const crease = Math.max(0, Math.sin(y * 330 + Math.abs(a) * 5 + Math.sin(a * 4) * 0.6)) * 0.0013 * THREE.MathUtils.smoothstep(k, 0.04, 0.3);
      const hem = j < 0; // the first row is the edge folded in, so the cloth has some thickness
      const r = radius(y, a) + (hem ? 0 : 0.0032 + crease);
      pos.push(r * Math.sin(a), hem ? y - 0.004 : y, AXIS_Z + r * Math.cos(a));
      uv.push(i / na * 9, k * 2.4);
    }
  }
  const g = clothGeometry(pos, uv, na, ny + 2);
  // bone weights: blended from the nearest few points of the skin underneath
  const sp = skin.attributes.position, si = skin.attributes.skinIndex, sw = skin.attributes.skinWeight, near = [];
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i);
    if (y > FIT.y0 - 0.02 && y < FIT.y1 + 0.02 && Math.hypot(x, z) < 0.18) near.push([x, y, z, i]);
  }
  const outI = [], outW = [];
  for (let i = 0; i < pos.length; i += 3) {
    const best = [];
    for (const n of near) {
      const d = (n[0] - pos[i]) ** 2 + (n[1] - pos[i + 1]) ** 2 + (n[2] - pos[i + 2]) ** 2;
      if (best.length < 8 || d < best[7][0]) { best.push([d, n[3]]); best.sort((p, q) => p[0] - q[0]); if (best.length > 8) best.pop(); }
    }
    const sum = new Map();
    for (const [d, v] of best) for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(v, c) / (d + 4e-5);
      if (w > 0) sum.set(si.getComponent(v, c), (sum.get(si.getComponent(v, c)) || 0) + w);
    }
    const top = [...sum].sort((p, q) => q[1] - p[1]).slice(0, 4), total = top.reduce((t, e) => t + e[1], 0);
    for (let c = 0; c < 4; c++) { outI.push(top[c] ? top[c][0] : 0); outW.push(top[c] ? top[c][1] / total : 0); }
  }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(outI, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(outW, 4));
  return (MASK_GEO = g);
}

function buildMask(h, material) {
  const part = (n) => h.model && h.lodMeshes[0].find((m) => m.name === n);
  const skin = part('skin'), hair = part('hair');
  if (!skin) { // the plain figure: a simple sleeve on its round head
    const sleeve = mesh(new THREE.LatheGeometry([[0.112, 0.004], [0.122, -0.02], [0.12, -0.06], [0.095, -0.11], [0.075, -0.15]].map((p) => new THREE.Vector2(...p)), 28), material);
    h.head.add(sleeve);
    return sleeve;
  }
  const m = new THREE.SkinnedMesh(maskGeometry(skin.geometry, hair && hair.geometry), material);
  m.bind(h.skeleton, new THREE.Matrix4());
  m.boundingSphere = skin.boundingSphere;
  m.castShadow = m.receiveShadow = true;
  m.userData.ghostKit = m.userData.sharedGeometry = true;
  h.root.add(m);
  return m;
}

function maskMaterial() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#3b3d38'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 128; i += 4) for (let j = 0; j < 128; j += 4) { // a coarse twill
    x.fillStyle = (i + j) % 16 < 8 ? `rgba(92,94,84,${0.16 + Math.random() * 0.16})` : `rgba(16,17,15,${0.16 + Math.random() * 0.16})`;
    x.fillRect(i, j, 4, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.95 });
}

// What shows above the mask: his eyes and brow, dimmed by the shadow of the visor whatever the
// light does, but still there to be read. His materials are
// cloned so other soldiers sharing the model are untouched.
function shadowFace(h) {
  const headY = uniform(0).onRenderUpdate(() => { h.head.updateWorldMatrix(true, false); return h.head.matrixWorld.elements[13]; });
  const dark = smoothstep(headY.sub(0.2), headY.sub(0.13), positionWorld.y);
  const k = mix(float(1), float(0.5), dark);
  const done = new Map();
  h.root.traverse((o) => {
    if (!o.isMesh || o.userData.ghostKit) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const out = mats.map((m) => {
      if (!done.has(m)) {
        const c = m.clone();
        if (/^(skin|hair|brows|lashes|whiskers)$/.test(m.name)) { c.sheen = 0; c.specularIntensity = 0; c.envMapIntensity = 0; c.roughness = 1; } // nothing glints under there
        c.colorNode = materialColor.mul(vec4(vec3(k), 1));
        c.emissiveNode = RIM_COL.mul(rimTerm()).mul(mix(float(1), float(0.15), dark));
        done.set(m, c);
      }
      return done.get(m);
    });
    o.material = Array.isArray(o.material) ? out : out[0];
  });
}

// Dress a Humanoid as the Ghost. Returns the pieces (the cap can be knocked off later).
export function dressGhost(h) {
  const M = ghostMaterials();
  // ---- peaked cap, worn low over the eyes: a soft crown raised at the front, a short leather visor ----
  const cap = new THREE.Group();
  cap.add(mesh(new THREE.CylinderGeometry(0.118, 0.114, 0.075, 22), M.cap, [0, 0.082, -0.004], [0, 0, 0], [1, 1, 1.08]));
  cap.add(mesh(new THREE.CylinderGeometry(0.152, 0.12, 0.045, 22), M.cap, [0, 0.138, -0.01], [-0.16, 0, 0], [1, 1, 1.12]));
  cap.add(mesh(new THREE.SphereGeometry(0.152, 22, 6, 0, Math.PI * 2, 0, Math.PI / 2), M.cap, [0, 0.158, -0.014], [-0.2, 0, 0], [1, 0.22, 1.12])); // the crown's top, slightly domed
  const visor = mesh(new THREE.CircleGeometry(0.09, 16, 0, Math.PI), M.leather, [0, 0.048, 0.112], [Math.PI / 2 + 0.38, 0, 0], [1.15, 0.72, 1]);
  visor.material = new THREE.MeshStandardMaterial({ color: 0x15120f, roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide });
  cap.add(visor);
  cap.add(mesh(new THREE.BoxGeometry(0.032, 0.02, 0.006), M.brass, [0, 0.082, 0.124])); // a tarnished badge
  cap.add(mesh(new THREE.TorusGeometry(0.118, 0.005, 4, 22), M.leather, [0, 0.05, 0], [Math.PI / 2, 0, 0], [1, 1.08, 1])); // chin-strap band
  cap.rotation.x = 0.08; // pulled down at the front
  if (h.model) { cap.scale.set(0.8, 0.95, 0.93); cap.position.set(0, 0.008, 0.012); }
  h.headgear.add(cap);
  const mask = buildMask(h, M.mask);
  h.jawSwing = 0.09; // the cloth stirs a little when he talks
  // ---- the shroud: a ragged cape over the shoulders and back, open at the front ----
  // a lathe profile from hem to collar: it hugs the neck, rounds over the shoulders, then falls
  const prof = [[0.37, -0.5], [0.34, -0.28], [0.31, -0.05], [0.29, 0.1], [0.265, 0.19], [0.22, 0.26], [0.16, 0.31], [0.1, 0.335]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const sg = h.model ? new THREE.LatheGeometry(prof, 26, Math.PI - 2.15, 4.3) : new THREE.LatheGeometry(prof, 20, Math.PI - 1.75, 3.5);
  const sp = sg.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i);
    const v = (y + 0.5) / 0.835; // 0 hem, 1 collar
    const fold = Math.sin(Math.atan2(x, z) * 7 + y * 4) * 0.014 * (1 - v);
    // flatten front-to-back to the torso, pull the front edges in over the collarbones
    // (the people models are broader in the shoulder and deeper in the chest than the plain figure)
    if (h.model) sp.setXYZ(i, x * (1.0 + fold) * (y > 0.15 ? 0.93 : 0.98), y - (y > 0.15 ? 0.05 : 0), z * 0.86 - 0.02 + fold);
    else sp.setXYZ(i, x * (1 + fold), y, z * 0.68 - 0.03 + fold);
  }
  sg.computeVertexNormals();
  const shroud = mesh(sg, M.shroud);
  h.chest.add(shroud);
  // a hood, down, bunched at the nape
  h.chest.add(mesh(new THREE.SphereGeometry(0.1, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.shroud, [0, 0.225, -0.1], [-1.9, 0, 0], [1.25, 0.6, 0.9]));
  // ---- field kit: ammunition pouches, a binocular case ----
  for (const sx of [-0.09, 0.09]) h.hips.add(mesh(new THREE.BoxGeometry(0.075, 0.06, 0.04), M.pouch, [sx, 0.07, 0.14]));
  h.hips.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.11, 8), M.pouch, [-0.2, 0.04, 0.02], [0, 0, 0.1]));
  shadowFace(h);
  return { cap, mask, shroud };
}

// A scoped bolt-action rifle, its forend wrapped in strips of the shroud cloth.
export function buildGhostRifle(T) {
  const M = ghostMaterials();
  const g = buildRifle(T);
  const S = new THREE.Group();
  S.add(mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.3, 12).rotateX(Math.PI / 2), M.blued, [0, 0.088, 0.4]));
  S.add(mesh(new THREE.CylinderGeometry(0.026, 0.019, 0.08, 12).rotateX(Math.PI / 2), M.blued, [0, 0.088, 0.585])); // objective bell
  S.add(mesh(new THREE.CylinderGeometry(0.02, 0.023, 0.06, 12).rotateX(Math.PI / 2), M.blued, [0, 0.088, 0.24])); // eyepiece
  S.add(mesh(new THREE.CircleGeometry(0.024, 12), M.glass, [0, 0.088, 0.626]));
  S.add(mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.03, 8), M.blued, [0, 0.112, 0.42])); // turret
  for (const z of [0.31, 0.5]) S.add(mesh(new THREE.BoxGeometry(0.016, 0.04, 0.02), M.blued, [0, 0.062, z]));
  for (let i = 0; i < 5; i++) S.add(mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.035, 8).rotateX(Math.PI / 2), M.wrap, [0, 0.012, 0.66 + i * 0.07], [0, 0, i * 0.7]));
  g.add(S);
  g.userData.scopeGlint = new THREE.Vector3(0, 0.088, 0.63);
  return g;
}

// The bright pinprick of sunlight off his scope: the only warning before he fires.
export function buildGlint(T) {
  const m = new THREE.SpriteMaterial({ map: T.flash || T.dot, color: new THREE.Color(9, 8.2, 6.5), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(0.01);
  s.visible = false;
  s.renderOrder = 6;
  return s;
}
