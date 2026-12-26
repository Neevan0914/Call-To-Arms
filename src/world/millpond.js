import * as THREE from 'three';
import { POND, KFORT } from './terrain.js';
import { boxUV, Batcher, M } from './fort.js';
import { bakedMeshes, boundsOf } from '../core/assets.js';
import { mulberry32 } from '../core/noise.js';
import { windify } from './vegetation.js';
import { waterMaterial, boulderGeometry } from './surfaces.js';

// The millpond in the hollow north of Kharsk Keep, where the Seventh draws its water
// (Chapter V). A still pool, a ruined stone mill with a broken wheel, reeds, boulders
// and fallen timber on the slopes around it: the ground the Ghost chooses to fight on.
// Everything here is part of the world from the start; it only matters in Chapter V.
export class Millpond {
  constructor(game) {
    const { scene, terrain, physics, assets } = game;
    const mats = game.fort.mats;
    this.game = game;
    this.group = new THREE.Group();
    scene.add(this.group);
    const H = (x, z) => terrain.getHeight(x, z);
    const C = new THREE.Vector3(POND.x, terrain.pondY, POND.z);
    this.center = C;
    this.waterY = terrain.pondY;
    const rnd = mulberry32(5150);
    const at = (dx, dz, dy = 0) => new THREE.Vector3(C.x + dx, H(C.x + dx, C.z + dz) + dy, C.z + dz);

    // ---- water: dark and still, slow ripples catching the sky ----
    const wg = new THREE.CircleGeometry(1, 64);
    wg.rotateX(-Math.PI / 2);
    wg.scale(POND.rx * 1.45, 1, POND.rz * 1.45);
    // a peaty pool: dark water that mirrors the far bank (on Low, only the sky)
    const { material: wm, ripple, mirror } = waterMaterial({ mirror: game.settings.quality !== 'low' });
    this.ripple = ripple;
    this.water = new THREE.Mesh(wg, wm);
    this.water.receiveShadow = true;
    this.water.name = 'millpond';
    this.water.position.copy(C);
    if (mirror) {
      this.water.add(mirror.target);
      // the mirror image skips the grass: far too many blades for a reflection
      mirror.reflector.getVirtualCamera(game.camera).layers.set(0);
    }
    this.group.add(this.water);

    const B = new Batcher();
    this.colliders = [];
    const solid = (min, max, type) => { physics.addBox(min, max, type, 'millpond'); };

    // ---- the ruined mill on the east bank ----
    const mx = C.x + POND.rx + 5.5, mz = C.z + 1;
    const my = H(mx, mz);
    const wall = (lx0, lz0, lx1, lz1, h, th = 0.7) => {
      const x0 = mx + Math.min(lx0, lx1), x1 = mx + Math.max(lx0, lx1), z0 = mz + Math.min(lz0, lz1), z1 = mz + Math.max(lz0, lz1);
      const w = Math.max(th, x1 - x0), d = Math.max(th, z1 - z0);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const base = Math.min(H(x0, z0), H(x1, z1), H(cx, cz)) - 0.6;
      const top = my + h;
      B.add(boxUV(w, top - base, d, 2.4), mats.stone, M(cx, (top + base) / 2, cz));
      solid(new THREE.Vector3(cx - w / 2, -50, cz - d / 2), new THREE.Vector3(cx + w / 2, top, cz + d / 2), 'stone');
    };
    wall(-3.5, -3, -3.5, 3, 3.4); // west wall, facing the water (the wheel hangs off it)
    wall(-3.5, 3, 1.2, 3, 2.6); // north wall, broken short
    wall(3.5, -0.5, 3.5, 3, 1.4); // east stump
    wall(-3.5, -3, 0.4, -3, 1.9); // south wall, half fallen
    // rubble and a fallen roof beam
    for (let i = 0; i < 14; i++) {
      const rx = mx + (rnd() - 0.5) * 9, rz = mz + (rnd() - 0.5) * 8;
      const s = 0.25 + rnd() * 0.45;
      B.add(boxUV(s * 1.4, s, s, 1.2), mats.stone, M(rx, H(rx, rz) + s * 0.3, rz, rnd() * 0.5, rnd() * 3, rnd() * 0.5));
    }
    B.add(boxUV(0.3, 0.3, 7.5, 3), mats.plank, M(mx + 0.5, my + 1.1, mz + 0.4, 0.28, 0.35, 0.1));
    B.add(boxUV(0.26, 0.26, 5.5, 3), mats.plank, M(mx - 1.5, my + 0.5, mz - 1.2, -0.12, 1.4, 0.05));
    // the broken waterwheel, half in the water
    const wheel = new THREE.Group();
    const rim = new THREE.TorusGeometry(1.9, 0.09, 6, 28);
    const rimMesh = new THREE.Mesh(rim, mats.plank);
    wheel.add(rimMesh);
    const rim2 = rimMesh.clone(); rim2.position.z = 0.7; wheel.add(rim2);
    for (let i = 0; i < 10; i++) {
      if (i === 3 || i === 7) continue; // broken paddles
      const a = (i / 10) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.1, 3.7, 0.1), mats.plank);
      spoke.rotation.z = a; spoke.position.z = 0.35 * (i % 2);
      wheel.add(spoke);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.8), mats.plank);
      pad.position.set(Math.cos(a) * 1.9, Math.sin(a) * 1.9, 0.35); pad.rotation.z = a;
      wheel.add(pad);
    }
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.4, 8).rotateX(Math.PI / 2), mats.dark || mats.plank);
    axle.position.z = 0.35; wheel.add(axle);
    wheel.position.set(mx - 4.6, this.waterY + 0.9, mz - 0.9);
    wheel.rotation.set(0.08, Math.PI / 2, 0.35);
    wheel.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.group.add(wheel);
    this.wheel = wheel;

    // ---- boulders and fallen timber: cover on every side of the hollow ----
    // rock models, measured so a "size 1.5" boulder is ~1.25 m tall and ~2.5 m across: chest-high cover
    const rockVars = ['rock_boulder', 'rock_cluster'].filter((k) => assets[k]).map((k) => {
      const parts = bakedMeshes(assets[k]);
      const b = boundsOf(parts), sz = b.getSize(new THREE.Vector3());
      return { parts, minY: b.min.y, sx: 1 / Math.max(0.01, Math.max(sz.x, sz.z)), sy: 1 / Math.max(0.01, sz.y) };
    });
    const rock = (pos, s, ry) => {
      if (rockVars.length) {
        const v = rockVars[Math.floor(rnd() * rockVars.length)];
        const w = s * 1.65, hgt = s * 0.74;
        for (const pt of v.parts) {
          const m = new THREE.Mesh(pt.geometry, pt.material);
          m.scale.set(w * v.sx, hgt * v.sy, w * v.sx);
          m.position.copy(pos).add(new THREE.Vector3(0, -v.minY * hgt * v.sy - 0.15, 0)); m.rotation.y = ry;
          m.castShadow = true; m.receiveShadow = true;
          this.group.add(m);
        }
      } else {
        B.add(boulderGeometry(Math.floor(ry * 100)).scale(s, s * 0.75, s), mats.rock, M(pos.x, pos.y + s * 0.3, pos.z, 0, ry, 0));
      }
      physics.addCircle(pos.x, pos.z, s * 0.75, s * 0.72, 'stone');
    };
    const log = (pos, len, ry) => {
      B.add(new THREE.CylinderGeometry(0.38, 0.45, len, 9).rotateZ(Math.PI / 2), mats.bark, M(pos.x, pos.y + 0.32, pos.z, 0, ry, 0));
      const dir = new THREE.Vector3(Math.cos(ry), 0, -Math.sin(ry));
      for (let k = -2; k <= 2; k++) physics.addCircle(pos.x + dir.x * k * len * 0.2, pos.z + dir.z * k * len * 0.2, 0.5, 0.75, 'wood');
    };
    // where the Ghost shoots from: behind a boulder, the rock between him and the water
    const NESTS = [[2, 22], [-16, 19], [18, 17], [-27, 4], [31, 4], [-8, 33], [12, 34]];
    this.nests = NESTS.map(([nx, nz], i) => {
      const pos = at(nx, nz);
      const toC = new THREE.Vector3(C.x - pos.x, 0, C.z - pos.z).normalize();
      const s = 1.35 + rnd() * 0.4;
      const rp = pos.clone().addScaledVector(toC, s + 1.0);
      rp.y = H(rp.x, rp.z);
      rock(rp, s, rnd() * 6);
      return { pos, face: C.clone(), i };
    });
    // the player's side: rocks and timber on the south slope
    for (const [x, z, s] of [[-9, -12, 1.4], [9, -13, 1.6], [-21, -6, 1.3], [22, -7, 1.5], [-2, -24, 1.2]]) rock(at(x, z), s, rnd() * 6);
    log(at(1, -17), 6.5, 0.2);
    log(at(-15, -17), 5.5, 1.1);
    log(at(16, -19), 5, -0.6);
    log(at(-20, 12), 6, 2.0);

    // ---- reeds along the waterline ----
    const reed = new THREE.ConeGeometry(0.02, 1, 3, 1, true);
    reed.translate(0, 0.5, 0);
    const reedMat = new THREE.MeshStandardMaterial({ color: 0x6b6a3e, roughness: 0.85, side: THREE.DoubleSide });
    windify(reedMat, game.vegetation.uniforms, 0.09, 1.2, 0.5);
    const reeds = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3();
    for (let i = 0; i < 900; i++) {
      const a = rnd() * Math.PI * 2, r = 0.82 + rnd() * 0.32;
      const x = C.x + Math.cos(a) * POND.rx * r, z = C.z + Math.sin(a) * POND.rz * r;
      if (x > mx - 4.2 && Math.abs(z - mz) < 4) continue; // clear in front of the wheel
      const y = H(x, z);
      if (y < this.waterY - 0.35 || y > this.waterY + 0.6) continue;
      const h = 0.7 + rnd() * 0.9;
      e.set((rnd() - 0.5) * 0.3, rnd() * 6, (rnd() - 0.5) * 0.3); q.setFromEuler(e); sc.set(1, h, 1);
      reeds.push(m4.compose(new THREE.Vector3(x, Math.max(y, this.waterY - 0.2), z), q, sc).clone());
    }
    if (reeds.length) {
      const im = new THREE.InstancedMesh(reed, reedMat, reeds.length);
      reeds.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = false; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.group.add(im);
    }
    B.build(this.group);

    // ---- story spots ----
    // the water's edge along a line from the centre: first ground no more than a hand above the water
    const edge = (dx, dirZ) => {
      for (let k = 2.2; k > 0.3; k -= 0.02) {
        const z = C.z + dirZ * POND.rz * k;
        if (H(C.x + dx, z) < this.waterY + 0.3) return at(dx, dirZ * POND.rz * (k + 0.04));
      }
      return at(dx, dirZ * POND.rz);
    };
    this.spots = {
      fill: edge(0, -1), // the south shore, below the keep
      ghostShore: edge(1, 1), // across the water, filling his own canteen
      approach: at(0, -22),
      escape: at(-4, 44), // over the north ridge
      defeatGhost: at(5, 16), // the open bank north of the water, where it ends
      defeatPlayer: at(5, 11.4),
    };
  }

  // The mirror image costs a second drawing of the whole scene, even with the pond out of sight
  // behind hills or walls (only the edges of the view are tested). So: nothing from far away, and
  // no water while the keep's north wall stands between it and the camera.
  cull(cp) {
    const K = this.game.kfort, C = this.center;
    this.group.visible = Math.hypot(cp.x - C.x, cp.z - C.z) < 300;
    this.water.visible = !(cp.y < K.y0 + 6 && cp.z < K.center.z + KFORT.half - 2 && Math.abs(cp.x - K.center.x) < KFORT.half - 2);
  }
}
