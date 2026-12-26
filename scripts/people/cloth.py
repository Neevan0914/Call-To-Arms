"""Uniforms: loose cloth shells grown from the body, lofted skirts and collars, and the baked
fold / seam / pocket detail that goes on them."""
import numpy as np
from scipy import ndimage, sparse
from scipy.spatial import cKDTree
import mhdata as mh
from rig import IDX, NAMES

SIZE = 2048
_rng = np.random.default_rng(11)
_perm = np.tile(_rng.permutation(256), 3)
_grad = _rng.normal(size=(256, 3)); _grad /= np.linalg.norm(_grad, axis=1, keepdims=True)


def noise(p):
    """Gradient noise, about -1..1, p: (..., 3)"""
    p = np.asarray(p, np.float32); i = np.floor(p).astype(np.int32); f = p - i; i &= 255
    u = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0
    for dx in (0, 1):
        wx = u[..., 0] if dx else 1 - u[..., 0]
        for dy in (0, 1):
            wy = u[..., 1] if dy else 1 - u[..., 1]
            for dz in (0, 1):
                wz = u[..., 2] if dz else 1 - u[..., 2]
                h = _perm[_perm[_perm[(i[..., 0] + dx) & 255] + ((i[..., 1] + dy) & 255)] + ((i[..., 2] + dz) & 255)]
                g = _grad[h]
                out = out + wx * wy * wz * (g[..., 0] * (f[..., 0] - dx) + g[..., 1] * (f[..., 1] - dy) + g[..., 2] * (f[..., 2] - dz))
    return out * 1.6


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def bump(x, c, w):
    return np.exp(-((x - c) / w) ** 2)


def ridge(n):
    """Cloth folds: rounded crests, tighter valleys."""
    return 1 - np.minimum(1, np.abs(n) * 2.2) ** 0.8


# ---------------------------------------------------------------- mesh helpers
def adjacency(T, n):
    e = np.r_[T[:, :2], T[:, 1:], T[:, ::2]]; e = np.r_[e, e[:, ::-1]]
    A = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)).tocsr(); A.data[:] = 1
    d = np.maximum(np.asarray(A.sum(1)).ravel(), 1)
    return sparse.diags(1 / d) @ A


def compact(T, *arrays):
    u, inv = np.unique(T, return_inverse=True)
    return (inv.reshape(-1, 3),) + tuple(a[u] for a in arrays)


def subdivide(T, *arrays):
    """Midpoint subdivision; every array is interpolated."""
    e = np.sort(np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], 1)
    u, inv = np.unique(e, axis=0, return_inverse=True); inv = inv.reshape(3, -1)
    n = len(arrays[0]); a, b, c = n + inv[0], n + inv[1], n + inv[2]
    T2 = np.r_[np.c_[T[:, 0], a, c], np.c_[a, T[:, 1], b], np.c_[c, b, T[:, 2]], np.c_[a, b, c]]
    return (T2,) + tuple(np.r_[x, (x[u[:, 0]] + x[u[:, 1]]) / 2] for x in arrays)


def grid(nu, nv, closed=False):
    """Triangles of a (nv rows) x (nu columns) grid of vertices, facing outward for u anticlockwise seen from above, v up."""
    T = []
    for j in range(nv - 1):
        for i in range(nu - 1):
            a, b, c, d = j * nu + i, j * nu + i + 1, (j + 1) * nu + i, (j + 1) * nu + i + 1
            T += [(a, b, d), (a, d, c)]
    return np.array(T)


def merge(ms):
    ms = [m for m in ms if m is not None and len(m['T'])]
    keys = set(ms[0]).intersection(*ms) - {'T'}
    out, o, T = {k: np.concatenate([m[k] for m in ms]) for k in keys}, 0, []
    for m in ms: T.append(m['T'] + o); o += len(m['V'])
    out['T'] = np.concatenate(T); return out


def raycast(O, D, V, T, far=True):
    """Distance along each ray to the farthest (or nearest) triangle, nan on a miss."""
    a, e1, e2 = V[T[:, 0]], V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]
    out = np.full(len(O), np.nan)
    for i in range(len(O)):
        h = np.cross(D[i], e2); det = (e1 * h).sum(1)
        with np.errstate(divide='ignore', invalid='ignore'):
            f = 1 / det; s = O[i] - a; u = f * (s * h).sum(1); q = np.cross(s, e1); v = f * (q @ D[i]); t = f * (e2 * q).sum(1)
        ok = (np.abs(det) > 1e-12) & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > 0)
        if ok.any(): out[i] = t[ok].max() if far else t[ok].min()
    return out


def fill_ring(r):
    ok = np.isfinite(r); n = len(r); x = np.arange(n)
    return np.interp(x, np.r_[x[ok] - n, x[ok], x[ok] + n], np.tile(r[ok], 3))


