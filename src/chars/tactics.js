import * as THREE from 'three';
import { inBounds } from '../world/nav.js';
import { clamp, rand } from '../core/utils.js';

// How an 'assault' rifleman fights once his scripted route is done:
//   approach  no line of fire: follow a route toward the target
//   flank     swing wide round the target's side while the others keep it busy
//   move      run to a piece of cover
//   cover     hide, lean or stand up to shoot, hide again; after a few turns, move up
//   open      no cover here, or too close for it: shoot on the move
//
// Fair by design: a man who is flanking or running doesn't shoot; only a third of a group
// (three at most) flanks at a time; flankers come in from the side, not from behind; and
// anyone who has just got into position or leaned out takes a moment to aim first.
const FLANK_MAX = 3;
const FLANK_AIM = 1.2; // seconds before a flanker's first shot

export class Tactics {
  constructor(soldier) {
    this.s = soldier;
    this.out = { moveTo: null, speed: 0, face: false, aim: 0, crouch: 0, fire: false };
    this.flankCd = rand(0, 3);
    this.hurtCd = 0;
    this.reset();
  }

  reset() {
    this.mode = 'approach';
    this.cover = null;
    this.path = null;
    this.vantage = null;
    this.modeT = 0;
    this.peeking = false;
    this.cycles = 0;
    this.coverCd = 0;
    this.wantFlank = null;
    this.unreachable = null;
    this.boxedIn = false;
    this.vantageCd = 0;
    this.lostT = 0;
    this.stuckT = 0;
    this.stuckN = 0;
    this.stuckPos = this.stuckPos || new THREE.Vector3();
    this.stuckPos.copy(this.s.position);
  }

  _set(mode) { this.mode = mode; this.vantage = null; this.peeking = false; this.modeT = 0; this.stuckT = 0; this.stuckN = 0; this.stuckPos.copy(this.s.position); }

  // hit: get down, or get out of the open
  onHurt() {
    if (this.mode === 'cover') this._hide();
    else if (this.mode === 'open' && this.hurtCd <= 0) { this.hurtCd = 4; this.coverCd = 0; }
  }

  update(dt, t, td) {
    const s = this.s, nav = s.game.nav, o = this.out;
    o.moveTo = null; o.speed = 0; o.face = false; o.aim = 0; o.crouch = 0; o.fire = false;
    this.modeT += dt;
    this.flankCd -= dt; this.hurtCd -= dt; this.coverCd -= dt;
    if (this.mode !== 'open' && !this.peeking) s.fireCd = Math.max(0.3, s.fireCd - dt); // works the bolt between shots
    if (s.hasLOS) this.lostT = 0; else this.lostT += dt;

    switch (this.mode) {
      case 'approach': {
        if (s.hasLOS && td <= s.engageMax) { this._decide(t, td); break; }
        // As near as he can get and still no shot (a sentry up on a tower, a trench above dead
        // ground): from now on he looks for a spot with a view instead of closing in.
        this.vantageCd -= dt;
        if (this._stuck(dt)) { this.unreachable = t; this.boxedIn = !!s.navBounds; this.vantage = null; }
        if (this._outOfReach(t) && !this.vantage && this.vantageCd <= 0) { this.vantageCd = 1; this.vantage = this._vantage(t); }
        if (this.vantage && s._distXZ(this.vantage) < 0.6) {
          this.vantage = null;
          if (nav.canShoot(s.position.x, s.position.z, t)) { s.engageMax = Math.max(s.engageMax, td + 2); this._open(); break; } // this range will do
        }
        o.moveTo = s.navTo(this.vantage || this._approachPoint(t, td), dt);
        o.speed = td > 30 ? 4.2 : 3.2;
        if (s.hasLOS && td < 45) o.aim = 0.3;
        break;
      }
      case 'flank': {
        while (this.path.length && s._distXZ(this.path[0]) < 0.6) this.path.shift();
        const spotted = this.modeT > 2 && s.hasLOS && td < s.engageMin; // they came to meet him
        if (!this.path.length || spotted || this.modeT > 14 || this._stuck(dt)) {
          this.flankCd = rand(9, 16);
          s.fireCd = Math.max(s.fireCd, FLANK_AIM); s.aimT = 0;
          this._decide(t, td);
          break;
        }
        o.moveTo = this.path[0]; o.speed = 4.4;
        break;
      }
      case 'move': {
        if (s._distXZ(this.cover.pos) < 0.35) { s.fireCd = Math.max(s.fireCd, 0.6); this._set('cover'); this.cycles = 0; this.turns = Math.floor(rand(2, 5)); this._hide(); break; }
        if (this.modeT > 7 || this._stuck(dt)) { this._open(); break; }
        o.moveTo = s.navTo(this.cover.pos, dt); o.speed = 4.2;
        break;
      }
      case 'cover': this._cover(dt, t, td); break;
      default: { // open
        if (this.lostT > (this._outOfReach(t) ? 5 : 1.2) || td > s.engageMax + 6) { this._set('approach'); break; }
        o.face = true; o.aim = 1; o.fire = true;
        if ((this.kneelT -= dt) <= 0) { this.kneelT = 0.6; this.kneel = nav.canShoot(s.position.x, s.position.z, t, 1.05); }
        s.strafeT -= dt;
        if (s.strafeT <= 0) {
          s.strafeT = rand(3, 6.5);
          const side = Math.random() < 0.5 ? -1 : 1;
          const dx = t.position.x - s.position.x, dz = t.position.z - s.position.z, k = (side * rand(2, 4.5)) / (Math.hypot(dx, dz) || 1);
          const p = new THREE.Vector3(s.position.x - dz * k, 0, s.position.z + dx * k);
          s.strafePt = inBounds(s.navBounds, p.x, p.z) && nav.lineWalkable(s.position, p) ? p : null;
        }
        if (s.strafePt && s._distXZ(s.strafePt) > 0.5) { o.moveTo = s.strafePt; o.speed = 1.6; }
        else if (td > 14 && this.kneel) o.crouch = 1; // kneel to shoot when there's nothing to hide behind
        if (this.coverCd <= 0) this._decide(t, td);
      }
    }
    return o;
  }

