import * as THREE from 'three';

// Pathfinding and cover search on top of the CollisionWorld. Nothing is baked: cells are
// tested the first time a route touches them and cached until the obstacles change (a gate
// opens, a wall is blown in, the trench is dug).
const CELL = 0.7;
const CLEAR = 0.45; // room a routed soldier keeps from obstacles
const LINE_CLEAR = 0.3; // a bit under the body radius: brushing past something is fine
const MAX_W = 256; // search window, in cells
const MAX_EXPAND = 7000;
const MARGIN = 16; // metres searched beyond the start and goal
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export const inBounds = (b, x, z) => !b || (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);

export class Navigator {
  constructor(physics) {
    this.physics = physics;
    this.cells = new Map();
    this.version = physics.version;
    const n = MAX_W * MAX_W;
    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.from = new Int32Array(n);
    this.mark = new Int32Array(n); // search number that last touched the cell
    this.closed = new Int32Array(n);
    this.run = 0;
    this.heap = [];
    this._near = [];
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3();
    this.beginFrame();
  }

  // Searches are spread out: at most one route and one cover search per frame. Callers
  // that get `undefined` simply ask again on a later frame.
  beginFrame() { this.pathBudget = 1; this.coverBudget = 1; }

  // Would a man standing at (x, z) touch something? Same height rules as physics.resolve.
  blocked(x, z, clear) {
    const P = this.physics, y = P.terrain.getHeight(x, z);
    for (const c of P.circlesNear(x, z, clear, this._near)) {
      if (y > c.y1 || y + 1.75 < c.y0) continue;
      const m = c.r + clear;
      if ((c.x - x) ** 2 + (c.z - z) ** 2 < m * m) return true;
    }
    for (const b of P.boxes) {
      if (!b.enabled || x <= b.min.x - clear || x >= b.max.x + clear || z <= b.min.z - clear || z >= b.max.z + clear) continue;
      if (y + 0.35 > b.max.y || y + 1.75 < b.min.y) continue;
      return true;
    }
    return false;
  }

  _cellBlocked(gx, gz) {
    if (this.version !== this.physics.version) { this.version = this.physics.version; this.cells.clear(); }
    const k = (gx + 4096) * 8192 + gz + 4096;
    let v = this.cells.get(k);
    if (v === undefined) { v = this.blocked((gx + 0.5) * CELL, (gz + 0.5) * CELL, CLEAR); this.cells.set(k, v); }
    return v;
  }

  // Can a soldier walk straight from a to b?
  lineWalkable(a, b) {
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    const n = Math.ceil(len / 0.35);
    for (let i = 1; i <= n; i++) if (this.blocked(a.x + (dx * i) / n, a.z + (dz * i) / n, LINE_CLEAR)) return false;
    return true;
  }