# ---------------------------------------------------------------- folds
class Folds:
    """Height (metres) of the large folds at bind-pose points. Limbs are followed by their own axes."""

    def __init__(self, rig):
        self.p = rig.p

    def limb(self, P, a, b, c):
        """distance along a->b->c (0 at a, 1 at b, 2 at c) and distance from that axis"""
        def seg(A, B):
            d = B - A; t = ((P - A) @ d) / (d @ d); q = P - A - np.clip(t, 0, 1)[..., None] * d
            return t, np.linalg.norm(q, axis=-1)
        t1, d1 = seg(a, b); t2, d2 = seg(b, c)
        first = d1 < d2
        return np.where(first, t1, 1 + t2), np.minimum(d1, d2)

    def sleeve(self, P):
        S = np.where(P[..., :1] > 0, 1, -1); Q = P * np.concatenate([S, np.ones_like(S), np.ones_like(S)], -1)
        t, d = self.limb(Q, self.p['shL'], self.p['elL'], self.p['handL'])
        seed = S[..., 0] * 7.3
        w = noise(Q * 13 + 4 * S) * .55
        ring = noise(np.stack([t * 7.5 + w * 1.2 + seed, Q[..., 2] * 7 + seed, Q[..., 1] * 5 + w], -1))
        ring2 = noise(np.stack([t * 15 + w * 1.6 + seed, Q[..., 2] * 11, Q[..., 1] * 9], -1))
        elbow = bump(t, 1.0, .33); top = bump(t, .12, .22); cuff = bump(t, 1.72, .24)
        return (ridge(ring) - .5) * (.0085 * elbow + .005 * top + .0045 * cuff + .002) + (ridge(ring2) - .5) * (.003 * elbow + .0018 * cuff + .0008)

    def torso(self, P, waist=1.0):
        x, y, z = P[..., 0], P[..., 1], P[..., 2]; ax = np.abs(x)
        s = np.sign(x)
        w = noise(P * 7) * .7
        # pull lines from the armpits towards the chest and the middle of the back
        dx, dy = ax - .185, y - 1.315
        ang = np.arctan2(dy, -dx); dist = np.hypot(dx, dy)
        rad = noise(np.stack([ang * 2.0 + w * 1.1, dist * 9, s * 3 + np.sign(z) * 9], -1))
        armpit = np.exp(-(dist / .11) ** 2) * sstep(.02, .075, dist)
        # cloth gathered by the belt
        g = noise(np.stack([x * 17 + w * 1.3, y * 4.5 + w, z * 17], -1))
        gather = np.exp(-(np.clip(y - waist, 0, 9) / .085) ** 2)
        # slack across the ribs and the small of the back
        sl = noise(np.stack([x * 6 + w, y * 15 + x * 9 * s + w * 1.4, z * 6], -1))
        slack = bump(y, 1.12, .085) * (.55 + .45 * sstep(.05, .13, ax))
        soft = noise(P * 9 + 20)
        return (ridge(rad) - .5) * .0055 * armpit + (ridge(g) - .45) * .0062 * gather + (ridge(sl) - .5) * .0055 * slack + soft * .0016

    def legs(self, P, knee_gather=True):
        S = np.where(P[..., :1] > 0, 1, -1); x = P[..., 0] * S[..., 0]; y, z = P[..., 1], P[..., 2]
        Q = np.stack([x, y, z], -1)
        w = noise(Q * 8 + 3 * S) * .7
        kn = self.p['knL'][1]
        ring = noise(np.stack([y * 21 + w * 1.7 + x * 5, x * 6 + S[..., 0] * 5, z * 6], -1))
        drag = noise(np.stack([x * 13 + y * 2 + w, y * 3.4 + S[..., 0] * 4, z * 13], -1))
        return (ridge(ring) - .5) * (.010 * bump(y, kn + .035, .06) + .002) + (ridge(drag) - .5) * .008 * bump(y, kn + .21, .15) + noise(Q * 10) * .0015

    def skirt(self, th, y, top, bottom, P):
        k = sstep(top, bottom, y) if top < bottom else 1 - sstep(bottom, top, y)
        n = noise(np.stack([np.cos(th) * 2.5, np.sin(th) * 2.5, y * 1.8], -1))
        n2 = noise(np.stack([np.cos(th) * 5 + 4, np.sin(th) * 5, y * 3], -1))
        return (ridge(n) - .45) * (.004 + .014 * k) + (ridge(n2) - .5) * .003


