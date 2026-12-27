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
// a weathered peaked cap worn low, a dented tin mask painted bone white with nothing but
// darkness behind the eyes, a ragged ash-grey shroud over the shoulders and back, and a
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

// ---- the mask ----
// A face beaten out of tin and painted bone white, long since chipped, cracked and gone grimy.
// Shaped to stand a few millimetres off his own face (the `dravek` head) all the way round.
// Its origin is level with the upper lip, in the middle of the neck; MASK_AT puts that on the head bone.
const MASK_AT = [0, -0.048, -0.03];
const MASK = { top: 0.092, bottom: -0.08, eyeX: 0.031, eyeY: 0.043 };
// outline and depth from forehead to chin: [height, half width, depth at the middle, depth at the edge]
const MASK_ROWS = [
  [0.092, 0.058, 0.143, 0.088], [0.07, 0.069, 0.149, 0.07], [0.043, 0.073, 0.149, 0.058], [0.015, 0.074, 0.149, 0.05],
  [-0.01, 0.071, 0.15, 0.05], [-0.035, 0.064, 0.15, 0.052], [-0.06, 0.049, 0.148, 0.07], [-0.074, 0.034, 0.143, 0.094], [-0.08, 0.016, 0.138, 0.122],
];
const maskOutline = new THREE.CatmullRomCurve3(MASK_ROWS.map(([y, w]) => new THREE.Vector3(w, y, 0)));
const maskDepth = new THREE.CatmullRomCurve3(MASK_ROWS.map(([y, , mid, edge]) => new THREE.Vector3(mid, y, edge)));
function maskRow(k, a = new THREE.Vector3(), b = new THREE.Vector3()) {
  maskOutline.getPoint(k, a); maskDepth.getPoint(k, b);
  return [a.y, a.x, b.x, b.z];
}
const bump = (x, y, cx, cy, rx, ry) => Math.exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2);

