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
// a weathered peaked cap worn low, its visor throwing his whole face into shadow (no one
// knows what he looks like), a ragged ash-grey shroud over the shoulders and back, and a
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
  };
  for (const k of ['shroud', 'cap', 'wrap']) MATS[k].emissiveNode = RIM_COL.mul(rimTerm());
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

// The face under the visor: everything on his own body from just below the chin up is
// darkened, as if the cap's shadow swallows it whatever the light does. His materials are
// cloned so other soldiers sharing the model are untouched.
function shadowFace(h) {
  const headY = uniform(0).onRenderUpdate(() => { h.head.updateWorldMatrix(true, false); return h.head.matrixWorld.elements[13]; });
  const dark = smoothstep(headY.sub(0.2), headY.sub(0.13), positionWorld.y);
  const k = mix(float(1), float(0.045), dark);
  const done = new Map();
  h.root.traverse((o) => {
    if (!o.isMesh || o.userData.ghostKit) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const out = mats.map((m) => {
      if (!done.has(m)) {
        const c = m.clone();
        if (/^(skin|eyes|hair|brows|lashes|whiskers)$/.test(m.name)) { c.sheen = 0; c.specularIntensity = 0; c.envMapIntensity = 0; c.roughness = 1; } // nothing glints under there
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
  return { cap, shroud };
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
