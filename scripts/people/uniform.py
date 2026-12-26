"""Cuts and bakes the uniforms: tunic or greatcoat, trousers, puttees or tall boots, straps, pouches, packs."""
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree
import mhdata as mh
from cloth import *
from rig import IDX, NAMES

NB = len(NAMES)
# where each piece lives in the cloth texture (the body's own unwrapping fills the left 65%)
R_SKIRT, R_COLLAR, R_SHIN = (.672, .008, .992, .62), (.672, .635, .992, .70), (.672, .715, .992, .99)
R_EPAUL, R_CUFF = (.02, .865, .30, .935), (.02, .945, .30, .99)
WAIST = 1.005
FRONT = .012  # the front edge of the tunic sits a little to one side


def rect(r, u, v):
    return np.stack([r[0] + (r[2] - r[0]) * u, r[1] + (r[3] - r[1]) * v], -1)


def bone_w(n, **k):
    W = np.zeros((n, NB))
    for b, w in k.items(): W[:, IDX[b]] = w
    return W


def rigid(m, tree_v, tree_w, at=None):
    """Everything in m moves as one piece, with the cloth it is fastened to."""
    c = m['V'].mean(0) if at is None else np.asarray(at)
    d, i = cKDTree(tree_v).query(c, 12); w = tree_w[i].mean(0)
    m['W'] = np.repeat(w[None], len(m['V']), 0); return m


def follow(m, tree_v, tree_w, k=8):
    d, i = cKDTree(tree_v).query(m['V'], k); w = 1 / (d + .004)
    m['W'] = (tree_w[i] * w[..., None]).sum(1) / w.sum(1)[:, None]; return m


def piece(V, T, color, uvscale=6.0, N=None, UV=None):
    V = np.asarray(V, float); N = mh.normals(V, T) if N is None else N
    if UV is None:  # box mapping, in metres
        a = np.abs(N).argmax(1)
        UV = np.where((a == 0)[:, None], V[:, [2, 1]], np.where((a == 1)[:, None], V[:, [0, 2]], V[:, [0, 1]])) * uvscale
    return dict(V=V, T=T, N=N, UV=UV, C=np.repeat(np.asarray(color, float)[None], len(V), 0))


def place(m, pos=(0, 0, 0), yaw=0, pitch=0, roll=0, scale=1):
    cy, sy, cp, sp, cr, sr = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch), np.cos(roll), np.sin(roll)
    R = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]]) @ np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
    m['V'] = m['V'] * scale @ R.T + pos; m['N'] = m['N'] @ R.T; return m


def rbox(size, r, color, n=5, puff=0.0):
    """Box with rounded edges; `puff` swells the faces like a stuffed bag."""
    size = np.asarray(size, float) / 2; r = min(r, size.min() * .98); inner = size - r
    faces, V, o = [], [], 0
    s = np.array([-1, -.92, -.6, 0, .6, .92, 1]) if n > 3 else np.array([-1, -.85, .85, 1])
    for ax in range(3):
        for sg in (-1, 1):
            a, b = [(1, 2), (2, 0), (0, 1)][ax]
            A, B = np.meshgrid(s, s); p = np.zeros((A.size, 3)); p[:, ax] = sg; p[:, a] = A.ravel(); p[:, b] = B.ravel()
            T = grid(len(s), len(s)); faces.append((T if sg > 0 else T[:, ::-1]) + o); V.append(p); o += len(p)
    p = np.concatenate(V); q = p * size
    if puff:
        k = (1 - p ** 2).clip(0); 
        for ax in range(3):
            a, b = [(1, 2), (2, 0), (0, 1)][ax]; q[:, ax] += np.sign(p[:, ax]) * (np.abs(p[:, ax]) == 1) * k[:, a] * k[:, b] * puff
    c = np.clip(q, -inner - (puff if puff else 0), inner + (puff if puff else 0)); c = np.sign(q) * np.minimum(np.abs(q), np.maximum(inner, np.abs(q) - r))
    d = q - c; l = np.linalg.norm(d, axis=1, keepdims=True); V = c + d / np.maximum(l, 1e-9) * np.minimum(l, r)
    T = np.concatenate(faces); _, weld = np.unique(np.round(V, 6), axis=0, return_inverse=True)
    return piece(V, T, color, N=mh.normals(V, T, weld.reshape(-1)))


def lathe(prof, color, seg=18, squash=(1, 1), smooth_n=True):
    prof = np.asarray(prof, float); th = np.linspace(0, 2 * np.pi, seg + 1)
    r, y = prof[:, 0][:, None], prof[:, 1][:, None]
    V = np.stack([r * np.sin(th) * squash[0], np.repeat(y, seg + 1, 1), r * np.cos(th) * squash[1]], -1).reshape(-1, 3)
    T = grid(seg + 1, len(prof)); _, weld = np.unique(np.round(V, 6), axis=0, return_inverse=True)
    UV = np.stack([np.tile(th / 6.28, (len(prof), 1)), np.repeat(y * 3, seg + 1, 1)], -1).reshape(-1, 2) * 2
    return piece(V, T, color, N=mh.normals(V, T, weld.reshape(-1)), UV=UV)


def dome(r, color, seg=10, h=.55):
    a = np.linspace(0, np.pi / 2, 4); m = lathe(np.c_[np.cos(a) * r, np.sin(a) * r * h], color, seg)
    return place(m, pitch=np.pi / 2)