function maskGeometry() {
  const nx = 48, ny = 52, pos = [], uv = [], idx = [];
  for (let j = 0; j <= ny; j++) {
    const [y, w, mid, edge] = maskRow(j / ny);
    for (let i = 0; i <= nx; i++) {
      const a = (i / nx * 2 - 1) * Math.PI / 2, x = w * Math.sin(a), ax = Math.abs(x);
      let z = edge + (mid - edge) * Math.pow(Math.cos(a), 0.62);
      const nose = THREE.MathUtils.clamp((0.05 - y) / 0.052, 0, 1); // the ridge grows towards the tip, then stops short
      z += 0.021 * nose * Math.exp(-((x / (0.007 + 0.007 * nose)) ** 2)) * THREE.MathUtils.smoothstep(y, -0.018, -0.002);
      z += 0.006 * bump(ax, y, 0.03, 0.064, 0.026, 0.009); // brow
      z -= 0.005 * bump(ax, y, MASK.eyeX, MASK.eyeY - 0.002, 0.017, 0.012); // eye sockets
      z += 0.005 * bump(ax, y, 0.045, 0.012, 0.018, 0.014); // cheekbones
      z += 0.003 * bump(x, y, 0, -0.064, 0.018, 0.012); // chin
      pos.push(x, y, z);
      uv.push(x / 0.16 + 0.5, (y - MASK.bottom) / (MASK.top - MASK.bottom));
    }
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + nx + 1;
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
  const W = 512, H = 550, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const px = (mx) => (mx / 0.16 + 0.5) * W, py = (my) => (MASK.top - my) / (MASK.top - MASK.bottom) * H;
  const seeded = ((s) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; })(41); // the same mask every time
  x.fillStyle = '#9d988a'; x.fillRect(0, 0, W, H);
  // old paint: blotches, and grime in the hollows
  for (let i = 0; i < 420; i++) {
    x.fillStyle = seeded() < 0.55 ? 'rgba(120,112,92,0.06)' : 'rgba(196,190,174,0.07)';
    const r = 6 + seeded() * 34;
    x.beginPath(); x.ellipse(seeded() * W, seeded() * H, r, r * (0.4 + seeded() * 0.6), seeded() * 3, 0, 6.3); x.fill();
  }
  const soot = (mx, my, rx, ry, a) => {
    x.save(); x.translate(px(mx), py(my)); x.scale(rx / 0.16 * W, ry / 0.172 * H);
    const g = x.createRadialGradient(0, 0, 0.1, 0, 0, 1);
    g.addColorStop(0, `rgba(30,27,22,${a})`); g.addColorStop(1, 'rgba(30,27,22,0)');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, 1, 0, 6.3); x.fill(); x.restore();
  };
  for (const s of [-1, 1]) {
    soot(s * MASK.eyeX, MASK.eyeY, 0.032, 0.026, 0.85);
    soot(s * 0.016, 0.0, 0.012, 0.016, 0.4);
    soot(s * 0.072, -0.01, 0.022, 0.09, 0.55);
    // rain and soot have run down from the eyes
    for (let i = 0; i < 5; i++) {
      const sx = px(s * (MASK.eyeX - 0.011 + i * 0.0055)), y0 = py(MASK.eyeY - 0.006), len = 40 + seeded() * 110;
      const g = x.createLinearGradient(0, y0, 0, y0 + len);
      g.addColorStop(0, 'rgba(34,30,24,0.55)'); g.addColorStop(1, 'rgba(34,30,24,0)');
      x.fillStyle = g; x.fillRect(sx, y0, 2 + seeded() * 4, len);
    }
  }
  soot(0, -0.036, 0.04, 0.012, 0.35); // where a mouth would be
  // the brow sits under the visor, and stays dim
  const top = x.createLinearGradient(0, 0, 0, py(0.045));
  top.addColorStop(0, 'rgba(18,17,15,0.85)'); top.addColorStop(1, 'rgba(18,17,15,0)');
  x.fillStyle = top; x.fillRect(0, 0, W, H);
  // chips down to the bare metal, thickest round the edge
  for (let i = 0; i < 90; i++) {
    const a = seeded() * 6.3, k = i < 60 ? 0.84 + seeded() * 0.18 : seeded() * 0.8;
    const cx = px(Math.cos(a) * 0.072 * k), cy = py(0.006 + Math.sin(a) * 0.084 * k), r = 1.5 + seeded() * (i < 60 ? 8 : 4);
    x.fillStyle = seeded() < 0.6 ? '#4a463e' : '#5d4633';
    x.beginPath();
    for (let n = 0; n < 7; n++) { const b = n / 7 * 6.3, q = r * (0.5 + seeded() * 0.7); x.lineTo(cx + Math.cos(b) * q, cy + Math.sin(b) * q); }
    x.fill();
  }
  // one long crack, from the brow through the left eye to the jaw
  const crack = [[0.046, 0.085], [0.041, 0.071], [0.044, 0.06], [0.034, 0.044], [0.04, 0.026], [0.035, 0.012], [0.043, -0.004], [0.038, -0.02], [0.042, -0.032]];
  const line = (pts, w, col) => { x.strokeStyle = col; x.lineWidth = w; x.lineJoin = 'round'; x.beginPath(); pts.forEach(([a, b]) => x.lineTo(px(a), py(b))); x.stroke(); };
  line(crack, 5, 'rgba(60,54,44,0.5)'); line(crack, 2.2, '#191612');
  line([[0.04, 0.026], [0.051, 0.018], [0.056, 0.006]], 1.8, '#191612');
  line([[0.043, -0.004], [0.031, -0.012]], 1.6, '#191612');
  // openings, cut right through: two narrow eyes and a row of breathing slits
  x.globalCompositeOperation = 'destination-out';
  for (const s of [-1, 1]) {
    x.beginPath();
    x.moveTo(px(s * 0.0165), py(MASK.eyeY - 0.004));
    x.quadraticCurveTo(px(s * 0.029), py(MASK.eyeY + 0.0095), px(s * 0.0465), py(MASK.eyeY + 0.003));
    x.quadraticCurveTo(px(s * 0.033), py(MASK.eyeY - 0.0105), px(s * 0.0165), py(MASK.eyeY - 0.004));
    x.fill();
  }
  for (let i = -3; i <= 3; i++) {
    const h = 0.0105 - Math.abs(i) * 0.0012;
    x.beginPath(); x.ellipse(px(i * 0.0068), py(-0.036), 0.00115 / 0.16 * W, h / 0.172 * H, 0, 0, 6.3); x.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.08 });
}

function buildMask(M) {
  const g = new THREE.Group();
  g.add(mesh(maskGeometry(), M.mask));
  // the strap that holds it on, from temple to temple round the back of the head
  const strap = new THREE.CatmullRomCurve3([[-0.071, 0.052, 0.066], [-0.077, 0.056, 0.03], [-0.075, 0.056, -0.015], [-0.05, 0.05, -0.058], [0, 0.046, -0.076],
    [0.05, 0.05, -0.058], [0.075, 0.056, -0.015], [0.077, 0.056, 0.03], [0.071, 0.052, 0.066]].map((p) => new THREE.Vector3(...p)));
  const sg = new THREE.TubeGeometry(strap, 40, 0.0045, 6);
  g.add(mesh(sg, M.leather));
  return g;
}

// The face behind the mask: everything on his own body from just below the chin up is
// darkened, so the eyeholes show nothing whatever the light does. His materials are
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
  // ---- the mask; behind it his jaw barely moves when he talks, so nothing pushes through ----
  const mask = buildMask(M);
  if (h.model) mask.position.set(...MASK_AT);
  else { mask.position.set(0, -0.026, -0.018); mask.scale.set(1.25, 1, 1); } // the plain figure's rounder head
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
