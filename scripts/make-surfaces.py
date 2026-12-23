#!/usr/bin/env python3
"""Generate the building surfaces (planks, log walls, masonry, shingles, sacking, bark):
tileable 1024 px sets in the same packing as the ground sets (pack-ground.py):

    <set>_ca.webp   RGB = albedo (sRGB),        A = ambient occlusion
    <set>_nrh.webp  RG  = normal XY (OpenGL),   B = roughness,  A = height

Everything is made here from noise, so there is no third-party source to credit.
    python3 scripts/make-surfaces.py public/assets/textures [set ...]   (needs numpy, Pillow)
"""
import sys, os
import numpy as np
from PIL import Image

OUT = sys.argv[1] if len(sys.argv) > 1 else 'public/assets/textures'
S = 1024
V, U = np.meshgrid((np.arange(S) + .5) / S, (np.arange(S) + .5) / S, indexing='ij')  # v runs down the image
FX = np.fft.fftfreq(S) * S
FXX, FYY = np.meshgrid(FX, FX)
lerp = lambda a, b, t: a + (b - a) * t
def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)

def noise(seed, fx, fy=None, beta=1.0):
    """tileable fractal noise, 0..1: features about 1/fx wide and 1/fy tall, 1/f^beta detail below that"""
    fy = fy or fx
    w = np.random.default_rng(seed).standard_normal((S, S))
    r = np.sqrt((FXX / fx) ** 2 + (FYY / fy) ** 2)
    f = np.where(r < 1, r ** 2, np.maximum(r, 1e-6) ** -(beta + 1))
    f[0, 0] = 0
    n = np.fft.ifft2(np.fft.fft2(w) * f).real
    return np.clip(.5 + n / (n.std() * 5), 0, 1)

def blur(a, r):
    g = np.exp(-2 * (np.pi * r / S) ** 2 * (FXX ** 2 + FYY ** 2))
    return np.fft.ifft2(np.fft.fft2(a) * g).real

