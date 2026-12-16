import * as THREE from 'three';
import { clamp, damp, lerp, easeInOut } from '../core/utils.js';
import { HIP_Y } from './humanoid.js';

// The Ghost's body language. Everything here is about one idea: he is never in a hurry.
//
// Posture   chest up, chin raised a touch, no fidgeting; a slow, deep breath you can see
//           in the cold air, a little cloud from under the visor every few seconds.
// Gaze      his head turns on its own clock, slower than anyone else's, and once it finds
//           you it stays on you: while he walks, while he works the bolt, while he talks.
// Gestures  two fingers to the cap brim (greeting, farewell); a slow appraising tilt of the
//           head; a glance down at a wound and straight back up; a roll of the shoulders and
//           a crack of the neck; the bolt worked in one clean, practised motion; a breath out
//           before the shot.
// Stances   'stand' (default), 'carry' (rifle slung on his back, left hand on the sling,
//           the walk of a man out for a stroll), 'oneKnee' (beaten: one knee down, forearm on
//           the other, head bowed, until he decides to look up).
//
// A layer on top of the shared soldier skeleton: Humanoid.extraPose runs after the normal
// pose, so the walk cycle, aiming and IK still work and other soldiers are untouched.

const GESTURES = {
  capTouch: 2.4, tilt: 1.8, glance: 1.3, neckCrack: 1.1, shrug: 1.3, bolt: 0.95, exhale: 0.9, nod: 1.0,
};

// 0 -> 1 -> 0 envelope over a gesture's life: `inF` and `outF` are the fractions spent rising and falling
const env = (u, inF = 0.3, outF = 0.3) => (u < inF ? easeInOut(u / inF) : u > 1 - outF ? easeInOut((1 - u) / outF) : 1);

export class GhostPresence {
  constructor(game, G) {
    this.game = game;
    this.G = G;
    this.h = G.h;
    this.g = {}; // active gestures: name -> elapsed
    this.stance = 'stand';
    this.knee = 0; // oneKnee weight
    this.carry = 0; // carry weight
    this.bow = 0; // head bowed (beaten)
    this.scan = false; // searching for you: a slow sweep of the head
    this.still = 0; // aiming stillness: breathing held
    this._yaw = 0; this._pitch = 0;
    this._breathT = 1.5;
    this._lastPhase = 0;
    this._v = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this.h.extraPose = (dt, h) => this.pose(dt, h);
  }

  play(name) {
    if (!(name in GESTURES)) return;
    if (name === 'bolt' && this.h.a.weapon !== 'rifle') return;
    if (name === 'capTouch' && this.h.a.weapon !== 'none') return;
    this.g[name] = 0;
    if (name === 'neckCrack') {
      const A = this.game.audio, p = this.G.position.clone().setY(this.G.position.y + 1.6);
      if (A.enabled) for (const t of [0.2, 0.62]) setTimeout(() => A._noiseBurst(A._spatial(p, 4).node, { dur: 0.04, type: 'bandpass', f0: 2400, f1: 1500, q: 5, gain: 0.35 }), t * 1000);
    }
  }
  playing(name) { return name in this.g; }
  _k(name, inF, outF) {
    if (!(name in this.g)) return 0;
    return env(clamp(this.g[name] / GESTURES[name], 0, 1), inF, outF);
  }

  setStance(s) { this.stance = s; }