def ribbon(C, N, width, thick, color, closed=False, side=None):
    """A strap along points C lying on a surface with normals N."""
    C, N = np.asarray(C), np.asarray(N); n = len(C)
    t = np.roll(C, -1, 0) - np.roll(C, 1, 0) if closed else np.gradient(C, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    B = np.cross(N, t) if side is None else np.repeat(np.asarray(side, float)[None], n, 0); B /= np.linalg.norm(B, axis=1, keepdims=True)
    w = np.broadcast_to(np.asarray(width, float), (n,))[:, None] / 2; b = min(.0014, thick * .45)
    sec = [(-w, 0), (-w, thick - b), (-w + b, thick), (w - b, thick), (w, thick - b), (w, 0)]
    V = np.stack([C + B * s + N * h for s, h in sec], 1)
    nn = np.array([(-1, 0), (-1, .35), (-.35, 1), (.35, 1), (1, .35), (1, 0)], float); nn /= np.linalg.norm(nn, axis=1, keepdims=True)
    NN = B[:, None] * nn[None, :, :1] + N[:, None] * nn[None, :, 1:]
    L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))]
    UV = np.stack([np.repeat(L[:, None], 6, 1) * 6, np.tile(np.array([-1, -.95, -.9, .9, .95, 1]) * np.mean(w) * 6, (n, 1))], -1)
    m = n + 1 if closed else n
    if closed: V = np.r_[V, V[:1]]; NN = np.r_[NN, NN[:1]]; UV = np.r_[UV, UV[:1] + [L[-1] * 6, 0]]
    T = grid(6, m)
    f = np.cross(V.reshape(-1, 3)[T[:, 1]] - V.reshape(-1, 3)[T[:, 0]], V.reshape(-1, 3)[T[:, 2]] - V.reshape(-1, 3)[T[:, 0]])
    if (f * NN.reshape(-1, 3)[T[:, 0]]).sum() < 0: T = T[:, ::-1]
    return piece(V.reshape(-1, 3), T, color, N=NN.reshape(-1, 3), UV=UV.reshape(-1, 2))


LEATHER, BLACK, BRASS, STEEL = (.060, .030, .015), (.012, .011, .010), (.42, .27, .09), (.30, .30, .30)
CANVAS, KHAKI = (.17, .145, .085), (.115, .10, .058)


