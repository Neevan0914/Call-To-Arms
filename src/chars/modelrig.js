import * as THREE from 'three';
import { bakedMeshes } from '../core/assets.js';

// The people. Each one is a uniform (cloth, leather and canvas gear, metal, collar tabs) plus a head
// with its own hands, both skinned to the game's skeleton by scripts/people. This module picks who
// wears what and makes the materials: cloth takes the faction's colour, gear carries its own.

export const HEADS = ['player', 'morrow', 'ashby', 'halvek', 'dravek', 'varek', 'dell', 'hale', 'a', 'b', 'c', 'd', 'e', 'f'];
export const UNIFORM_MODELS = ['velmora', 'kharzan', 'coat', 'officer', 'plain'];

// `cloth` colours are the wool's, `band` the cap band and collar tabs
const WARDROBE = {
  player: { model: 'plain', cloth: [0x6c6145], tabs: 0x7a1b2a },
  velmora: { model: 'velmora', cloth: [0x6f6446, 0x685f45, 0x756848], tabs: 0x7a1b2a, helmet: 'brodie' },
  velmoraOfficer: { model: 'officer', cloth: [0x675c42], tabs: 0x7a1b2a, hat: 'peaked' },
  velmoraQM: { model: 'plain', cloth: [0x6c6145], tabs: 0x7a1b2a, hat: 'side' },
  kharzan: { model: 'kharzan', cloth: [0x575956, 0x515350, 0x5c5d58], tabs: 0xb4532a, helmet: 'flared' },
  kharzanCoat: { model: 'coat', cloth: [0x5b5953, 0x55544f], tabs: 0xb4532a, helmet: 'flared' },
  bandit: { model: 'plain', cloth: [0x5c4330, 0x4a4638, 0x3d3a36, 0x6a5138], tabs: 0x2e2118, hat: 'flat' },
  ghost: { model: 'kharzan', cloth: [0x3b3c38], tabs: 0x2c3130 },
};
// people the story knows by name always wear the same face
const FACES = [
  [/morrow/i, 'morrow'], [/ashby/i, 'ashby'], [/halvek/i, 'halvek'], [/dravek/i, 'dravek'], [/varek/i, 'varek'], [/dell/i, 'dell'], [/hale\b/i, 'hale'],
  [/brannoc/i, 'c'], [/kess/i, 'b'], [/armorer/i, 'f'], [/bandit (leader|chief)/i, 'f'], [/ghost/i, 'dravek'], [/aide/i, 'e'],
];
const CROWDS = { velmora: ['a', 'b', 'c', 'd', 'e', 'hale'], kharzan: ['a', 'b', 'e', 'c', 'f', 'd'], kharzanCoat: ['b', 'c', 'a', 'f'], bandit: ['f', 'varek', 'c', 'b'] };
const OFFICER_HATS = [[/halvek/i, { helmet: 'crested' }], [/dravek/i, { hat: 'peaked' }], [/varek/i, { bare: true }]];

// where a helmet sits on the skull: relative to the head bone
const HELMET_FIT = { pos: [0, 0.047, 0.004], tilt: -0.05, scale: [0.93, 0.95, 0.98] };

const NEAR_ONLY = /^(metal|trim|eyes|brows|lashes)$/;
const NO_SHADOW = /^(metal|trim|eyes|brows|lashes)$/;

function clothMaterial(src, hex) {
  const m = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(m, src);
  m.name = 'cloth';
  m.color.set(hex).multiplyScalar(1.6); // the texture is stored at 1/1.6 so highlights fit
  m.roughness = 0.92;
  m.sheen = 0.3; m.sheenRoughness = 0.8; m.sheenColor = new THREE.Color(0.3, 0.3, 0.27);
  return m;
}
function skinMaterial(src) {
  const m = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(m, src);
  m.name = 'skin';
  m.roughness = 0.56;
  // light bleeding through skin at grazing angles
  m.sheen = 0.35; m.sheenRoughness = 0.5; m.sheenColor = new THREE.Color(0.55, 0.2, 0.13);
  return m;
}

export class People {
  constructor(assets, helmetFor) {
    this.assets = assets;
    this.helmetFor = helmetFor;
    this.sets = new Map();
    this.mats = new Map();
    this.ready = UNIFORM_MODELS.every((k) => assets[`uniform_${k}`]) && HEADS.every((k) => assets[`head_${k}`]);
  }

