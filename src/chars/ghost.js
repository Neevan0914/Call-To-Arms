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
// It is a closed sleeve round the head, shaped to sit just off his own face (the `dravek` head).
// Its origin is level with the upper lip, in the middle of the neck; MASK_AT puts that on the head bone.
const MASK_AT = [0, -0.048, -0.03];
// from the bridge of the nose down to the collar: [height, front, half width, back]
const MASK_ROWS = [
  [0.03, 0.137, 0.091, -0.082], [0.005, 0.146, 0.092, -0.084], [-0.02, 0.15, 0.09, -0.083], [-0.045, 0.15, 0.082, -0.08],
  [-0.068, 0.146, 0.073, -0.076], [-0.084, 0.126, 0.067, -0.073], [-0.1, 0.1, 0.065, -0.07], [-0.118, 0.085, 0.064, -0.066],
];
function maskGeometry() {
  const na = 72, ny = 30, pos = [], uv = [], idx = [];
  const front = new THREE.CatmullRomCurve3(MASK_ROWS.map(([y, f, w]) => new THREE.Vector3(w, y, f)));
  const back = new THREE.CatmullRomCurve3(MASK_ROWS.map(([y, , w, r]) => new THREE.Vector3(w, y, r)));
  const F = new THREE.Vector3(), B = new THREE.Vector3(), MID = 0.015;
  for (let j = 0; j <= ny; j++) {
    const k = j / ny;
    front.getPoint(k, F); back.getPoint(k, B);
    for (let i = 0; i <= na; i++) {
      const a = (i / na * 2 - 1) * Math.PI, c = Math.cos(a), x = F.x * Math.sin(a), ahead = Math.max(0, c);
      let z = c >= 0 ? MID + (F.z - MID) * Math.pow(c, 0.62) : MID + (B.z - MID) * Math.pow(-c, 0.8);
      // the top edge rides over the nose, dips across the cheeks and falls away towards the nape
      const y = F.y - (1 - k) * (0.012 * Math.min(1, Math.abs(x) / 0.05) * ahead + 0.03 * Math.max(0, -c));
      // the nose lifts the cloth like a tent pole, easing out over the mouth
      const down = THREE.MathUtils.clamp((0.03 - y) / 0.028, 0, 1), fade = THREE.MathUtils.smoothstep(y, -0.05, 0);
      z += (0.012 + 0.009 * down) * fade * Math.exp(-((x / (0.013 + 0.012 * down)) ** 2)) * ahead;
      // soft creases, pulled from the nose back towards the ears, and slack bunching under the chin
      const slack = THREE.MathUtils.smoothstep(k, 0.05, 0.9);
      const crease = Math.sin(y * 260 + Math.abs(x) * 70 + Math.sin(a * 3) * 0.8) * (0.0009 + 0.0016 * slack);
      const r = Math.hypot(x, z - MID) || 1;
      pos.push(x + x / r * crease, y, z + (z - MID) / r * crease);
      uv.push(i / na * 6, k * 1.6);
    }
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < na; i++) {
    const a = j * (na + 1) + i, b = a + na + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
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
  // ---- the mask; behind it his jaw barely moves when he talks, so nothing pushes through ----
  const mask = mesh(maskGeometry(), M.mask);
  if (h.model) mask.position.set(...MASK_AT);
  else { mask.position.set(0, -0.026, -0.018); mask.scale.set(1.2, 1, 1); } // the plain figure's rounder head
  h.head.add(mask);
  h.jawSwing = 0.03;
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