  // called each frame from the humanoid's update, after its own pose
  pose(dt, h) {
    const a = h.a, G = this.G;
    if (a.dead) return;
    for (const n of Object.keys(this.g)) { this.g[n] += dt; if (this.g[n] >= GESTURES[n]) delete this.g[n]; }
    this.knee = damp(this.knee, this.stance === 'oneKnee' ? 1 : 0, 3.2, dt);
    this.carry = damp(this.carry, this.stance === 'carry' ? 1 : 0, 6, dt);
    const t = h.t;
    const armed = a.weapon === 'rifle';
    const moving = (a.speed || 0) > 0.4;

    // ---- posture: upright, chest out, a slow deep breath (held while he aims) ----
    this.still = damp(this.still, a.aim > 0.6 ? 1 : 0, 5, dt);
    const breath = Math.sin(t * 1.05) * 0.016 * (1 - this.still);
    const upright = 1 - this.knee;
    h.spine.rotation.x -= 0.04 * upright * (1 - a.crouch);
    h.chest.rotation.x += -0.05 * upright + breath;
    // exhale before the shot: the shoulders settle
    const ex = this._k('exhale', 0.35, 0.5);
    h.chest.rotation.x += ex * 0.07;
    // shrug: shoulders rolled up and back
    const sh = this._k('shrug', 0.35, 0.45);
    h.chest.rotation.x -= sh * 0.12;
    h.spine.rotation.x -= sh * 0.05;

    // ---- one knee: beaten, but deciding when to look up ----
    if (this.knee > 0.01) {
      const k = this.knee;
      h.hips.position.y = lerp(h.hips.position.y, 0.5, k);
      h.thR.rotation.x = lerp(h.thR.rotation.x, 0.12, k); h.knR.rotation.x = lerp(h.knR.rotation.x, 1.6, k); h.ftR.rotation.x = lerp(h.ftR.rotation.x, 0.75, k);
      h.thL.rotation.x = lerp(h.thL.rotation.x, -1.42, k); h.knL.rotation.x = lerp(h.knL.rotation.x, 1.42, k); h.ftL.rotation.x = lerp(h.ftL.rotation.x, 0.0, k);
      h.thL.rotation.z = lerp(h.thL.rotation.z, -0.18, k);
      h.spine.rotation.x += 0.22 * k;
      if (!armed) {
        // left forearm across the raised knee, right hand on the thigh
        h._freeArm(h.shL, h.elL, 1, lerp(h.shL.rotation.x, -0.42, k), lerp(0.1, -0.12, k), lerp(0.25, 0.95, k));
        h._freeArm(h.shR, h.elR, -1, lerp(h.shR.rotation.x, -0.35, k), 0.12, lerp(0.25, 0.7, k));
      }
    }
    void HIP_Y;

    // ---- carry: rifle on his back, left hand resting on the sling at the chest ----
    if (this.carry > 0.01 && !armed) {
      const c = this.carry;
      const sw = moving ? Math.sin(a.phase) * 0.22 : 0;
      h._freeArm(h.shL, h.elL, 1, lerp(h.shL.rotation.x, -0.55, c), lerp(0, -0.12, c), lerp(0.3, 1.95, c));
      h._freeArm(h.shR, h.elR, -1, lerp(h.shR.rotation.x, sw * 0.7 + 0.04, c), 0.06, lerp(0.25, 0.32, c));
    }

    // ---- two fingers to the brim of the cap ----
    const ct = this._k('capTouch', 0.32, 0.36);
    if (ct > 0 && !armed) {
      h._freeArm(h.shR, h.elR, -1, lerp(h.shR.rotation.x, -2.45, ct), lerp(0.1, 0.42, ct), lerp(0.3, 2.3, ct));
      h.handR.rotation.set(0, 0, -0.5 * ct);
    }

    // ---- the bolt: up, back, forward, down, without looking away ----
    const bt = 'bolt' in this.g ? clamp(this.g.bolt / GESTURES.bolt, 0, 1) : -1;
    if (bt >= 0 && armed && h.weaponModel) {
      const m = h.mount.matrix;
      const grip = this._v.copy(h.weaponModel.userData.gripR).applyMatrix4(m);
      // bolt knob (right side of the receiver), pulled back at mid-stroke, then home
      const pull = Math.sin(clamp((bt - 0.25) / 0.5, 0, 1) * Math.PI);
      const knob = this._b.set(-0.075, 0.04 + 0.03 * pull, 0.33 - 0.1 * pull).applyMatrix4(m);
      const reach = bt < 0.2 ? easeInOut(bt / 0.2) : bt > 0.8 ? easeInOut((1 - bt) / 0.2) : 1;
      grip.lerp(knob, reach);
      h._ik(h.shR, h.elR, h.shR.position, grip, this._b.set(-0.6, -0.35, -0.2).add(h.shR.position));
    }

    // ---- the gaze: slow to turn, and then it stays on you ----
    let ty = 0, tp = 0;
    if (G.lookAt && !this.scan) {
      h.root.updateMatrixWorld();
      const lt = this._v.copy(G.lookAt);
      h.root.worldToLocal(lt);
      ty = clamp(Math.atan2(lt.x, lt.z), -1.25, 1.25);
      tp = clamp(Math.atan2(lt.y - 1.62 + (a.crouch || 0) * 0.5 + this.knee * 0.45, Math.hypot(lt.x, lt.z)), -0.6, 0.6);
    } else if (this.scan) {
      ty = Math.sin(t * 0.55) * 0.55 + Math.sin(t * 0.21) * 0.2;
      tp = -0.05;
    }
    this._yaw = damp(this._yaw, ty, moving ? 3.2 : 2.2, dt);
    this._pitch = damp(this._pitch, tp, 2.6, dt);
    let hx = -this._pitch * 0.5 - 0.05 * upright, hy = this._yaw * 0.45, hz = 0;
    let nx = -this._pitch * 0.5, ny = this._yaw * 0.55;
    if (a.talk > 0) { nx += Math.sin(t * 3.2) * 0.012; } // he barely moves when he speaks
    // appraising tilt
    const ti = this._k('tilt', 0.35, 0.35);
    hz += ti * 0.2; hy += ti * 0.08; hx += ti * 0.04;
    // a glance down at the wound, and back
    const gl = this._k('glance', 0.25, 0.45);
    hx += gl * 0.42; hy += gl * 0.55; ny += gl * 0.2;
    // nod
    const nd = 'nod' in this.g ? Math.sin(clamp(this.g.nod / GESTURES.nod, 0, 1) * Math.PI) : 0;
    hx += nd * 0.16;
    // neck crack: left, right
    if ('neckCrack' in this.g) {
      const u = this.g.neckCrack / GESTURES.neckCrack;
      hz += (u < 0.5 ? Math.sin(u / 0.5 * Math.PI) * 0.3 : -Math.sin((u - 0.5) / 0.5 * Math.PI) * 0.3);
    }
    // cap touch dips the head a fraction
    hx += ct * 0.08;
    // beaten: bowed, until he chooses to look up
    hx += this.bow * 0.5; nx += this.bow * 0.35;
    h.neck.rotation.set(nx, ny, 0);
    h.head.rotation.set(hx, hy, hz);
  }