# ---------------------------------------------------------------- shells
class Body:
    def __init__(self, rig, P):
        self.rig, self.V = rig, rig.warp(P)
        A = mh.load('base.pack')[1]
        T, U = mh.triangles(A); k = T.max(1) < 13380
        self.T, self.U = T[k], U[k]; self.uv = A['uvs'].reshape(-1, 2).astype(float)
        self.W = rig.W; self.L = adjacency(self.T, len(self.V))
        w = self.W; g = lambda *n: w[:, [IDX[i] for i in n]].sum(1)
        self.arm = g('shL', 'elL', 'shR', 'elR'); self.hand = w[:, [i for i, n in enumerate(NAMES) if n[:2] in ('ha', 'ix', 'fg', 'tb')]].sum(1)
        self.leg = g('thL', 'thR', 'knL', 'knR'); self.shin = g('knL', 'knR'); self.foot = g('ftL', 'ftR')
        self.headw = 1 - w[:, :17].sum(1) + g('head') + g('neck') - w[:, 22:].sum(1)
        self.torso = g('hips', 'spine', 'chest')

    def loose(self, iters, pre=6):
        """The body with its hollows bridged, the way hanging cloth does."""
        x = self.V.copy()
        for _ in range(pre): x = .5 * x + .5 * (self.L @ x)
        for _ in range(iters):
            n = mh.normals(x, self.T); d = ((self.L @ x - x) * n).sum(1).clip(0)
            x = x + n * d[:, None]
            x = .85 * x + .15 * (self.L @ x)
        return x

    def shell(self, keep, X, sub=1, relax=2):
        """Cut faces whose vertices all satisfy `keep` out of the body, on surface X, subdivided."""
        f = keep[self.T].all(1)
        T, U = self.T[f], self.U[f]
        key = T.reshape(-1) * (1 << 20) + U.reshape(-1); u, inv = np.unique(key, return_inverse=True)
        vi, ui = u >> 20, u & ((1 << 20) - 1)
        T = inv.reshape(-1, 3); V, W, uv, weld = X[vi], self.W[vi], self.uv[ui], vi
        for _ in range(sub):
            # weld ids carry across the subdivision so seams stay closed
            e = np.sort(np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], 1); e = np.unique(e, axis=0)
            wk = np.sort(weld[e], 1); _, wi = np.unique(wk, axis=0, return_inverse=True)
            T, V, W, uv = subdivide(T, V, W, uv)
            weld = np.r_[weld, weld.max() + 1 + wi.reshape(-1)]
            _, weld = np.unique(weld, return_inverse=True)
            V = smooth(V, T, weld, relax)
        return dict(T=T, V=V, W=W, UV=np.c_[uv[:, 0], 1 - uv[:, 1]], weld=weld)


def smooth(V, T, weld, it, lam=.5):
    n = weld.max() + 1; Tw = weld[T]; L = adjacency(Tw, n)
    cnt = np.bincount(weld, minlength=n)[:, None]; X = np.zeros((n, V.shape[1])); np.add.at(X, weld, V); X /= cnt
    # keep open edges where they are
    e = np.sort(np.r_[Tw[:, :2], Tw[:, 1:], Tw[:, ::2]], 1); u, c = np.unique(e, axis=0, return_counts=True)
    fixed = np.zeros(n, bool); fixed[u[c == 1].ravel()] = True
    for _ in range(it): X = np.where(fixed[:, None], X, (1 - lam) * X + lam * (L @ X))
    return X[weld]


def displace(m, h):
    n = mh.normals(m['V'], m['T'], m.get('weld'))
    m['V'] = m['V'] + n * h[:, None]; m['N'] = mh.normals(m['V'], m['T'], m.get('weld')); return m


# ---------------------------------------------------------------- baking
def rasterize(UV, T, attrs, size=SIZE):
    """Interpolate per-vertex attributes over the texture. Returns image (h, w, k) and coverage."""
    out = np.zeros((size, size, attrs.shape[1]), np.float32); cov = np.zeros((size, size), bool)
    p = UV * size - .5
    for t in T:
        a, b, c = p[t]
        x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int); x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int)
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size - 1), min(y1, size - 1)
        if x1 < x0 or y1 < y0: continue
        d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(d) < 1e-9: continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        w1 = ((X - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (Y - a[1])) / d
        w2 = ((b[0] - a[0]) * (Y - a[1]) - (X - a[0]) * (b[1] - a[1])) / d
        w0 = 1 - w1 - w2; k = (w0 >= -.02) & (w1 >= -.02) & (w2 >= -.02)
        if not k.any(): continue
        out[Y[k], X[k]] = w0[k, None] * attrs[t[0]] + w1[k, None] * attrs[t[1]] + w2[k, None] * attrs[t[2]]
        cov[Y[k], X[k]] = True
    return out, cov


def pad(img, cov):
    i = ndimage.distance_transform_edt(~cov, return_distances=False, return_indices=True)
    return img[tuple(i)]


def normal_map(P, h, cov, strength=1.0):
    """Tangent-space normals (glTF: +y up the image) of height h (metres) over surface positions P."""
    P = pad(P, cov); h = pad(h, cov)
    du = lambda a: (np.roll(a, -1, 1) - np.roll(a, 1, 1)) / 2
    dv = lambda a: (np.roll(a, -1, 0) - np.roll(a, 1, 0)) / 2
    Pu, Pv = du(P), dv(P); lu = np.linalg.norm(Pu, axis=-1), np.linalg.norm(Pv, axis=-1)
    med = np.median(lu[0][cov]), np.median(lu[1][cov])
    # at island borders the finite differences jump: fall back to the typical texel size
    su = np.where((lu[0] > med[0] * 4) | (lu[0] < med[0] * .2), med[0], lu[0]); sv = np.where((lu[1] > med[1] * 4) | (lu[1] < med[1] * .2), med[1], lu[1])
    hu, hv = du(h) / su * strength, dv(h) / sv * strength
    edge = ~ndimage.binary_erosion(cov, iterations=2); hu[edge] = 0; hv[edge] = 0
    n = np.stack([-hu, hv, np.ones_like(hu)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)