  // meshes of one GLB: { near: [part], far: [part] }
  parts(key) {
    if (this.sets.has(key)) return this.sets.get(key);
    const near = [], far = [];
    for (const m of bakedMeshes(this.assets[key])) {
      const name = m.name.replace(/_far$/, '');
      const part = { name, geometry: m.geometry, material: m.material, rgb: m.userData && m.userData.rgb };
      (name === m.name ? near : far).push(part);
    }
    // what has no thinned version and still matters at a distance is drawn as it is
    for (const p of near) if (!NEAR_ONLY.test(p.name) && !far.some((f) => f.name === p.name)) far.push(p);
    const s = { near, far };
    this.sets.set(key, s);
    return s;
  }

  material(key, make) {
    if (!this.mats.has(key)) this.mats.set(key, make());
    return this.mats.get(key);
  }

  face(uniform, name, seed) {
    if (uniform === 'player') return 'player';
    const f = FACES.find(([re]) => re.test(name || ''));
    if (f) return f[1];
    const crowd = CROWDS[uniform] || CROWDS.velmora;
    return crowd[Math.floor(seed * 997) % crowd.length];
  }

  // Everything a Humanoid needs to look like someone, or null if the models didn't load.
  modelFor(uniform, { helmet = null, name = '', seed = 0.5 } = {}) {
    const w = WARDROBE[uniform];
    if (!w || !this.ready) return null;
    const own = (OFFICER_HATS.find(([re]) => re.test(name)) || [])[1] || {};
    let headgear = helmet ? { helmet } : own.bare ? {} : own.helmet || own.hat ? own : { helmet: w.helmet, hat: w.hat };
    if (!helmet && uniform === 'bandit' && Math.floor(seed * 577) % 5 < 2) headgear = {}; // some go bareheaded
    const face = this.face(uniform, name, seed), cloth = w.cloth[Math.floor(seed * 331) % w.cloth.length];
    const body = this.parts(`uniform_${w.model}`), head = this.parts(`head_${face}`);
    const hairRgb = (head.near.find((p) => p.rgb) || { rgb: [0.03, 0.02, 0.012] }).rgb;
    const covered = !!headgear.helmet;
    const dress = (p, isHead) => {
      const mat = isHead
        ? this.material(`${face}|${p.name}`, () => {
          if (p.name === 'skin') return skinMaterial(p.material);
          const m = p.material.clone();
          if (p.name === 'hair') { m.color.setRGB(...hairRgb).multiplyScalar(2.2); m.roughness = 0.6; }
          if (p.name === 'whiskers' && face === 'morrow') m.color.setRGB(1.5, 1.2, 0.9); // grey, not sky blue
          if (p.name === 'brows') m.color.setRGB(...hairRgb).multiplyScalar(0.8);
          if (p.name === 'lashes') m.color.setRGB(0.02, 0.014, 0.01);
          return m;
        })
        : p.name === 'cloth' ? this.material(`cloth|${w.model}|${cloth}`, () => clothMaterial(p.material, cloth))
          : p.name === 'trim' ? this.material(`trim|${w.tabs}`, () => { const m = p.material.clone(); m.color.set(w.tabs); return m; })
            : this.material(`${p.name}|gear`, () => p.material);
      return { name: p.name, geometry: p.geometry, material: mat, castShadow: !NO_SHADOW.test(p.name) };
    };
    const lods = ['near', 'far'].map((k) => [
      ...body[k].map((p) => dress(p, false)),
      ...head[k].filter((p) => !(covered && p.name === 'hair')).map((p) => dress(p, true)),
    ]);
    return { lods, headgear: this.headgear(headgear, cloth, w), face };
  }

  headgear({ helmet, hat }, cloth, w) {
    if (helmet) {
      const src = this.helmetFor(helmet);
      if (!src) return null;
      const o = src.clone(true);
      o.position.set(...HELMET_FIT.pos); o.rotation.x = HELMET_FIT.tilt; o.scale.multiply(new THREE.Vector3(...HELMET_FIT.scale));
      return o;
    }
    const src = hat && this.assets[`hat_${hat}`];
    if (!src) return null;
    const o = src.clone(true), col = hat === 'flat' ? 0x2f2a24 : cloth;
    o.traverse((m) => {
      if (!m.isMesh) return;
      const n = m.name.replace(/_\d+$/, '');
      if (n === 'cloth' || n === 'trim') {
        const c = n === 'cloth' ? col : w.tabs;
        m.material = this.material(`hat|${n}|${c}`, () => { const x = m.material.clone(); x.color.set(c); x.vertexColors = n === 'cloth'; return x; });
      }
    });
    return o;
  }
}