  // per-frame extras outside the skeleton: breath in the cold, footfalls
  update(dt) {
    const g = this.game, G = this.G, h = this.h;
    if (!G.alive || !h.root.visible) return;
    // breath: a small cloud from under the visor
    this._breathT -= dt;
    if (this._breathT <= 0) {
      this._breathT = 3.4 + Math.random() * 0.8 - this.still * 1.5;
      const m = this._v.set(0, -0.05, 0.13).applyMatrix4(h.head.matrixWorld);
      const f = this._b.set(0, 0, 1).transformDirection(h.head.matrixWorld);
      for (let i = 0; i < 4; i++) {
        g.effects.smoke.emit(m.x, m.y, m.z, f.x * 0.35 + (Math.random() - 0.5) * 0.08, 0.06 + Math.random() * 0.05, f.z * 0.35 + (Math.random() - 0.5) * 0.08,
          1.5 + Math.random() * 0.6, 0.1, 0.55, 0.92, 0.93, 0.95, 0.075, 1.8, -0.02, 0.3);
      }
    }
    // footfalls: heavy, unhurried, audible when he's close
    const ph = h.a.phase, sp = h.a.speed || 0;
    if (sp > 0.5) {
      const s0 = Math.sin(this._lastPhase), s1 = Math.sin(ph);
      if ((s0 < 0) !== (s1 < 0) && G.position.distanceTo(g.camera.position) < 30) g.audio.footstep('grass', G.position, sp > 3.5 ? 1.1 : 1.35);
    }
    this._lastPhase = ph;
  }
}
