"""Faces: each is the MakeHuman head with its own shape, skin, hair, brows and beard. Hands come with
the head, so they always match its skin."""
import io
import numpy as np
from PIL import Image
from scipy import ndimage
import mhdata as mh
from cloth import noise, sstep, bump, adjacency, merge, rasterize, pad
from rig import IDX, NAMES

# the atlas: the head from the skin texture on the left, the hands turned on their side on the right
SRC_HEAD, SRC_HAND = (.632, .165, .999, .866), (.350, .795, .775, .999)  # u0, v0, u1, v1 in the 2048 skin
AW, AH = 1024, 1280
DST_HEAD, DST_HAND = (0, 0, 670 / AW, 1), (680 / AW, 0, 1012 / AW, 690 / AH)
SRC_NECK, DST_NECK = (.18, .012, .58, .125), (680 / AW, 700 / AH, 1012 / AW, 900 / AH)
MOUTH = (.80, .90)  # everything inside the mouth samples this dark red corner


def to_atlas(uv):
    """MakeHuman uv (v down) -> atlas uv; (n, 2) and which region each belongs to"""
    u, v = uv.T; out = np.tile(np.array(MOUTH), (len(uv), 1)).astype(float)
    a = (u > SRC_HEAD[0]) & (v > SRC_HEAD[1]) & (v < .858)
    out[a, 0] = DST_HEAD[0] + (u[a] - SRC_HEAD[0]) / (SRC_HEAD[2] - SRC_HEAD[0]) * DST_HEAD[2]
    out[a, 1] = (v[a] - SRC_HEAD[1]) / (SRC_HEAD[3] - SRC_HEAD[1])
    b = (u > SRC_HAND[0]) & (u < SRC_HAND[2]) & (v > SRC_HAND[1])
    out[b, 0] = DST_HAND[0] + (v[b] - SRC_HAND[1]) / (SRC_HAND[3] - SRC_HAND[1]) * (DST_HAND[2] - DST_HAND[0])
    out[b, 1] = DST_HAND[1] + (SRC_HAND[2] - u[b]) / (SRC_HAND[2] - SRC_HAND[0]) * (DST_HAND[3] - DST_HAND[1])
    n = (u > SRC_NECK[0]) & (u < SRC_NECK[2]) & (v < SRC_NECK[3])
    out[n, 0] = DST_NECK[0] + (u[n] - SRC_NECK[0]) / (SRC_NECK[2] - SRC_NECK[0]) * (DST_NECK[2] - DST_NECK[0])
    out[n, 1] = DST_NECK[1] + (v[n] - SRC_NECK[1]) / (SRC_NECK[3] - SRC_NECK[1]) * (DST_NECK[3] - DST_NECK[1])
    return out, a, b


def crop(im, r): w, h = im.size; return im.crop((int(r[0] * w), int(r[1] * h), int(r[2] * w), int(r[3] * h)))


def split(T, U, uv, V, W):
    key = T.reshape(-1).astype(np.int64) * (1 << 20) + U.reshape(-1); u, inv = np.unique(key, return_inverse=True)
    vi, ui = u >> 20, u & ((1 << 20) - 1); return inv.reshape(-1, 3), V[vi], W[vi], np.c_[uv[ui, 0], 1 - uv[ui, 1]], vi


def rig_shift(d, P0):
    j = mh.load('base.pack')[0]['joints']; return .5 * d[j['head____head']].mean(0) + .5 * (d[j['eye.L____head']].mean(0) + d[j['eye.R____head']].mean(0)) / 2