  // ---------- choosing what to do ----------
  _mates(t) {
    const s = this.s;
    return s.game.soldiers.filter((a) => a !== s && a.alive && a.role === 'assault' && a.faction === s.faction && a.target === t && !a.route.length && a.position.distanceTo(s.position) < 60);
  }

  _decide(t, td) {
    const s = this.s, nav = s.game.nav;
    const mates = this._mates(t);
    if (!this.wantFlank && this.flankCd <= 0 && td > 9 && td < 50) {
      const flankers = mates.filter((a) => a.tactics.mode === 'flank');
      const limit = Math.min(FLANK_MAX, Math.max(1, Math.floor((mates.length + 1) / 3)));
      if (mates.length > flankers.length && flankers.length < limit) {
        // the side with fewer men on it already
        const bal = flankers.reduce((n, a) => n + a.tactics.side, 0);
        this.wantFlank = { side: bal > 0 ? -1 : bal < 0 ? 1 : Math.random() < 0.5 ? 1 : -1, tries: 0 };
      }
    }
    if (this.wantFlank) {
      const r = this._tryFlank(t, td);
      if (r === undefined) { if (this.mode !== 'open') this._open(0); return; } // ask again next frame
      this.wantFlank = null;
      if (r) return;
      this.flankCd = rand(4, 7);
    }
    if (td < s.engageMin * 0.7) { this._open(); return; }
    // each time he leaves cover he looks for the next piece nearer the target
    const prefer = this.advance ? Math.max(s.engageMin, td * 0.65) : clamp(td, s.engageMin, s.engageMax);
    const c = nav.findCover(s.position, t, {
      range: 13, min: s.engageMin * 0.7, max: s.engageMax, prefer, bounds: s.navBounds,
      taken: mates.filter((a) => a.tactics.cover).map((a) => a.tactics.cover.pos),
    });
    if (c === undefined) { if (this.mode !== 'open') this._open(0); return; }
    this.advance = false;
    if (!c) { this._open(); return; }
    this.cover = c;
    this._set('move');
  }

  _open(retry = rand(3, 5)) { this.cover = null; this.path = null; this._set('open'); this.coverCd = retry; this.kneelT = 0; }