def save(name, col, h, rough, depth, ao_k=1.6):
    """h: height 0..1, depth: relief in pixels"""
    H = h * depth
    dx = (np.roll(H, 1, 1) - np.roll(H, -1, 1)) / 2
    dy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / 2  # image rows run down, OpenGL Y runs up
    l = np.sqrt(dx * dx + dy * dy + 1)
    ao = np.clip(1 - np.maximum(blur(h, 5) - h, 0) * ao_k * 1.6 - np.maximum(blur(h, 18) - h, 0) * ao_k, .15, 1)
    b = lambda a: (np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)
    # keep alpha off zero: some encoders drop the colour of fully clear pixels
    ca = np.dstack([b(col[..., 0]), b(col[..., 1]), b(col[..., 2]), b(ao)])
    nrh = np.dstack([b(dx / l * .5 + .5), b(dy / l * .5 + .5), b(rough), np.maximum(b(h), 4)])
    Image.fromarray(ca, 'RGBA').save(f'{OUT}/{name}_ca.webp', quality=86, method=4, exact=True)
    Image.fromarray(nrh, 'RGBA').save(f'{OUT}/{name}_nrh.webp', quality=90, method=4, exact=True)
    print(name, *(os.path.getsize(f'{OUT}/{name}_{k}.webp') // 1024 for k in ('ca', 'nrh')), 'KB')

rgb = lambda *c: np.array(c, float)[None, None] / 255
tint = lambda stops, t: np.dstack([np.interp(t, np.linspace(0, 1, len(stops)), [s[k] / 255 for s in stops]) for k in range(3)])

def wood_grain(seed, rows, row, knots=2):
    """grain running along u; every board gets its own piece of tree"""
    rng = np.random.default_rng(seed)
    long1, fine = noise(seed, 2, 26, .7), noise(seed + 1, 5, 150, .3)
    shift = rng.integers(0, S, rows)
    ix = (np.arange(S)[None, :] + shift[row]) % S
    iy = np.arange(S)[:, None] * np.ones((1, S), int)
    long1, fine = long1[iy, ix], fine[iy, ix]
    warp = np.zeros((S, S)); knot = np.zeros((S, S))
    for r in range(rows):
        for _ in range(knots):
            if rng.random() < .35: continue
            cu, cv = rng.random(), (r + .25 + rng.random() * .5) / rows
            du = (U - cu + .5) % 1 - .5
            dv = V - cv
            inside = row == r
            d = np.sqrt((du * 1.0) ** 2 + (dv * 1.7) ** 2) / .017
            knot += inside * np.exp(-d ** 2)
            warp += inside * np.exp(-(du / .07) ** 2) * np.sign(dv) * np.exp(-np.abs(dv) / .03) * .35
    rings = .5 + .5 * np.sin((long1 * 9 + warp * 3 + V * rows * 5) * 2 * np.pi)
    return long1, fine, rings, np.clip(knot, 0, 1)

def planks():
    n = 5
    row = np.minimum((V * n).astype(int), n - 1); pv = V * n - row
    rng = np.random.default_rng(8)
    lo, fine, rings, knot = wood_grain(100, n, row)
    edge = np.minimum(pv, 1 - pv) + (noise(5, 14, 6) - .5) * .02
    joint = rng.random(n)[row]; dj = np.abs((U - joint + .5) % 1 - .5)
    gap = ss(.012, .035, edge) * ss(.0012, .004, dj)
    crack = ss(.80, .9, noise(6, 3, 60, .5)) * (1 - ss(.0, .5, np.abs(fine - .5)))
    nail = np.zeros((S, S))
    for s in (-1, 1):
        for q in (.24, .76):
            nail += np.exp(-((((U - joint - s * .018 + .5) % 1 - .5) / .0042) ** 2 + ((pv - q) / n / .0042) ** 2) ** 2)
    t = np.clip(.42 + (lo - .5) * .8 + (fine - .5) * .75 + (rings - .5) * .16 + (rng.random(n)[row] - .5) * .34, 0, 1)
    col = tint([(66, 48, 33), (112, 85, 59), (150, 122, 90), (180, 156, 124)], t)
    grey = (.25 + .5 * noise(9, 3, 5) + (rng.random(n)[row] - .5) * .35)[..., None]
    lum = col.mean(2, keepdims=True)
    col = lerp(col, lum * rgb(250, 246, 236) * 1.05, np.clip(grey, 0, .75))      # weathering silvers the wood
    col = lerp(col, rgb(48, 30, 18), knot[..., None] * .8)
    col *= (1 - .55 * crack)[..., None] * lerp(.16, 1, gap)[..., None]
    stain = np.exp(-(((U - joint + .5) % 1 - .5) / .02) ** 2) * noise(12, 8, 30)
    col = lerp(col, rgb(52, 34, 24), (stain * .35)[..., None]); col = lerp(col, rgb(40, 34, 32), np.clip(nail, 0, 1)[..., None])
    h = gap * (.62 + (fine - .5) * .30 + (rings - .5) * .07 + (rng.random(n)[row] - .5) * .1) - crack * .25 + nail * .06
    save('planks', col, np.clip(h, 0, 1), .78 + (fine - .5) * .3 + (1 - gap) * .2 - nail * .3, 7)

def logwall():
    n = 5
    row = np.minimum((V * n).astype(int), n - 1); pv = V * n - row
    lo, fine, rings, knot = wood_grain(200, n, row, 3)
    y = pv * 2 - 1 + (noise(21, 3, 3) - .5) * .14
    rnd = np.sqrt(np.clip(1 - y ** 2, 0, 1))
    chink = 1 - ss(.30, .46, rnd)
    crack = ss(.76, .88, noise(23, 2, 34, .6)) * ss(.6, .9, rnd)
    rng = np.random.default_rng(3)
    t = np.clip(.42 + (lo - .5) * .8 + (fine - .5) * .8 + (rng.random(n)[row] - .5) * .3, 0, 1)
    col = tint([(58, 41, 28), (98, 73, 50), (134, 106, 76), (164, 138, 106)], t)
    col = lerp(col, col.mean(2, keepdims=True) * rgb(248, 244, 236), (.2 + .45 * noise(24, 3, 4))[..., None])
    col = lerp(col, rgb(44, 28, 18), knot[..., None] * .8) * (1 - .65 * crack)[..., None]
    col *= lerp(.5, 1.05, ss(.25, .95, rnd))[..., None]
    moss = noise(27, 12)
    col = lerp(col, tint([(84, 76, 62), (128, 118, 98)], moss), chink[..., None] * .9)   # clay chinking
    h = lerp(rnd * .9 + (fine - .5) * .09 - crack * .16, .25 + (moss - .5) * .12, chink)
    save('logwall', col, np.clip(h, 0, 1), .84 + (fine - .5) * .2 + chink * .12, 34, 1.0)

def cells(rows, seed, jit, wmin, wmax, off=None):
    """courses of blocks: returns block id, distance to the joint (in v units), and per-block random"""
    rng = np.random.default_rng(seed)
    ys = np.linspace(0, 1, rows + 1); ys[1:-1] += (rng.random(rows - 1) - .5) * jit / rows
    wu = (noise(seed + 50, 7) - .5) * .02; wv = (noise(seed + 51, 7) - .5) * .02
    uu, vv = (U + wu) % 1, np.clip(V + wv * np.sin(np.pi * V), 0, .99999)
    row = np.clip(np.searchsorted(ys, vv, 'right') - 1, 0, rows - 1)
    dist = np.zeros((S, S)); ident = np.zeros((S, S), int); nid = 0
    for r in range(rows):
        w = []
        while sum(w) < 1: w.append(rng.uniform(wmin, wmax))
        w = np.array(w) / sum(w); e = np.concatenate([[0], np.cumsum(w)]); o = rng.random()
        m = row == r; x = (uu[m] + o) % 1
        k = np.clip(np.searchsorted(e, x, 'right') - 1, 0, len(w) - 1)
        dx = np.minimum(x - e[k], e[k + 1] - x); dy = np.minimum(vv[m] - ys[r], ys[r + 1] - vv[m])
        q = .022                                                                # rounded corners
        ax, ay = np.maximum(q - dx, 0), np.maximum(q - dy, 0)
        dist[m] = np.where((ax > 0) & (ay > 0), q - np.sqrt(ax ** 2 + ay ** 2), np.minimum(dx, dy))
        ident[m] = nid + k; nid += len(w)
    return ident, dist, rng.random((nid, 4))

def masonry():
    idn, d, R = cells(6, 31, .35, .13, .30)
    n1, n2, grit = noise(32, 5), noise(33, 22), noise(34, 150, None, .2)
    e = d + (n2 - .5) * .010
    stone = ss(.0045, .0115, e)
    dome = ss(.0, .035, e)
    slope = (R[idn, 1] - .5) * (U * 6 % 1 - .5) * .2
    t = np.clip(.45 + (R[idn, 0] - .5) * .55 + (n1 - .5) * .7 + (n2 - .5) * .5 + (grit - .5) * .5, 0, 1)
    col = tint([(74, 71, 67), (112, 108, 101), (146, 140, 130), (178, 171, 158)], t)
    warm = R[idn, 2][..., None]
    col *= lerp(rgb(255, 238, 214), rgb(236, 244, 255), warm)
    lichen = ss(.63, .74, noise(36, 16)) * stone
    col = lerp(col, tint([(120, 124, 88), (168, 168, 140)], grit), lichen[..., None] * .45)
    mortar = tint([(78, 72, 62), (124, 115, 100)], noise(35, 40))
    col = lerp(mortar * .8, col, stone[..., None])
    streak = ss(.55, .8, noise(38, 14, 2)) ; col *= (1 - .22 * streak)[..., None]
    h = lerp(.18 + (grit - .5) * .16, .55 + dome * .28 + (n2 - .5) * .30 + (grit - .5) * .10 + (R[idn, 3] - .5) * .16 + slope, stone)
    save('masonry', col, np.clip(h, 0, 1), .86 + (grit - .5) * .2, 15)

def shingles():
    rows, cols = 9, 11
    rng = np.random.default_rng(41); R = rng.random((rows, cols, 4))
    # v up the roof: every course overlaps the one below it
    p = (1 - V) * rows; r = np.minimum(p.astype(int), rows - 1)
    e = np.zeros((rows, cols + 1)); e[:, :-1] = (np.arange(cols) + (rng.random((rows, cols)) - .5) * .45) / cols; e[:, -1] = e[:, 0] + 1
    x = U + (r % 2) * .5 / cols; k = np.zeros((S, S), int); dx = np.zeros((S, S))
    for q in range(rows):
        m = r == q; xx = (x[m] - e[q, 0]) % 1 + e[q, 0]
        kk = np.clip(np.searchsorted(e[q], xx, 'right') - 1, 0, cols - 1); k[m] = kk
        dx[m] = np.minimum(xx - e[q, kk], e[q, kk + 1] - xx)
    fr = p - r - R[r, k, 1] * .16 - (noise(45, 40, 8) - .5) * .05   # ragged butts
    under = fr < 0
    fr = np.where(under, 1 + fr, fr)
    side = ss(.0015, .005, dx)
    g, fine = noise(42, 40, 4, .6), noise(43, 160, 7, .3)
    t = np.clip(.4 + (R[r, k, 0] - .5) * .6 + (g - .5) * .7 + (fine - .5) * .6, 0, 1)
    col = tint([(52, 47, 43), (88, 80, 73), (122, 113, 103), (150, 142, 131)], t)
    col = lerp(col, rgb(82, 92, 52), (ss(.6, .75, noise(44, 9)) * .4)[..., None])
    shade = lerp(.42, 1, ss(.0, .16, 1 - fr)) * lerp(.35, 1, side)       # shadow under the course above
    col *= shade[..., None]
    h = (1 - fr) * .62 + .2 + (fine - .5) * .13 + (R[r, k, 2] - .5) * .12
    h = np.where(under, h - .15, h) * lerp(.4, 1, side)
    save('shingles', col, np.clip(h, 0, 1), .86 + (fine - .5) * .2, 17)

def sacking():
    n = 88
    wob = (noise(51, 6) - .5) * .010
    a, b = (U + wob) * n, (V + wob.T) * n
    warp, weft = np.abs(np.sin(np.pi * a)), np.abs(np.sin(np.pi * b))
    over = ((a.astype(int) + b.astype(int)) % 2) == 0
    th = np.where(over, warp ** .6 * (.6 + .4 * weft), weft ** .6 * (.6 + .4 * warp))
    slub = noise(52, 4, 90, .4) * over + noise(53, 90, 4, .4) * ~over
    big = noise(54, 4)
    t = np.clip(.45 + (slub - .5) * .9 + (big - .5) * .35, 0, 1)
    col = tint([(118, 102, 74), (156, 137, 103), (188, 169, 132)], t) * lerp(.5, 1.05, th)[..., None]
    col = lerp(col, rgb(82, 66, 46), (ss(.5, .8, noise(55, 3)) * .22)[..., None])
    save('sacking', col, np.clip(th * .6 + (slub - .5) * .3 + (big - .5) * .5 + .15, 0, 1), np.full((S, S), .95), 6)

def bark():
    wob = noise(61, 6, 3)
    plates = noise(62, 16, 3, .8) + (wob - .5) * .5
    fur = np.abs(plates - .5) * 2
    ridge = ss(.03, .34, fur)
    flake, grit = noise(63, 40, 14, .6), noise(64, 120, 40, .3)
    t = np.clip(ridge * .55 + (flake - .5) * .8 + (grit - .5) * .5 + .12, 0, 1)
    col = tint([(34, 25, 19), (78, 61, 47), (116, 97, 78), (150, 134, 114)], t)
    col = lerp(col, rgb(104, 114, 78), (ss(.6, .74, noise(65, 7)) * ridge * .4)[..., None])
    save('bark', col, np.clip(ridge * .62 + (flake - .5) * .45 + (grit - .5) * .16 + .15, 0, 1), .9 + (grit - .5) * .15, 20)

os.makedirs(OUT, exist_ok=True)
if __name__ == '__main__':
    only = sys.argv[2:]
    for f in (planks, logwall, masonry, shingles, sacking, bark):
        if not only or f.__name__ in only: f()
