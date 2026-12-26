"""Reads the CC0 MakeHuman data in the npm package `ara3d-data` (base mesh, targets, proxies, skins)
and writes glTF. Nothing here knows about the game."""
import gzip, json, struct
import numpy as np

DATA = None  # set by build.py: .../ara3d-data/assets/
DTYPES = {'Uint32Array': '<u4', 'Float32Array': '<f4', 'Uint8Array': 'u1', 'Uint16Array': '<u2', 'Int16Array': '<i2'}
_cache = {}


def load(name):
    if name not in _cache:
        b = gzip.open(DATA + name, 'rb').read()
        n = struct.unpack('<I', b[4:8])[0]
        head = json.loads(b[8:8 + n])
        _cache[name] = head['meta'], {a['name']: np.frombuffer(b, DTYPES[a['type']], a['length'], 8 + n + a['offset']) for a in head['arrays']}
    return _cache[name]


def target(name):
    """(vertex indices, offsets) of one morph target; indices and values are stored as deltas."""
    meta, A = load('targets.pack')
    s, n, scale = meta['targets'][name]
    sl = slice(s, s + n)
    axis = lambda c: (A[c + 'lo'][sl].astype(np.int32) | (A[c + 'hi'][sl].astype(np.int32) << 8)).astype(np.uint16).view(np.int16).cumsum().astype(np.int16) * scale
    return np.cumsum(A['idx'][sl].astype(int)), np.stack([axis('x'), axis('y'), axis('z')], 1)


def morph(weights):
    P = load('base.pack')[1]['positions'].reshape(-1, 3).astype(float).copy()
    for k, w in weights.items():
        i, v = target(k)
        P[i] += v * w
    return P


def triangles(A):
    """Quads/polygons -> triangles, as vertex and uv indices."""
    fv, fu = A['faceVerts'].astype(int), A['faceUVs'].astype(int)
    sizes = A['faceSizes'].astype(int) if 'faceSizes' in A else np.full(len(fv) // 4, 4)
    T, U, o = [], [], 0
    for s in sizes:
        for k in range(1, s - 1):
            T.append((fv[o], fv[o + k], fv[o + k + 1])); U.append((fu[o], fu[o + k], fu[o + k + 1]))
        o += s
    return np.array(T), np.array(U)


def fit_proxy(name, P):
    """A clothing/hair/eye mesh fitted to the body P. Also returns its reference vertices and weights."""
    m, A = load('proxies/%s.pack' % name)
    ref, w, off = A['refs'].reshape(-1, 3).astype(int), A['weights'].reshape(-1, 3), A['offsets'].reshape(-1, 3)
    scale = np.array([abs(P[s[0]][k] - P[s[1]][k]) / s[2] for k, s in enumerate(m['scale'])])
    return m, A, (P[ref] * w[..., None]).sum(1) + off * scale, ref, w


def normals(V, T, weld=None):
    n = np.zeros_like(V)
    f = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    for k in range(3):
        np.add.at(n, T[:, k], f)
    if weld is not None:  # vertices split only by uv share one normal
        s = np.zeros((weld.max() + 1, 3)); np.add.at(s, weld, n); n = s[weld]
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


class GLB:
    def __init__(self):
        self.buf = bytearray(); self.views = []; self.acc = []; self.meshes = []; self.nodes = []; self.mats = []; self.images = []; self.textures = []

    def _view(self, data):
        while len(self.buf) % 4: self.buf += b'\0'
        self.views.append(dict(buffer=0, byteOffset=len(self.buf), byteLength=len(data))); self.buf += data
        return len(self.views) - 1

    def _acc(self, a, kind, norm=False):
        a = np.ascontiguousarray(a)
        d = dict(bufferView=self._view(a.tobytes()), componentType={'float32': 5126, 'uint32': 5125, 'uint16': 5123, 'uint8': 5121}[str(a.dtype)], count=len(a), type=kind)
        if norm: d['normalized'] = True
        if kind == 'VEC3' and a.dtype == np.float32: d['min'] = a.min(0).tolist(); d['max'] = a.max(0).tolist()
        self.acc.append(d); return len(self.acc) - 1

    def texture(self, data, mime='image/webp'):
        self.images.append(dict(bufferView=self._view(data), mimeType=mime))
        s = len(self.images) - 1
        self.textures.append(dict(extensions={'EXT_texture_webp': dict(source=s)}) if mime == 'image/webp' else dict(source=s))
        return len(self.textures) - 1

    def material(self, **k):
        self.mats.append(k); return len(self.mats) - 1

    def mesh(self, name, m, mat, extras=None):
        """m: dict with V, N, UV, T, J, W and optionally C (linear vertex colour)."""
        at = dict(POSITION=self._acc(m['V'].astype('f4'), 'VEC3'), NORMAL=self._acc(m['N'].astype('f4'), 'VEC3'), TEXCOORD_0=self._acc(m['UV'].astype('f4'), 'VEC2'))
        if 'J' in m:
            at['JOINTS_0'] = self._acc(m['J'].astype('u1'), 'VEC4')
            at['WEIGHTS_0'] = self._acc(m['W'].astype('f4'), 'VEC4')
        if 'C' in m: at['COLOR_0'] = self._acc(m['C'].astype('f4'), 'VEC3')
        self.meshes.append(dict(name=name, primitives=[dict(attributes=at, indices=self._acc(m['T'].reshape(-1).astype('u4'), 'SCALAR'), material=mat)]))
        self.nodes.append(dict(name=name, mesh=len(self.meshes) - 1, **({'extras': extras} if extras else {})))

    def save(self, path):
        j = dict(asset=dict(version='2.0', generator='Call To Arms scripts/people'), scene=0, scenes=[dict(nodes=list(range(len(self.nodes))))], nodes=self.nodes, meshes=self.meshes,
                 materials=self.mats, accessors=self.acc, bufferViews=self.views, buffers=[dict(byteLength=len(self.buf))])
        if self.images: j.update(images=self.images, textures=self.textures, extensionsUsed=['EXT_texture_webp'])
        J = json.dumps(j, separators=(',', ':')).encode(); J += b' ' * (-len(J) % 4)
        B = bytes(self.buf) + b'\0' * (-len(self.buf) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(J) + len(B)) + struct.pack('<I4s', len(J), b'JSON') + J + struct.pack('<I4s', len(B), b'BIN\0') + B)