  _freeCell(gx, gz) {
    for (let r = 0; r <= 4; r++) {
      let best = null, bd = Infinity;
      for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r || this._cellBlocked(gx + x, gz + z)) continue;
        const d = x * x + z * z;
        if (d < bd) { bd = d; best = [gx + x, gz + z]; }
      }
      if (best) return best;
    }
    return null;
  }

  // Route from start to goal: { points, complete }. Null when there is none; undefined when
  // this frame's budget is spent. If the goal can't be reached the route leads as near as it can.
  //   avoid: { x, z, r, w } makes ground within r of a point expensive, so the route swings wide
  //   bounds: { minX, maxX, minZ, maxZ } the route may not leave
  findPath(start, goal, { avoid = null, bounds = null } = {}) {
    if (this.pathBudget <= 0) return undefined;
    this.pathBudget--;
    let tx = goal.x, tz = goal.z;
    const len = Math.hypot(tx - start.x, tz - start.z), maxLen = (MAX_W - 4) * CELL - MARGIN * 2;
    const clipped = len > maxLen; // very far away: head for a point on the way
    if (clipped) { tx = start.x + ((tx - start.x) * maxLen) / len; tz = start.z + ((tz - start.z) * maxLen) / len; }
    const s = this._freeCell(Math.floor(start.x / CELL), Math.floor(start.z / CELL));
    const e = this._freeCell(Math.floor(tx / CELL), Math.floor(tz / CELL));
    if (!s || !e) return null;
    if (bounds && !inBounds(bounds, start.x, start.z)) bounds = null;
    const m = Math.ceil(MARGIN / CELL);
    const ox = Math.min(s[0], e[0]) - m, oz = Math.min(s[1], e[1]) - m;
    const w = Math.min(MAX_W, Math.abs(s[0] - e[0]) + 1 + m * 2), h = Math.min(MAX_W, Math.abs(s[1] - e[1]) + 1 + m * 2);
    const { g, f, from, mark, closed } = this;
    const run = ++this.run;
    const heur = (x, z) => { const dx = Math.abs(x - e[0]), dz = Math.abs(z - e[1]); return dx > dz ? dx + 0.414 * dz : dz + 0.414 * dx; };
    const heap = this.heap; heap.length = 0;
    const si = (s[1] - oz) * w + (s[0] - ox), ei = (e[1] - oz) * w + (e[0] - ox);
    g[si] = 0; f[si] = heur(s[0], s[1]); from[si] = -1; mark[si] = run;
    this._push(si);
    let best = si, bestH = f[si], n = 0, found = false;
    while (heap.length && n < MAX_EXPAND) {
      const i = this._pop();
      if (closed[i] === run) continue;
      closed[i] = run; n++;
      if (i === ei) { best = i; found = true; break; }
      const lx = i % w, lz = (i / w) | 0, cx = lx + ox, cz = lz + oz;
      const hh = heur(cx, cz);
      if (hh < bestH) { bestH = hh; best = i; }
      for (let k = 0; k < 8; k++) {
        const dx = DIRS[k][0], dz = DIRS[k][1], nx = lx + dx, nz = lz + dz;
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        const j = nz * w + nx;
        if (closed[j] === run || this._cellBlocked(cx + dx, cz + dz)) continue;
        if (k > 3 && (this._cellBlocked(cx + dx, cz) || this._cellBlocked(cx, cz + dz))) continue; // no corner cutting
        const wx = (cx + dx + 0.5) * CELL, wz = (cz + dz + 0.5) * CELL;
        if (!inBounds(bounds, wx, wz)) continue;
        let c = k > 3 ? 1.414 : 1;
        if (avoid) { const d = Math.hypot(wx - avoid.x, wz - avoid.z); if (d < avoid.r) c *= 1 + avoid.w * (1 - d / avoid.r); }
        const ng = g[i] + c;
        if (mark[j] === run && ng >= g[j]) continue;
        g[j] = ng; f[j] = ng + heur(cx + dx, cz + dz) * 1.05; from[j] = i; mark[j] = run;
        this._push(j);
      }
    }
    const pts = [];
    for (let i = best; i !== -1; i = from[i]) pts.push(new THREE.Vector3(((i % w) + ox + 0.5) * CELL, 0, (((i / w) | 0) + oz + 0.5) * CELL));
    pts.reverse();
    if (found && !clipped && !this.blocked(goal.x, goal.z, LINE_CLEAR)) pts.push(new THREE.Vector3(goal.x, 0, goal.z));
    return { points: this._smooth(start, pts, avoid), complete: found && !clipped };
  }

  // Straighten the staircase of cells, without cutting back through ground the route avoided.
  _smooth(start, pts, avoid) {
    const out = [];
    const dist = (p) => Math.hypot(p.x - avoid.x, p.z - avoid.z);
    let a = start, i = 0;
    while (i < pts.length) {
      let k = i, near = avoid ? Math.min(dist(a), dist(pts[i])) : 0;
      for (let j = i + 1; j < pts.length && j < i + 40; j++) {
        if (avoid) {
          near = Math.min(near, dist(pts[j]));
          const q = pts[j], dx = q.x - a.x, dz = q.z - a.z;
          const t = Math.max(0, Math.min(1, ((avoid.x - a.x) * dx + (avoid.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
          if (Math.hypot(a.x + dx * t - avoid.x, a.z + dz * t - avoid.z) < near - 0.8) break;
        }
        if (!this.lineWalkable(a, pts[j])) break;
        k = j;
      }
      out.push(pts[k]);
      a = pts[k]; i = k + 1;
    }
    return out;
  }

  _push(i) {
    const h = this.heap, f = this.f;
    let k = h.length; h.push(i);
    while (k > 0) { const p = (k - 1) >> 1; if (f[h[p]] <= f[i]) break; h[k] = h[p]; k = p; }
    h[k] = i;
  }

  _pop() {
    const h = this.heap, f = this.f, top = h[0], last = h.pop();
    if (h.length) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= h.length) break;
        if (c + 1 < h.length && f[h[c + 1]] < f[h[c]]) c++;
        if (f[h[c]] >= f[last]) break;
        h[k] = h[c]; k = c;
      }
      h[k] = last;
    }
    return top;
  }

  // ---------- cover ----------
  // Is a man crouching at pos hidden from the threat's eyes?
  hidden(pos, threat) {
    this._a.set(pos.x, this.physics.terrain.getHeight(pos.x, pos.z) + 0.8, pos.z);
    this._b.copy(threat.position); this._b.y += threat.crouched ? 1.05 : 1.55;
    return !this.physics.lineOfSight(this._a, this._b);
  }

  // Could a man standing at (x, z) hit the threat?
  canShoot(x, z, threat, eye = 1.55) {
    this._a.set(x, this.physics.terrain.getHeight(x, z) + eye, z);
    return this.physics.lineOfSight(this._a, threat.aimPoint(this._b));
  }

  // The best place near `from` to hide from `threat` and still fire at it: { pos, peek }.
  // peek is where to lean out to, or null when standing up is enough (sandbags, low rocks).
  // Null when there is none; undefined when this frame's budget is spent.
  findCover(from, threat, { range = 13, min = 6, max = 30, prefer = 16, bounds = null, taken = [] } = {}) {
    if (this.coverBudget <= 0) return undefined;
    this.coverBudget--;
    const P = this.physics, tp = threat.position, list = [];
    const add = (x, z) => {
      const walk = Math.hypot(x - from.x, z - from.z), d = Math.hypot(x - tp.x, z - tp.z);
      if (walk > range || d < min || d > max || !inBounds(bounds, x, z)) return;
      if (taken.some((q) => Math.hypot(q.x - x, q.z - z) < 1.6)) return;
      list.push({ x, z, score: walk + Math.abs(d - prefer) * 0.8 + Math.random() * 2 });
    };
    for (const c of P.circlesNear(from.x, from.z, range, [])) {
      if (c.r < 0.2 || c.y1 - P.terrain.getHeight(c.x, c.z) < 0.85) continue;
      const dx = c.x - tp.x, dz = c.z - tp.z, d = Math.hypot(dx, dz) || 1, k = c.r + 0.42;
      add(c.x + (dx / d) * k, c.z + (dz / d) * k);
    }
    for (const b of P.boxes) {
      if (!b.enabled || from.x < b.min.x - range || from.x > b.max.x + range || from.z < b.min.z - range || from.z > b.max.z + range) continue;
      const mx = (b.min.x + b.max.x) / 2, mz = (b.min.z + b.max.z) / 2;
      if (b.max.y - P.terrain.getHeight(mx, mz) < 0.7) continue;
      const o = 0.5, i = 0.35; // out from the face, in from the corner
      const xs = this._along(b.min.x + i, b.max.x - i), zs = this._along(b.min.z + i, b.max.z - i);
      if (tp.x > mx) for (const z of zs) add(b.min.x - o, z); else for (const z of zs) add(b.max.x + o, z);
      if (tp.z > mz) for (const x of xs) add(x, b.min.z - o); else for (const x of xs) add(x, b.max.z + o);
    }
    list.sort((a, b) => a.score - b.score);
    for (const c of list.slice(0, 12)) {
      if (this.blocked(c.x, c.z, LINE_CLEAR) || !this.hidden(c, threat)) continue;
      const pos = new THREE.Vector3(c.x, 0, c.z);
      if (this.canShoot(c.x, c.z, threat)) return { pos, peek: null };
      const dx = tp.x - c.x, dz = tp.z - c.z, d = Math.hypot(dx, dz) || 1;
      const s0 = Math.random() < 0.5 ? 1 : -1;
      for (const step of [0.8, 1.3, 2]) for (const s of [s0, -s0]) {
        const x = c.x - (dz / d) * step * s, z = c.z + (dx / d) * step * s;
        if (!inBounds(bounds, x, z) || this.blocked(x, z, LINE_CLEAR) || !this.canShoot(x, z, threat)) continue;
        const peek = new THREE.Vector3(x, 0, z);
        if (this.lineWalkable(pos, peek)) return { pos, peek };
      }
    }
    return null;
  }

  // both ends of a face, and points between them on long ones
  _along(a, b) {
    if (b - a < 0.6) return [(a + b) / 2];
    const n = Math.min(12, Math.max(1, Math.round((b - a) / 2)));
    return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  }
}