class Uniform:
    def __init__(self, body, coat=False, breeches=True, style='velmora'):
        self.b, self.f, self.coat, self.style = body, Folds(body.rig), coat, style
        self.cloth, self.gear, self.metal, self.trim = [], [], [], []
        self.bottom = .50 if coat else .745
        self.make_tunic(); self.make_trousers(breeches); self.make_skirt(); self.make_collar(); self.make_epaulettes(); self.make_buttons()

    # ---- cloth ----
    def make_tunic(self):
        b, V = self.b, self.b.V
        X = b.loose(26); n = mh.normals(X, b.T); y = V[:, 1]
        off = .010 + .006 * b.torso * (1 - bump(y, WAIST, .05)) + .0075 * b.arm + (.006 if self.coat else 0)
        X = X + n * off[:, None]
        for _ in range(3): X = .6 * X + .4 * (b.L @ X)
        keep = (b.hand < .97) & (y > .925) & (y < 1.485) & (b.headw < .75) & (b.leg < .55 + .45 * (y > .95)) & (b.shin < .1)
        m = b.shell(keep, X, sub=1, relax=2)
        P = m['V']; arm = m['W'][:, [IDX[i] for i in ('shL', 'elL', 'shR', 'elR')]].sum(1)
        big = arm * self.f.sleeve(P) + (1 - arm) * self.f.torso(P, WAIST)
        m['h'] = big; displace(m, big * 1.15); m['kind'] = np.zeros(len(P)); m['arm'] = arm; m['aux'] = np.zeros((len(P), 2))
        self.tunic = m; self.cloth.append(m)
        k = arm < .5; f = k[m['T']].all(1); self.tT = m['T'][f]; self.tV = m['V']; self.tW = m['W']

    def make_trousers(self, breeches):
        b, V = self.b, self.b.V
        X = b.loose(14); n = mh.normals(X, b.T); y = V[:, 1]; kn = b.rig.p['knL'][1]
        side = np.sign(V[:, 0]) * n[:, 0]
        flare = bump(y, kn + .20, .10) * np.clip(side, 0, 1) * (.026 if breeches else .008)
        X = X + n * (.011 + .006 * bump(y, kn + .16, .13))[:, None]; X[:, 0] += np.sign(V[:, 0]) * flare
        for _ in range(3): X = .6 * X + .4 * (b.L @ X)
        keep = (y < .985) & (y > kn - .15) & (b.arm + b.hand < .1) & (b.foot < .1)
        m = b.shell(keep, X, sub=1, relax=2)
        m['h'] = self.f.legs(m['V']); displace(m, m['h'] * 1.1)
        m['kind'] = np.ones(len(m['V'])); m['arm'] = np.zeros(len(m['V'])); m['aux'] = np.zeros((len(m['V']), 2))
        self.trousers = m; self.cloth.append(m)

    def hull(self, y, th, V=None, T=None):
        """Outer radius of the torso shell at height y, direction th (0 = front, + = his left)"""
        O = np.array([0, y, 0.0]); D = np.stack([np.sin(th), np.zeros_like(th), np.cos(th)], 1)
        r = raycast(np.repeat(O[None], len(th), 0), D, self.tV if V is None else V, self.tT if T is None else T)
        return ndimage.gaussian_filter1d(fill_ring(r), 1.5, mode='wrap')

    def make_skirt(self):
        nu, nv = 97, 17 if self.coat else 10
        th = np.linspace(FRONT / .13, FRONT / .13 + 2 * np.pi, nu)  # starts and ends at the front edge
        ys = np.linspace(WAIST + .012, self.bottom, nv)
        tr = self.trousers; W = np.zeros((nv, nu, NB)); R = []
        for y in ys:
            r = self.hull(max(y, .955), th[:-1]); 
            if y < .975:
                q = raycast(np.repeat([[0, y, 0.0]], nu - 1, 0), np.stack([np.sin(th[:-1]), 0 * th[:-1], np.cos(th[:-1])], 1), tr['V'], tr['T'])
                r = np.maximum(r, np.nan_to_num(q) + .006)
            R.append(r)
        R = np.array(R); R = np.maximum.accumulate(ndimage.gaussian_filter(R, (1.0, 2.2), mode=('nearest', 'wrap')), 0)
        d = (WAIST - ys).clip(0)[:, None]; R = R + .006 + d * (.10 if self.coat else .085)
        R[0] -= .004
        R = np.c_[R, R[:, :1]]; TH, Y = np.meshgrid(th, ys)
        P = np.stack([np.sin(TH) * R, Y, np.cos(TH) * R], -1)
        h = self.f.skirt(TH, Y, WAIST, self.bottom, P) * (.35 + .65 * sstep(0, .06, WAIST - Y)); h[:, -1] = h[:, 0]
        R2 = R + h
        # the left front laps over the right
        lap = sstep(.10, 0, np.abs(np.linspace(0, 1, nu) - 0)); R2[:, :] += .005 * lap[None] * sstep(0, .05, WAIST - Y)
        P = np.stack([np.sin(TH) * R2, Y + .012 * np.sin(TH * 3) * sstep(0, .2, WAIST - Y) * .4, np.cos(TH) * R2], -1)
        s = np.sin(TH) * R2; left = 1 / (1 + np.exp(-s / .035)); low = sstep(.95, .70, Y) * (.75 if not self.coat else .7)
        W[..., IDX['hips']] = 1 - low; W[..., IDX['thL']] = low * left; W[..., IDX['thR']] = low * (1 - left)
        up = sstep(.97, 1.03, Y); W[..., IDX['spine']] = W[..., IDX['hips']] * up * .5; W[..., IDX['hips']] *= 1 - up * .5
        V = P.reshape(-1, 3); T = grid(nu, nv)[:, ::-1]
        u = np.linspace(0, 1, nu); UU, VV = np.meshgrid(u, np.linspace(0, 1, nv))
        m = dict(V=V, T=T, W=W.reshape(-1, NB), UV=rect(R_SKIRT, VV, UU).reshape(-1, 2), h=h.ravel(), kind=np.full(len(V), 2.), arm=np.zeros(len(V)), aux=np.stack([TH, Y], -1).reshape(-1, 2))
        m['N'] = mh.normals(V, T); a = m['N'].reshape(nv, nu, 3)
        self.skirt = m; self.cloth.append(m)
        # a turned hem, so the skirt has thickness from below
        inner = V.reshape(nv, nu, 3)[-3:][::-1].copy(); inner -= a[-3:][::-1] * .006
        hv = np.r_[V.reshape(nv, nu, 3)[-1:], inner]; ht = grid(nu, 4)[:, ::-1]
        hm = dict(V=hv.reshape(-1, 3), T=ht, W=np.r_[m['W'].reshape(nv, nu, NB)[-1:], m['W'].reshape(nv, nu, NB)[-3:][::-1]].reshape(-1, NB))
        uv = rect(R_SKIRT, VV, UU); hm['UV'] = np.r_[uv[-1:], uv[-3:][::-1]].reshape(-1, 2)
        hm['N'] = mh.normals(hm['V'], ht); self.hem = hm

    def make_collar(self):
        b = self.b; nu = 49; g = FRONT / .06
        th = np.linspace(g - .06, 2 * np.pi - .07 + g * .5, nu) if not self.coat else np.linspace(.16, 2 * np.pi - .16, nu)
        T = b.T[(b.headw[b.T] > .2).all(1)]
        cz = -.002
        def neck(y, extra):
            O = np.repeat([[0, y, cz]], nu, 0); r = raycast(O, np.stack([np.sin(th), 0 * th, np.cos(th)], 1), b.V, T)
            r = np.interp(np.arange(nu), np.flatnonzero(np.isfinite(r)), r[np.isfinite(r)]); return ndimage.gaussian_filter1d(r, 2, mode='nearest') + extra
        c = np.cos(th); tilt = -.024 * c  # lower at the throat
        hi = .048 if not self.coat else .062
        base = 1.462; r0, r1 = neck(1.472, .0), np.minimum(neck(1.488, .0), neck(1.506, .0)); r0 = np.minimum(r0, r1 + .016)
        front = bump(np.minimum(th, 2 * np.pi - th), 0, .75)
        rows = [(r0 + .022, base + tilt - .014), (r1 + .007, base + tilt + hi * .55), (r1 + .005, base + tilt + hi), (r1 + .0085, base + tilt + hi + .0045), (r1 + .0125, base + tilt + hi),
                (r1 + .018, base + tilt + hi * .5 - .004 * front), (np.maximum(r0, r1) + .027 + .006 * front, base + tilt - .002 - .018 * front), (np.maximum(r0, r1) + .024 + .006 * front, base + tilt - .0035 - .018 * front)]
        V = np.array([np.stack([np.sin(th) * r, y, np.cos(th) * r + cz], -1) for r, y in rows]); nv = len(rows)
        T = grid(nu, nv)[:, ::-1] if False else grid(nu, nv)
        V = V.reshape(-1, 3); N = mh.normals(V, T)
        # outward on the fall of the collar
        o = N.reshape(nv, nu, 3)[5]; 
        if (o * np.stack([np.sin(th), 0 * th, np.cos(th)], -1)).sum() < 0: T = T[:, ::-1]; N = -N
        W = bone_w(len(V), chest=1); up = sstep(1.46, 1.53, V[:, 1]) * .45; W[:, IDX['chest']] = 1 - up; W[:, IDX['neck']] = up
        UU, VV = np.meshgrid(np.linspace(0, 1, nu), np.linspace(0, 1, nv))
        self.cloth.append(dict(V=V, T=T, N=N, W=W, UV=rect(R_COLLAR, UU, VV).reshape(-1, 2), h=np.zeros(len(V)), kind=np.full(len(V), 3.), arm=np.zeros(len(V)), aux=np.stack([UU, VV], -1).reshape(-1, 2)))
        # collar tabs, sewn to the points of the collar
        G = V.reshape(nv, nu, 3); NG = N.reshape(nv, nu, 3)
        for i0, i1 in ((2, 6), (nu - 7, nu - 3)):
            q, qn = G[5:7, i0:i1 + 1], NG[5:7, i0:i1 + 1]; t = np.linspace(.12, .80, 4)[:, None, None]
            C = (q[0] * (1 - t) + q[1] * t) + (qn[0] * (1 - t) + qn[1] * t) * .0016
            v = C.reshape(-1, 3); tt = grid(i1 - i0 + 1, 4)
            nn = np.repeat(qn[:1], 4, 0).reshape(-1, 3)
            if (np.cross(v[tt[:, 1]] - v[tt[:, 0]], v[tt[:, 2]] - v[tt[:, 0]]) * nn[tt[:, 0]]).sum() < 0: tt = tt[:, ::-1]
            m = piece(v, tt, (1, 1, 1), N=nn); m['W'] = bone_w(len(v), chest=.75, neck=.25); self.trim.append(m)

    def make_epaulettes(self):
        """shoulder straps, laid along the top of the shoulders"""
        for s in (1, -1):
            x = np.linspace(.076, .158, 7); z = np.linspace(-.006, .004, 7)
            y = 2 - raycast(np.stack([s * x, 0 * x + 2, z], 1), np.repeat([[0, -1.0, 0]], 7, 0), self.tunic['V'], self.tunic['T'], far=False)
            y = np.interp(x, x[np.isfinite(y)], y[np.isfinite(y)]); y = ndimage.gaussian_filter1d(y, 1, mode='nearest')
            C = np.stack([s * x, y + .0015, z], 1); t = np.gradient(C, axis=0); N = np.cross(np.repeat([[0, 0, 1.0]], 7, 0), t) * s; N /= np.linalg.norm(N, axis=1, keepdims=True)
            m = ribbon(C, N, np.linspace(.036, .050, 7), .0035, (1, 1, 1)); follow(m, self.tV, self.tW); self.trim_cloth = getattr(self, 'trim_cloth', []) + [m]
            b = dome(.0065, BRASS); up = N[0]; place(b, (0, 0, 0)); b['V'] = b['V'] @ self._to(up).T + C[0] + N[0] * .003 + [s * .010, -.002, 0]; b['N'] = b['N'] @ self._to(up).T
            self.metal.append(rigid(b, self.tV, self.tW))

    @staticmethod
    def _to(n):
        """rotation taking +z to n"""
        from rig import rot_between
        return rot_between(np.array([0, 0, 1.0]), np.asarray(n, float))

    def surface(self, x, y, front=True, on=None):
        """point and normal on the front (or back) of the tunic at x, y"""
        m = on or self.tunic; s = 1 if front else -1
        z = raycast(np.array([[x, y, s * 1.0]]), np.array([[0, 0, -s * 1.0]]), m['V'], m['T'], far=False)[0]
        p = np.array([x, y, s * (1 - z)]); i = cKDTree(m['V']).query(p, 10)[1]; n = m['N'][i].mean(0); return p, n / np.linalg.norm(n)

    def stick(self, m, x, y, front=True, on=None, lift=0.0, rigid_=True):
        p, n = self.surface(x, y, front, on); R = self._to(n) if front else self._to(n * [1, 1, 1])
        if not front:  # keep it upright on the back
            zf = n; xa = np.cross([0, 1, 0], zf); xa /= np.linalg.norm(xa); R = np.stack([xa, np.cross(zf, xa), zf], 1)
        m['V'] = m['V'] @ R.T + p + n * lift; m['N'] = m['N'] @ R.T
        src = on or self.tunic; return rigid(m, src['V'], src['W'], p)

    def make_buttons(self):
        xs = (.045, -.045) if self.coat else (FRONT - .006,)
        for x in xs:
            for y in ((1.36, 1.27, 1.18, 1.09) if self.coat else (1.405, 1.325, 1.245, 1.165, 1.085)):
                self.metal.append(self.stick(dome(.0092 if self.coat else .008, BRASS), x, y))
        for y in ((.90, .81) if self.coat else (.93, .87)):
            for x in xs: self.metal.append(self.stick(dome(.0092 if self.coat else .008, BRASS), x, y, on=self.skirt))
        if not self.coat:
            for s in (1, -1): self.metal.append(self.stick(dome(.0062, BRASS), s * .082, 1.268))

    # ---- legwear ----
    def leg_tube(self, y0, y1, nv, extra, src, rect_=R_SHIN, seg=33):
        """A sleeve around both lower legs, following whichever surface it is given."""
        out = []
        for s in 'LR':
            a = self.b.rig.p['kn' + s]; th = np.linspace(0, 2 * np.pi, seg); ys = np.linspace(y0, y1, nv); sg = 1 if s == 'L' else -1
            T = src[1]; k = (src[0][T][:, :, 0] * sg > 0).all(1); R = []; Cz = []
            for y in ys:
                near = np.abs(src[0][:, 1] - y) < .02; near &= src[0][:, 0] * sg > 0; c = src[0][near]; cx, cz = (c[:, 0].max() + c[:, 0].min()) / 2, (c[:, 2].max() + c[:, 2].min()) / 2
                Cz.append((cx, cz)); D = np.stack([np.sin(th[:-1]) * sg, 0 * th[:-1], np.cos(th[:-1])], 1)
                R.append(fill_ring(raycast(np.repeat([[cx, y, cz]], seg - 1, 0), D, src[0], T[k])))
            R = ndimage.gaussian_filter(np.array(R), (1.2, 1.2), mode=('nearest', 'wrap')); Cz = ndimage.gaussian_filter1d(np.array(Cz), 1.5, axis=0, mode='nearest')
            e = extra(np.tile(th[:-1], (nv, 1)), np.tile(ys[:, None], (1, seg - 1))); R = R + e; R = np.c_[R, R[:, :1]]
            P = np.stack([np.sin(th) * R * sg + Cz[:, :1], np.tile(ys[:, None], (1, seg)), np.cos(th) * R + Cz[:, 1:]], -1)
            V = P.reshape(-1, 3); T2 = grid(seg, nv); T2 = T2 if sg * (y1 - y0) > 0 else T2[:, ::-1]
            UU, VV = np.meshgrid(np.linspace(0, 1, seg), np.linspace(0, 1, nv))
            k2 = sstep(self.b.rig.p['kn' + s][1] - .03, self.b.rig.p['kn' + s][1] + .06, V[:, 1]) * .5; an = sstep(.115, .07, V[:, 1])
            W = np.zeros((len(V), NB)); W[:, IDX['th' + s]] = k2; W[:, IDX['ft' + s]] = an; W[:, IDX['kn' + s]] = 1 - k2 - an
            # match normals across the seam at the back of the ring
            weld = np.arange(len(V)).reshape(nv, seg); weld[:, -1] = weld[:, 0]; _, weld = np.unique(weld.ravel(), return_inverse=True)
            out.append(dict(V=V, T=T2, W=W, UV=rect(rect_, UU, VV).reshape(-1, 2), N=mh.normals(V, T2, weld), aux=np.stack([np.tile(th, (nv, 1)), P[..., 1]], -1).reshape(-1, 2)))
        return out

    def puttees(self):
        kn = self.b.rig.p['knL'][1]
        def e(th, y):
            f = (y / .046 + th / (2 * np.pi)) % 1  # each turn overlaps the one below
            return .0115 + .0032 * (1 - f) + .003 * bump(y, kn - .045, .02) + .006 * sstep(.17, .10, y) + .0009 * noise(np.stack([np.cos(th) * 2, y * 20, np.sin(th) * 2], -1))
        for m in self.leg_tube(kn - .028, .085, 34, e, (self.b.V, self.b.T)):
            m.update(h=np.zeros(len(m['V'])), kind=np.full(len(m['V']), 4.), arm=np.zeros(len(m['V']))); self.cloth.append(m)
            self.putt = m

    def tall_boots(self, color=BLACK):
        kn = self.b.rig.p['knL'][1]
        def e(th, y):
            cr = ridge(noise(np.stack([np.cos(th) * 1.5 + y * 6, y * 26, np.sin(th) * 1.5], -1))) - .4
            stiff = .012 + .008 * sstep(.20, .42, y)
            return stiff + cr * (.006 * bump(y, .135, .05) + .002) + .005 * sstep(.13, .09, y) * np.cos(th).clip(0)
        for m in self.leg_tube(kn - .022, .062, 30, e, (self.b.V, self.b.T)):
            n = len(m['V']); q = piece(m['V'], m['T'], color, N=m['N'], UV=np.c_[m['aux'][:, 0] * .06, m['aux'][:, 1]] * 6); q['W'] = m['W']; self.gear.append(q)
            # rim: turned over the top edge
            top = m['V'].reshape(30, 33, 3)[0]; c = top.mean(0); inn = c + (top - c) * .90 - [0, .012, 0]; v = np.r_[top + [0, .002, 0], inn]; t = grid(33, 2)
            if np.cross(v[t[0, 1]] - v[t[0, 0]], v[t[0, 2]] - v[t[0, 0]])[1] < 0: t = t[:, ::-1]
            r = piece(v, t, color); r['W'] = np.repeat(m['W'][:33], 2, 0).reshape(33, 2, NB).transpose(1, 0, 2).reshape(-1, NB); self.gear.append(r)

    def shoes(self, P, color, top=.095):
        """Derby boots: welted sole, laces; the sock becomes the ankle of the boot."""
        m, A, V, ref, w = mh.fit_proxy('shoes_shoes03', P)
        T, U = mh.triangles(A); W = (self.b.W[ref] * w[..., None]).sum(1); W = np.clip(W, 0, None); W /= W.sum(1, keepdims=True)
        # shoes stay stiff: ankle and foot only
        X = self.b.rig.warp(V, W); n = mh.normals(X, T); 
        T = T[(X[T][:, :, 1] < top).all(1)]  # the sock is hidden by puttees or boot shafts
        C = np.repeat(np.asarray(color, float)[None], len(X), 0); sole = X[:, 1] < .016; C[sole] *= .45
        q = piece(X, T, color, N=n); q['C'] = C; q['W'] = W; self.gear.append(q)

    # ---- equipment ----
    def ring(self, c, e1, e2, phi, on=None, off=.004, sm=2.0, closed=True):
        """Points where rays from c, turning from e1 towards e2, leave the tunic: a strap's path."""
        c, e1, e2 = (np.asarray(x, float) for x in (c, e1, e2)); D = np.cos(phi)[:, None] * e1 + np.sin(phi)[:, None] * e2
        V, T = on or (self.tV, self.tT)
        r = raycast(np.repeat(c[None], len(phi), 0), D, V, T)
        if closed: r = ndimage.gaussian_filter1d(fill_ring(r), sm, mode='wrap')
        else: r = ndimage.gaussian_filter1d(np.interp(np.arange(len(phi)), np.flatnonzero(np.isfinite(r)), r[np.isfinite(r)]), sm, mode='nearest')
        C = c + D * (r + off)[:, None]; ax = np.cross(e1, e2)
        t = (np.roll(C, -1, 0) - np.roll(C, 1, 0)) if closed else np.gradient(C, axis=0); N = np.cross(t, ax); N /= np.linalg.norm(N, axis=1, keepdims=True)
        if (N * D).sum() < 0: N = -N
        return C, N, ax

    def belt(self, color=LEATHER, buckle=BRASS, plate=False, width=.046):
        sk = self.skirt; V = np.r_[self.tV, sk['V']]; T = np.r_[self.tT, sk['T'] + len(self.tV)]
        phi = np.linspace(0, 2 * np.pi, 65)[:-1]; C, N, ax = self.ring((0, WAIST, 0), (0, 0, 1), (1, 0, 0), phi, on=(V, T), off=.003)
        N[:, 1] = 0; N /= np.linalg.norm(N, axis=1, keepdims=True)
        self.beltC, self.beltN = C, N
        m = ribbon(C, N, width, .0045, color, closed=True, side=(0, 1, 0)); self.gear.append(follow(m, self.tV, self.tW, 20))
        if plate: b = [rbox((.058, .046, .006), .003, buckle), place(rbox((.026, .026, .004), .002, buckle), (0, 0, .004))]
        else:
            b = [place(rbox((.056, .007, .006), .003, buckle, 3), (0, s * .025, 0)) for s in (1, -1)] + [place(rbox((.007, .056, .006), .003, buckle, 3), (s * .026, 0, 0)) for s in (1, -1)] + [place(rbox((.004, .046, .004), .002, buckle, 3), (0, 0, .003))]
        b = merge(b); place(b, C[0] + N[0] * .007); self.metal.append(rigid(b, self.tV, self.tW))

    def on_belt(self, m, deg, dy=0, out=0, tilt=0):
        """Hang a piece from the belt, `deg` round from the front towards his left."""
        i = int(round((deg % 360) / 360 * len(self.beltC))) % len(self.beltC); C, N = self.beltC[i], self.beltN[i]
        place(m, roll=tilt); place(m, C + N * (out + .004) + [0, dy, 0], yaw=np.arctan2(N[0], N[2]))
        return rigid(m, np.r_[self.tV, self.skirt['V']], np.r_[self.tW, self.skirt['W']], C + [0, dy * .6, 0])

    def pouch(self, deg, size=(.062, .066, .036), color=LEATHER, stud=BRASS, dy=-.012):
        w, h, d = size
        body = place(rbox(size, .007, color, puff=.002), (0, 0, d / 2)); flap = place(rbox((w + .003, h * .5, d + .004), .007, np.multiply(color, 1.12)), (0, h * .27, d / 2 + .001))
        tab = place(rbox((.013, h * .42, .003), .0012, color, 3), (0, -h * .02, d + .0045))
        self.gear += [self.on_belt(x, deg, dy) for x in (body, flap, tab)]
        self.metal.append(self.on_belt(place(dome(.0042, stud, 8), (0, -h * .14, d + .006)), deg, dy))

    def strap(self, x0, x1, color=LEATHER, width=.03, front=True, back=True, buckle=BRASS, y=WAIST):
        """Over the shoulder: from the belt in front at x0, over the top, to the belt behind at x1."""
        n = 49; phi = np.linspace(-1.32, np.pi + 1.32, n); c = np.array([0, 1.25, 0.0]); t = np.linspace(0, 1, n)
        x = x0 + (x1 - x0) * sstep(.12, .95, t); xs = np.where(t < .5, x0 + (np.sign(x0) * .088 - x0) * sstep(0, .42, t), np.sign(x0) * .088 + (x1 - np.sign(x0) * .088) * sstep(.58, 1, t))
        O = np.stack([xs, 0 * xs + c[1], 0 * xs], 1); D = np.stack([0 * phi, np.sin(phi), np.cos(phi)], 1)
        r = raycast(O, D, self.tunic['V'], self.tunic['T']); r = np.interp(np.arange(n), np.flatnonzero(np.isfinite(r)), r[np.isfinite(r)]); r = ndimage.gaussian_filter1d(r, 1.3, mode='nearest')
        C = O + D * (r + .0025)[:, None]; k = C[:, 1] > y - .01
        C = C[k]; g = np.gradient(C, axis=0); N = np.cross(g, np.repeat([[1.0, 0, 0]], len(C), 0)); N /= np.linalg.norm(N, axis=1, keepdims=True); 
        if (N * D[k]).sum() < 0: N = -N
        self.gear.append(follow(ribbon(C, N, width, .0038, color), self.tV, self.tW, 12))
        if buckle is not None and front:
            i = int(len(C) * .2); b = merge([place(rbox((width + .010, .005, .004), .002, buckle, 3), (0, s * .010, 0)) for s in (1, -1)] + [place(rbox((.005, .024, .004), .002, buckle, 3), (s * (width / 2 + .003), 0, 0)) for s in (1, -1)])
            R = self._to(N[i]); b['V'] = b['V'] @ R.T + C[i] + N[i] * .005; b['N'] = b['N'] @ R.T; self.metal.append(rigid(b, self.tV, self.tW))
        return C, N

    def sling(self, shoulder=1, color=CANVAS, width=.036, lift=.0062, low=-.62):
        """A loop from one shoulder to the opposite hip."""
        s = shoulder; phi = np.linspace(0, 2 * np.pi, 73)[:-1]; e1 = np.array([s * .50, .86, 0]); e1 /= np.linalg.norm(e1)
        sk = self.skirt; V = np.r_[self.tunic['V'], sk['V']]; T = np.r_[self.tT, sk['T'] + len(self.tV)]
        C, N, _ = self.ring((-s * .012, 1.215, 0), e1, (0, 0, 1), phi, on=(V, T), off=lift, sm=1.6)
        self.gear.append(follow(ribbon(C, N, width, .0032, color, closed=True), np.r_[self.tV, sk['V']], np.r_[self.tW, sk['W']], 12)); return C, N

    def bag(self, deg, size, color, dy, puff=.008, flap=True, straps=0, tilt=0):
        w, h, d = size
        ms = [place(rbox(size, .014, color, puff=puff), (0, 0, d / 2))]
        if flap: ms.append(place(rbox((w + .006, h * .55, d + .008), .012, np.multiply(color, 1.08), puff=puff * .8), (0, h * .25, d / 2)))
        for i in range(straps): ms.append(place(rbox((.016, h * .72, .004), .0015, LEATHER, 3), ((i - (straps - 1) / 2) * w * .5, h * .05, d + puff + .006)))
        self.gear += [self.on_belt(m, deg, dy, tilt=tilt) for m in ms]

    def bottle(self, deg, cover, dy=-.085):
        b = lathe([(0, -.085), (.045, -.080), (.060, -.055), (.063, 0), (.058, .045), (.030, .068), (.018, .072), (.017, .092), (0, .093)], cover, 16, (1, .56)); b = place(b, (0, 0, .036))
        cap = place(lathe([(.019, .086), (.020, .100), (.012, .104), (0, .105)], BLACK, 10), (0, 0, .036))
        sr = [place(rbox((.014, .15, .077), .006, LEATHER, 3), (s * .020, -.004, .036)) for s in (1, -1)]
        self.gear += [self.on_belt(x, deg, dy, tilt=.06) for x in [b, cap] + sr]

    def canister(self, deg, color, dy=-.13, tilt=.5):
        """fluted gas-mask tin"""
        ys = np.linspace(-.12, .12, 26); prof = [(0, -.122), (.050, -.121)] + [(.053 - .0028 * (i % 2), y) for i, y in enumerate(ys)] + [(.056, .121), (.056, .145), (.05, .150), (0, .151)]
        self.metal.append(self.on_belt(place(lathe(prof, color, 18), (0, 0, .058)), deg, dy, tilt=tilt))

    def holster(self, deg=80, color=LEATHER):
        self.gear += [self.on_belt(place(rbox((.075, .155, .034), .012, color, puff=.006), (0, -.075, .018)), deg, tilt=.10), self.on_belt(place(rbox((.080, .075, .040), .014, np.multiply(color, 1.1), puff=.005), (0, -.018, .019)), deg, tilt=.10)]
        self.metal.append(self.on_belt(place(dome(.005, BRASS, 8), (0, -.055, .042)), deg, tilt=.10))

    def pack(self, color, roll_=None, y=1.215):
        """A square pack with a rolled blanket over it."""
        z = min(self.surface(0, y, False)[0][2], self.surface(0, y - .1, False)[0][2]) - .002
        ms = [place(rbox((.285, .275, .105), .022, color, puff=.012), (0, y, z - .056)), place(rbox((.292, .165, .114), .020, np.multiply(color, 1.1), puff=.010), (0, y + .062, z - .056))]
        ms += [place(rbox((.018, .24, .005), .002, LEATHER, 3), (s * .075, y - .005, z - .125)) for s in (1, -1)]
        if roll_ is not None:
            n = 40; t = np.linspace(-1, 1, n); path = np.stack([.155 * np.clip(t * 1.7, -1, 1), y + .165 - .02 * 0 - .26 * (np.abs(t) - .58).clip(0) / .42 * 1.0, 0 * t + z - .055], 1)
            path = ndimage.gaussian_filter1d(path, 2.0, axis=0, mode='nearest'); g = np.gradient(path, axis=0); g /= np.linalg.norm(g, axis=1, keepdims=True); a = np.linspace(0, 2 * np.pi, 15)
            f = np.cross(g, [0, 0, 1.0]); f /= np.linalg.norm(f, axis=1, keepdims=True); k = np.repeat([[0, 0, 1.0]], n, 0)
            r = .042 + .0025 * noise(np.stack([np.tile(t[:, None] * 9, (1, 15)), np.cos(a)[None] * 2 + 0 * t[:, None], np.sin(a)[None] * 2 + 0 * t[:, None]], -1)); r[[0, -1]] *= .55; r[[1, -2]] *= .92
            for u in (-.3, .3, -.8, .8): r -= .005 * bump(t, u, .022)[:, None]
            V = path[:, None] + (f[:, None] * np.cos(a)[None, :, None] + k[:, None] * np.sin(a)[None, :, None]) * r[..., None]
            T = grid(15, n); V = V.reshape(-1, 3); N = mh.normals(V, T)
            if (N * (V - np.repeat(path, 15, 0))).sum() < 0: T = T[:, ::-1]; N = -N
            ms.append(piece(V, T, roll_, N=N))
        for m in ms: m['W'] = bone_w(len(m['V']), chest=.9, spine=.1)
        self.gear += ms

    # ---- texture ----
    def bake(self):
        m = merge([{k: x[k] for k in ('V', 'T', 'N', 'UV', 'h', 'kind', 'arm', 'aux')} for x in self.cloth])
        # the lower-leg and trouser pieces of both legs share texture where they mirror
        at = np.c_[m['V'], m['N'], m['h'], m['kind'], m['arm'], m['aux']]
        # the unfolded greatcoat skirt needs its own angle attribute, already in aux
        I, cov = rasterize(m['UV'], m['T'], at)
        P, N, h0, kind, arm, aux = I[..., :3], I[..., 3:6], I[..., 6], np.round(I[..., 7]), I[..., 8], I[..., 9:]
        H = np.zeros((SIZE, SIZE), np.float32); D = np.ones((SIZE, SIZE), np.float32)  # height, albedo
        def seam(d, w=.0016, depth=.0016):
            """a sewn seam where d crosses zero"""
            return -depth * np.exp(-(d / w) ** 2)
        def stitch(d, off, along, w=.0007):
            dash = (np.sin(along * 2 * np.pi / .0042) > -.35)
            return -.0009 * np.exp(-((np.abs(d) - off) / w) ** 2) * dash
        def patch(x, y, w, h, r=.008, t=.0022, point=0.0):
            """a sewn-on panel: (height, distance inside its edge)"""
            if point: h = h + point * (1 - np.abs(x) / w).clip(0)
            qx, qy = np.abs(x) - w + r, np.where(y > 0, y - h[...] + r if np.ndim(h) else y - h + r, -y - (h if not np.ndim(h) else h) + r)
            d = -(np.hypot(qx.clip(0), qy.clip(0)) + np.minimum(np.maximum(qx, qy), 0) - r); return t * sstep(-.0008, .0012, d), d
        for k in range(5):
            c = cov & (kind == k)
            if not c.any(): continue
            p, n, a, ax = P[c], N[c], arm[c], aux[c]; x, y, z = p.T; fr = z > .0
            h = np.zeros(len(p), np.float32); dark = np.zeros(len(p), np.float32)
            if k == 0:
                h += a * self.f.sleeve(p) + (1 - a) * self.f.torso(p, WAIST) - h0[c]
                body = a < .5
                e = x - FRONT; f = fr & body
                h += f * (.0022 * sstep(.0008, -.0008, e) + stitch(e, .006, y) * (e < 0)); dark += f * .5 * np.exp(-((e - .0012) / .0015) ** 2)
                h += np.where((~fr) & body, seam(x) + stitch(x, .0035, y), 0)
                h += seam(a - .5, .035, .0018) + np.where(np.abs(a - .56) < .05, -.0006 * (np.sin((y + z) * 1500) > -.3) * bump(a, .56, .012), 0)
                h += np.where(body & (y < 1.36), seam(z - .012, .0016), 0) + np.where(body & (y > 1.36) & (np.abs(x) < .19), seam(z + .004, .0016), 0)
                if not self.coat:
                    for s in (1, -1):
                        ph, d = patch(x - s * .082, y - 1.222, .046, .062); g = f & (d > -.01)
                        fl = y - (1.283 - (.026 - .010 * np.abs(x - s * .082) / .046 * 0 + .012 * (1 - np.abs(x - s * .082) / .046)))
                        fh = .0020 * sstep(-.0006, .001, fl)
                        h += np.where(g, ph + (d > 0) * fh + stitch(d, .0035, x + y) * (d > 0) + (d > 0) * .0016 * bump(x, s * .082, .007) * (fl < 0), 0)
                        dark += np.where(g, .55 * np.exp(-((d + .0012) / .0018) ** 2) + (d > 0) * .55 * np.exp(-((fl + .0015) / .002) ** 2), 0)
                # turned-back cuffs
                t, _ = self.f.limb(np.c_[np.abs(x), y, z], self.f.p['shL'], self.f.p['elL'], self.f.p['handL'])
                cu = (t - 1.66); h += a * (.0026 * sstep(-.004, .004, cu) + stitch(cu, .02, z + y)); dark += a * .5 * np.exp(-((cu + .008) / .008) ** 2)
                dark += .30 * bump(y, WAIST + .028, .012) * (1 - a)
                pit = np.hypot(np.abs(x) - .165, y - 1.30); dark += .35 * np.exp(-(pit / .045) ** 2)
            elif k == 1:
                h += self.f.legs(p) - h0[c]; sx = np.abs(x)
                h += seam(z - .004, .0016) * (n[:, 0] * np.sign(x) > .3) + seam(z + .002) * (n[:, 0] * np.sign(x) < -.3)
                kn = self.f.p['knL'][1]; dark += .5 * sstep(.78, .92, y) + .25 * bump(sx, .02, .03) * sstep(.6, .8, y)
            elif k == 2:
                th, yy = ax.T; H2 = self.f.skirt(th, yy, WAIST, self.bottom, p) * (.35 + .65 * sstep(0, .06, WAIST - yy)); h += (H2 - h0[c]) * .8
                r = np.hypot(x, z); hem = yy - self.bottom - .018; h += stitch(hem, .0, th * r) + .0008 * sstep(.001, -.001, hem)
                d = (2 * np.pi + FRONT / .13 - th) * r; h += .002 * sstep(-.001, .001, d) * 0 + stitch(d, .006, yy); dark += .6 * np.exp(-(((th - FRONT / .13) * r) / .003) ** 2)
                h += seam(np.sin(th) * r) * (np.cos(th) < 0)
                sd = ((th + np.pi) % (2 * np.pi) - np.pi); 
                yc, hh = (.80, .075) if self.coat else (.862, .062)
                for s in (1, -1):
                    ph, d = patch((sd - s * .80) * .165, yy - yc, .070, hh); fl = yy - (yc + hh - .038 - .010 * (1 - np.abs(sd - s * .80) * .165 / .07)); g = d > -.01
                    h += np.where(g, ph * 1.2 + (d > 0) * .0022 * sstep(-.0006, .001, fl) + stitch(d, .004, th * r + yy) * (d > 0), 0); dark += np.where(g, .5 * np.exp(-((d + .0012) / .002) ** 2) + (d > 0) * .6 * np.exp(-((fl + .0018) / .0022) ** 2), 0)
                dark += .45 * sstep(WAIST - .055, WAIST - .02, yy)
            elif k == 3:
                u, v = ax.T; h += stitch(v - .93, .045, u * .4, .006) + seam(v - .5, .02, .001); dark += .4 * sstep(.35, 0, v) + .3 * (v > .97)
            elif k == 4:
                th, yy = ax.T; f = (yy / .046 + th / (2 * np.pi)) % 1; h += .0007 * noise(np.stack([th * 2.5, yy * 90, f * 3], -1)); dark += .75 * np.exp(-(np.minimum(f, 1 - f) / .06) ** 2)
            w = noise(p * 900) * .00010 + noise(p * 420) * .00012; h += w  # nap of the wool
            H[c] = h
            wear = noise(p * 5 + 9) * .5 + noise(p * 17) * .3 + noise(p * 60) * .2
            mud = sstep(.62, .16, y) * (.35 + .5 * noise(p * 12).clip(0)) if k in (1, 4) else sstep(.82, .74, y) * .10 * (k == 2)
            D[c] = (1 + wear * .11) * (1 - .62 * dark.clip(0, 1)) * (1 - .35 * mud)
        # hollows of folds hold shadow, crests catch the light and wear pale
        Hp = pad(H, cov); fold = pad(h0, cov); full = Hp + fold
        for sig, k in ((3, 40), (10, 34), (28, 26)): D *= np.clip(1 + k * (full - ndimage.gaussian_filter(full, sig)), .66, 1.09)
        nm = normal_map(P, H, cov, 1.0); alb = pad(D, cov).clip(0, 1.5)
        return nm, alb
