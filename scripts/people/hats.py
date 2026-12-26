"""Caps, shaped to the skull: an officer's peaked cap, a side cap and a flat cap."""
import numpy as np
from scipy import ndimage
import mhdata as mh
from cloth import grid, merge, raycast, fill_ring, noise, bump, sstep
from uniform import piece, place, rbox, dome, ribbon, BRASS, BLACK, LEATHER


class Hats:
    def __init__(self, rig, body):
        self.V, k = body.V, (body.headw[body.T] > .5).all(1); self.T = body.T[k]; self.c = np.array([0, 0, .040])
        self.n = 49; self.th = np.linspace(0, 2 * np.pi, self.n)

    def ring(self, y, tilt=0.0):
        """skull radius at height y, the plane lifted by `tilt` towards the front"""
        t = self.th[:-1]; D = np.stack([np.sin(t), tilt * np.cos(t), np.cos(t)], 1); O = np.repeat([self.c + [0, y, 0]], len(t), 0)
        r = fill_ring(raycast(O, D, self.V, self.T)); r = ndimage.gaussian_filter1d(r, 2.0, mode='wrap')
        return np.r_[r, r[:1]]

    def loft(self, rows, color, tilt=0.0, close=True):
        """rows of (radius, height, dz) about the skull's axis"""
        t = self.th; P = []
        for r, y, dz in rows:
            r = np.broadcast_to(r, t.shape); y = np.broadcast_to(y, t.shape); P.append(np.stack([np.sin(t) * r, y + tilt * r * np.cos(t), np.cos(t) * r + self.c[2] + dz], -1))
        V = np.concatenate(P); T = grid(self.n, len(rows)); w = np.arange(len(V)).reshape(-1, self.n); w[:, -1] = w[:, 0]
        if close: w[-1] = w[-1, 0]
        _, w = np.unique(w.ravel(), return_inverse=True); return piece(V, T, color, N=mh.normals(V, T, w))

    def visor(self, y, r, reach, drop, color, tilt):
        """a stiff peak over the eyes"""
        a = np.linspace(-1.15, 1.15, 25); s = np.linspace(0, 1, 7); A, S = np.meshgrid(a, s)
        rr = np.interp(A % (2 * np.pi), self.th, r); w = np.cos(A / 1.15 * np.pi / 2).clip(0) ** .62
        R = rr - .003 + reach * w * S; Y = y + tilt * R * np.cos(A) - drop * w * S ** 1.25 - .010 * (np.abs(A) / 1.15) ** 2 * S
        top = np.stack([np.sin(A) * R, Y, np.cos(A) * R + self.c[2]], -1); n = mh.normals(top.reshape(-1, 3), grid(25, 7)); n = n if n[:, 1].sum() > 0 else -n
        T = grid(25, 7); T = T if mh.normals(top.reshape(-1, 3), T)[:, 1].sum() > 0 else T[:, ::-1]; v = top.reshape(-1, 3)
        under = v - n * .0024; e = np.r_[v.reshape(7, 25, 3)[-1], under.reshape(7, 25, 3)[-1]]; et = grid(25, 2)
        return merge([piece(v, T, color, N=n), piece(under, T[:, ::-1], np.multiply(color, .5), N=-n), piece(e, et, color)])

    def peaked(self):
        t = self.th; tilt = .10; y = 1.647; r = self.ring(y, tilt) + .0055; f = np.cos(t); W = (1, 1, 1)
        band = self.loft([(r - .003, y, 0), (r, y + .001, 0), (r + .0006, y + .034, 0), (r - .001, y + .036, 0)], W, tilt, False)
        wob = .0022 * noise(np.stack([np.sin(t) * 2, np.cos(t) * 2, 0 * t], -1)); peak = .020 * f.clip(0) ** 2
        crown = self.loft([(r - .001, y + .035, 0), (r + .012, y + .046, 0), (r + .029, y + .060 + peak * .5, 0), (r + .0355 + wob, y + .070 + peak * .85, 0), (r + .033 + wob, y + .0755 + peak, 0), (r + .020, y + .078 + peak * 1.0, 0),
                           (r * .75, y + .077 + peak * .75, 0), (r * .4, y + .074 + peak * .35, 0), (r * .001, y + .073, 0)], W, tilt)
        pipe = self.loft([(r + .0335 + wob, y + .0675 + peak * .82, 0), (r + .0375 + wob, y + .0695 + peak * .85, 0), (r + .0345 + wob, y + .0725 + peak * .9, 0)], W, tilt, False)
        vis = self.visor(y + .002, r, .046, .026, BLACK, tilt)
        a = np.linspace(-1.25, 1.25, 21); rr = np.interp(a % (2 * np.pi), t, r) + .001; C = np.stack([np.sin(a) * rr, y + .010 + tilt * rr * np.cos(a), np.cos(a) * rr + self.c[2]], 1); N = np.stack([np.sin(a), 0 * a, np.cos(a)], 1)
        cord = ribbon(C, N, .009, .0035, (.30, .19, .06), side=(0, 1, 0))
        fz = r[0] + self.c[2]; m = [place(dome(.0135, BRASS, 12, .5), (0, y + .021 + tilt * r[0], fz + .001)), place(rbox((.030, .010, .004), .002, BRASS, 3), (0, y + .030 + tilt * r[0], fz + .001))]
        for s in (1, -1): q = np.interp((s * 1.25) % (2 * np.pi), t, r); m.append(place(dome(.0055, BRASS, 8), (np.sin(s * 1.25) * q, y + .010 + tilt * q * .31, np.cos(1.25) * q + self.c[2]), yaw=s * 1.25))
        return dict(cloth=merge([crown]), trim=merge([band, pipe]), gear=merge([vis, cord]), metal=merge(m))

    def side(self):
        t = self.th; tilt = .10; y = 1.655; r = self.ring(y, tilt) + .005; f = np.cos(t); W = (1, 1, 1)
        x = np.sin(t); z = f; rows = [(r - .003, y, 0), (r + .001, y, 0), (r + .003, y + .040 + .010 * np.abs(f), 0), (r - .001, y + .042 + .010 * np.abs(f), 0)]
        c = self.loft(rows, W, tilt, False); n = self.n; P = []
        for k, h in ((1.0, .036), (.72, .066), (.36, .086), (.10, .095), (.0, .092)):
            P.append(np.stack([x * (r - .002) * k, y + h + .006 * np.abs(f) + tilt * r * f, f * (r - .002) * (1 - .06 * (1 - k)) + self.c[2]], -1))
        V = np.concatenate(P); T = grid(n, 5); top = piece(V, T, W); m = merge([c, top])
        # worn over the right ear
        a = -.16; R = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]]); o = np.array([0, y, 0]); m['V'] = (m['V'] - o) @ R.T + o; m['N'] = m['N'] @ R.T
        b = place(dome(.010, BRASS, 10), (.020, y + .030, r[2] + self.c[2] + .010))
        return dict(cloth=m, metal=b)

    def flat(self):
        t = self.th; tilt = .10; y = 1.650; r = self.ring(y, tilt) + .005; f = np.cos(t); W = (1, 1, 1)
        w = .007 * noise(np.stack([np.sin(t) * 1.7, f * 1.7, 0 * t + 3], -1)); o = .020 + .016 * f.clip(0) + w
        c = self.loft([(r - .003, y - .002, 0), (r, y, 0), (r + o * .6, y + .016, 0), (r + o, y + .034, 0), (r + o * .8, y + .050 + w, 0), (r * .8, y + .061 + w - .006 * f, 0), (r * .4, y + .068 - .003 * f, 0), (r * .001, y + .070, 0)], W, tilt)
        return dict(cloth=merge([c, self.visor(y + .003, r, .036, .015, (.8, .8, .8), tilt), place(dome(.007, W, 8), (0, y + .070, self.c[2]), pitch=0)]))

    def all(self):
        return {k: (getattr(self, k)(), None) for k in ('peaked', 'side', 'flat')}