  // A route to a point on the target's side: true if he's off, false if there's no way.
  _tryFlank(t, td) {
    const s = this.s, nav = s.game.nav, w = this.wantFlank;
    if (nav.pathBudget <= 0) return undefined;
    const R = clamp(td * 0.8, s.engageMin + 2, 22);
    const a0 = Math.atan2(s.position.x - t.position.x, s.position.z - t.position.z);
    for (; w.tries < 6; w.tries++) {
      const side = w.tries < 3 ? w.side : -w.side;
      const a = a0 + side * rand(0.95, 1.75); // 55 to 100 degrees round
      const x = t.position.x + Math.sin(a) * R, z = t.position.z + Math.cos(a) * R;
      if (!inBounds(s.navBounds, x, z) || nav.blocked(x, z, 0.45)) continue;
      w.tries++;
      const p = nav.findPath(s.position, { x, z }, { bounds: s.navBounds, avoid: { x: t.position.x, z: t.position.z, r: R * 1.1, w: 6 } });
      let len = 0, q = s.position;
      if (p) for (const n of p.points) { len += Math.hypot(n.x - q.x, n.z - q.z); q = n; }
      if (!p || !p.complete || len > 60) return w.tries < 6 ? undefined : false;
      this.side = side;
      this.cover = null;
      this.path = p.points;
      this._set('flank');
      return true;
    }
    return false;
  }

  // ---------- fighting from cover ----------
  _hide() { this.peeking = false; this.hideT = rand(0.8, 1.7); this.checkT = 0.4; this.seen = 0; this.s.aimT = 0; }

  _cover(dt, t, td) {
    const s = this.s, o = this.out, c = this.cover;
    o.face = true;
    this.hideT -= dt;
    if (!this.peeking) {
      if (s._distXZ(c.pos) > 0.3) { o.moveTo = c.pos; o.speed = 2.4; }
      o.crouch = 1; o.aim = 0.35;
      this.checkT -= dt;
      if (this.checkT <= 0) {
        this.checkT = rand(0.35, 0.5);
        this.seen = s.game.nav.hidden(s.position, t) ? 0 : this.seen + 1;
      }
      // the target came round the side, or this spot has done its job
      if (this.seen >= 2 || td < s.engageMin * 0.6) { this._leave(t, td); return; }
      if (this.hideT <= 0) {
        if (this.cycles >= this.turns) { this.advance = true; this._leave(t, td); return; }
        this.cycles++;
        this.peeking = true; this.hideT = rand(2.8, 4.4); s.aimT = 0;
      }
    } else {
      if (c.peek && s._distXZ(c.peek) > 0.2) { o.moveTo = c.peek; o.speed = 2.2; }
      o.aim = 1; o.fire = true;
      if (this.hideT <= 0) {
        if (this.lostT > 1.5) { this.cover = null; this._set('approach'); } // nothing to shoot at from here
        else this._hide();
      }
    }
  }

  _leave(t, td) { this.cover = null; this._open(0); this._decide(t, td); }

  // ---------- helpers ----------
  // approach with a personal offset so groups spread out
  _approachPoint(t, td) {
    if (this.spread === undefined) this.spread = rand(-1, 1);
    const s = this.s, dx = t.position.x - s.position.x, dz = t.position.z - s.position.z;
    const k = (this.spread * Math.min(8, td * 0.3)) / (Math.hypot(dx, dz) || 1);
    const p = (this._ap || (this._ap = new THREE.Vector3())).set(t.position.x - dz * k, 0, t.position.z + dx * k);
    const b = s.navBounds;
    if (b) { p.x = clamp(p.x, b.minX, b.maxX); p.z = clamp(p.z, b.minZ, b.maxZ); }
    return p;
  }

  // held behind a barrier, no target is worth walking up to it for
  _outOfReach(t) { return this.unreachable === t || !!this.boxedIn; }

  _vantage(t) {
    const s = this.s, nav = s.game.nav;
    for (let k = 0; k < 40; k++) {
      const a = rand(0, Math.PI * 2), d = rand(4, 40);
      const x = s.position.x + Math.sin(a) * d, z = s.position.z + Math.cos(a) * d;
      if (inBounds(s.navBounds, x, z) && !nav.blocked(x, z, 0.45) && nav.canShoot(x, z, t)) return new THREE.Vector3(x, 0, z);
    }
    return null;
  }

  _stuck(dt) {
    this.stuckT += dt;
    if (this.stuckT < 1) return false;
    this.stuckT = 0;
    this.stuckN = this.s._distXZ(this.stuckPos) < 0.5 ? this.stuckN + 1 : 0;
    this.stuckPos.copy(this.s.position);
    return this.stuckN >= 2;
  }
}