class Head:
    def __init__(self, rig, base, shape, skin, hair=None, brows='eyebrow001', eyes='brown', hair_rgb=(.05, .03, .018), stubble=.35, beard=0, moustache=0, tone=(1, 1, 1), scar=False, grey=0):
        self.rig = rig; P = mh.morph({k: base.get(k, 0) + shape.get(k, 0) for k in {**base, **shape}}); self.P = P
        self.hair_rgb = np.array(hair_rgb); self.o = dict(stubble=stubble, beard=beard, moustache=moustache, tone=tone, scar=scar)
        self.skin_name, self.hair_name, self.brows, self.eyes = skin, hair, brows, eyes
        # only the head changes between faces: the neck must still sit in the same collar
        P0 = mh.morph(base); hw = rig.W[:, [IDX[n] for n in ('head', 'jaw', 'eyeL', 'eyeR', 'lidL', 'lidR')]].sum(1); hw = sstep(.0, .9, hw)
        d = P - P0; d -= rig_shift(d, P0)  # faces of other builds sit higher or lower: bring them back onto this neck
        P = P0 + d * hw[:, None]; self.P = P
        # re-centre on the skeleton's eyes
        V = rig.warp(P); self.V = V
        A = mh.load('base.pack')[1]; T, U = mh.triangles(A); self.uv = A['uvs'].reshape(-1, 2).astype(float); self.A = A
        k = T.max(1) < 13380; self.T, self.U = T[k], U[k]
        self.hw, self.handw = rig.W[:, [IDX[n] for n in ('head', 'neck', 'jaw', 'lidL', 'lidR', 'eyeL', 'eyeR')]].sum(1), rig.W[:, [i for i, n in enumerate(NAMES) if n[:2] in ('ha', 'ix', 'fg', 'tb')]].sum(1)

    def skin(self):
        V, T, U = self.V, self.T, self.U
        head = ((self.hw[T] > .35) & (V[T][:, :, 1] > 1.44)).all(1); uvc = np.c_[self.uv[U].mean(1)[:, 0], 1 - self.uv[U].mean(1)[:, 1]]; hand = (self.handw[T] > .02).all(1) & (uvc[:, 1] > SRC_HAND[1])
        k = head | hand; T, U = T[k], U[k]
        # drop the stubs behind the eyes
        c = self.uv[U].mean(1); T, U = T[~((c[:, 0] < .16) & (1 - c[:, 1] < .5) & (V[T][:, :, 1].mean(1) > 1.5))], U[~((c[:, 0] < .16) & (1 - c[:, 1] < .5) & (V[T][:, :, 1].mean(1) > 1.5))]
        N = mh.normals(V, T); T2, v, w, uv, vi = split(T, U, self.uv, V, self.rig.W)
        w = w.copy()
        # wrists turn as one with the hand; the sleeve hides the join
        for s in 'LR':
            j = [i for i, n in enumerate(NAMES) if n in ('el' + s, 'sh' + s)]; h = IDX['hand' + s]; m = (w[:, h] + w[:, j].sum(1) > .5) & (v[:, 1] < 1.35)
            w[m, h] += w[m][:, j].sum(1); w[np.ix_(m, j)] = 0
        at, a, b = to_atlas(uv); self.head_mask = a
        return dict(V=v, N=N[vi], T=T2, W=w, UV=at)

    def texture(self, m):
        im = Image.open(mh.DATA + 'textures/skin_%s.jpg' % self.skin_name).convert('RGB')
        atlas = Image.new('RGB', (AW, AH), (72, 22, 20))
        atlas.paste(crop(im, SRC_HEAD).resize((int(DST_HEAD[2] * AW), AH), Image.LANCZOS), (0, 0))
        hd = crop(im, SRC_HAND).transpose(Image.ROTATE_270 if False else Image.TRANSPOSE).transpose(Image.FLIP_TOP_BOTTOM)
        atlas.paste(hd.resize((int((DST_HAND[2] - DST_HAND[0]) * AW), int((DST_HAND[3] - DST_HAND[1]) * AH)), Image.LANCZOS), (int(DST_HAND[0] * AW), 0))
        nk = tuple(int(v * s) for v, s in zip(DST_NECK, (AW, AH, AW, AH)))
        atlas.paste(crop(im, SRC_NECK).resize((nk[2] - nk[0], nk[3] - nk[1]), Image.LANCZOS), nk[:2])
        c = (np.asarray(atlas, np.float32) / 255) ** 2.2
        # per-texel positions, to paint on the face in 3D
        q = m['UV'][m['T']]; k = self.head_mask[m['T']].all(1) & ((q.max(1) - q.min(1)).max(1) < .09)  # (hidden faces inside the head stretch across the sheet)
        I, cov = _raster(m['UV'], m['T'][k], np.c_[m['V'], m['N']]); p = pad(I, cov)
        P, N = p[..., :3], p[..., 3:6]; x, y, z = P[..., 0], P[..., 1], P[..., 2]; ax = np.abs(x); region = np.zeros(cov.shape, bool); region[:, :int(DST_HEAD[2] * AW)] = True; hands = np.zeros(cov.shape, bool); hands[:int(DST_HAND[3] * AH), int(DST_HAND[0] * AW) - 4:] = True
        L = self.landmarks(); lum = c.mean(-1, keepdims=True)
        # the source skins are pale and even: warm them, redden nose, cheeks and ears, darken the sockets
        # weathering: men who live outdoors
        tone = np.array(self.o['tone']); c = c ** 1.12 * tone * np.array([.86, .78, .74])
        f = region * sstep(0, .03, z - L['ear'][2])
        flush = f * (bump(np.hypot((ax - .040) / 1.5, y - (L['nose'][1] + .004)), 0, .020) * .8 + bump(np.hypot(x, y - L['nose'][1]), 0, .016)) + region * bump(np.hypot(y - L['ear'][1], z - L['ear'][2]), 0, .035) * (ax > .062) * .8
        mott = noise(P * 90) * .5 + noise(P * 260) * .5
        c *= 1 + region[..., None] * mott[..., None] * np.array([.10, .13, .13])
        c *= 1 - flush[..., None] * np.array([.02, .24, .26])
        sock = f * bump(np.hypot((ax - L['eye'][0]) * .8, y - L['eye'][1] + .004), 0, .017); c *= 1 - sock[..., None] * np.array([.22, .28, .26])
        hair = self.hair_rgb
        fib = noise(np.stack([x * 700, y * 160, z * 700], -1)) * .5 + .5; pores = noise(P * 1500) * .5 + .5
        # hairline: cropped hair painted on the scalp, under the hair itself or a helmet
        hy = L['brow'][1] + .058 - 3.4 * (ax - .0) ** 2 * (ax > .03) + noise(P * 120) * .004
        side = (z < L['ear'][2] + .020 + noise(P * 150) * .003) & (y > L['ear'][1] - .012 - (z < L['ear'][2] - .012) * .034)
        scalp = np.maximum(sstep(-.004, .006, y - hy), sstep(0, .5, ndimage.gaussian_filter(side.astype(np.float32), 5)) * 1.0) * region * ((ax < .069) | (y > L['ear'][1] + .032) | (z < L['ear'][2] - .018))
        a = scalp * (.72 + .28 * fib); c = c * (1 - a[..., None]) + hair * (.55 + .8 * fib[..., None]) * a[..., None]
        # beard line: jaw, chin and upper lip
        m0 = L['mouth']; jaw = sstep(m0[1] + .020, m0[1] - .004, y + (ax * -.55 + .012) * (ax > .022)) * f * sstep(L['chin'][1] - .045, L['chin'][1] - .015, y)
        lipm = np.exp(-((ax / .030) ** 4)) * sstep(m0[1] + .004, m0[1] + .008, y) * sstep(L['nose'][1] - .009, L['nose'][1] - .014, y) * f
        lips = np.exp(-((ax / .025) ** 4)) * bump(y, m0[1] - .001, .0085) * f
        bl = np.clip(np.maximum(jaw, lipm) - lips * 1.3, 0, 1)
        sb = self.o['stubble']; a = np.clip(bl * sb * (.55 + .75 * pores), 0, .85) ; c = c * (1 - a[..., None]) + (hair * .6 + .035) * a[..., None]
        if self.o['beard']: a = np.clip(bl * self.o['beard'] * 1.2, 0, .92); c = c * (1 - a[..., None]) + hair * (.5 + .7 * fib[..., None]) * a[..., None]
        c *= 1 + lips[..., None] * np.array([-.10, -.26, -.24])
        if self.o['scar']:
            t = np.clip((y - (L['eye'][1] - .045)) / .085, 0, 1); d = x - (L['eye'][0] + .010 - .016 * t + .002 * noise(P * 200)); s = np.exp(-(d / .0016) ** 2) * bump(t, .5, .42) * f
            c = c * (1 - s[..., None] * .7) + np.array([.52, .27, .23]) * s[..., None] * .7
        # grime in the creases, more on the hands
        c *= 1 - np.clip(noise(P * 26) + .1, 0, 1)[..., None] * .10 * region[..., None]
        if True:
            g = np.asarray(atlas.convert('L'), np.float32) / 255; g = g - ndimage.gaussian_filter(g, 12); 
            c[hands] *= (1 + 2.2 * np.clip(g, -.12, .06))[hands][:, None] * .92
        c = np.where(np.isfinite(c), c, 0).clip(0, 1); self.bl = bl
        # relief: pores, wrinkles from the photo's own shading
        g = (np.asarray(atlas.convert('L'), np.float32) / 255); h = (g - ndimage.gaussian_filter(g, 5)) * 1.6 + (g - ndimage.gaussian_filter(g, 1.5)) * 1.2 + pores * .035 * region + (scalp * fib) * .10
        hx, hy2 = ndimage.sobel(h, 1) / 8, ndimage.sobel(h, 0) / 8; k = 3.2; n = np.stack([-hx * k, hy2 * k, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
        return c ** (1 / 2.2), n * .5 + .5

    def landmarks(self):
        V = self.V; f = self.hw > .5; F = V[:13380][f[:13380]]
        eye = self.rig.warp(self.P)[mh.load('base.pack')[0]['joints']['eye.L____head']].mean(0)
        mid = F[np.abs(F[:, 0]) < .006]; fr = mid[(mid[:, 2] > .05)]
        nose = fr[fr[:, 2].argmax()]
        uv = 1 - self.uv[:, 1]
        # the lips meet where the mouth's bones start; the ears are the widest points
        mouth = V[mh.load('base.pack')[0]['joints']['oris05____head']].mean(0) * .5 + V[mh.load('base.pack')[0]['joints']['oris01____head']].mean(0) * .5
        low = fr[(fr[:, 1] < mouth[1] - .015) & (fr[:, 1] > mouth[1] - .06)]; chin = low[low[:, 1].argmin()]
        ear = F[F[:, 0].argmax()]
        return dict(eye=eye, nose=nose, mouth=mouth, chin=np.array([0, mouth[1] - .045, 0]), ear=ear, brow=np.array([0, eye[1] + .022, 0]))

    def proxy(self, name, W=None):
        m, A, V, ref, w = mh.fit_proxy(name, self.P); T, U = mh.triangles(A)
        W = np.clip((self.rig.W[ref] * w[..., None]).sum(1), 0, None); W /= W.sum(1, keepdims=True)
        X = self.rig.warp(V, W); N = mh.normals(X, T); T2, v, w2, uv, vi = split(T, U, A['uvs'].reshape(-1, 2), X, W)
        return m, dict(V=v, N=N[vi], T=T2, W=w2, UV=uv)

    def moustache(self, m, grow=.0040, beard=False):
        """A shell of the upper lip (and jaw), standing off the skin."""
        L = self.landmarks(); V, T = m['V'], m['T']; x, y, z = V.T; ax = np.abs(x); m0 = L['mouth']
        lip = (y > m0[1] + .003 - .35 * np.clip(ax - .018, 0, 1)) & (y < L['nose'][1] - .006 + (ax > .012) * -.002) & (ax < .031) & (z > L['nose'][2] - .05)
        k = lip
        if beard: k = lip | ((y < m0[1] + .012 + .7 * np.clip(ax - .025, 0, .05)) & (y > m0[1] - .075) & (z > L['ear'][2] + .022) & (self.rig.p['neck'][1] + .02 < y) & ~((ax < .024) & (np.abs(y - m0[1] + .001) < .009)))
        f = k[T].all(1)
        if not f.any(): return None
        u, inv = np.unique(T[f], return_inverse=True); T2 = inv.reshape(-1, 3)
        from cloth import subdivide
        V2, N2, W2 = V[u], m['N'][u], m['W'][u]
        for _ in range(2): T2, V2, N2, W2 = subdivide(T2, V2, N2, W2)
        n = len(V2); L2 = adjacency(T2, n); e = np.sort(np.r_[T2[:, :2], T2[:, 1:], T2[:, ::2]], 1); q, c = np.unique(e, axis=0, return_counts=True)
        inner = np.ones(n); inner[q[c == 1].ravel()] = 0
        for _ in range(5 if not beard else 9): inner = np.minimum(inner, .25 + .75 * (L2 @ inner)) if False else np.where(inner == 0, 0, .5 * inner + .5 * (L2 @ inner))
        s = noise(np.stack([V2[:, 0] * 520, V2[:, 1] * 60, V2[:, 2] * 260], -1)) * .5 + .5
        drop = np.stack([np.sign(V2[:, 0]) * .25, -np.ones(n) * .55, 0 * V2[:, 0]], 1)
        out = V2 + (N2 + drop * inner[:, None] * .5) * (grow * inner * (.86 + .28 * s) - .0004)[:, None]
        N3 = mh.normals(out, T2)
        return dict(V=out, N=N3, T=T2, W=W2, UV=np.c_[V2[:, 0] * 9, V2[:, 1] * 9], C=self.hair_rgb * (.55 + .9 * s[:, None]))


def _raster(UV, T, attrs):
    """rasterize() for the non-square atlas"""
    s = np.array([AW / AH, 1.0]); I, cov = rasterize(UV * s, T, attrs, AH); return I[:, :AW], cov[:, :AW]
