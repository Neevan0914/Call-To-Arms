"""The game's skeleton (src/chars/humanoid.js) and the fit of the MakeHuman body onto it."""
import numpy as np
import mhdata as mh

SCALE = 0.0985          # decimetres -> metres, for a 1.72 m man
DZ = -0.012
# Same numbers as HIP_Y, THIGH, ... in humanoid.js
HIP_Y, SPINE, CHEST, NECK, HEAD = 0.965, 0.115, 0.22, 0.181, (0.0, 0.14, 0.03)
SH = (0.185, 0.0, 0.0)  # y, z filled in from the body below
THIGH, SHIN, HIP_X = 0.42, 0.415, 0.1

NAMES = ['hips', 'spine', 'chest', 'neck', 'head', 'shL', 'elL', 'handL', 'shR', 'elR', 'handR', 'thL', 'knL', 'ftL', 'thR', 'knR', 'ftR',
         'jaw', 'eyeL', 'eyeR', 'lidL', 'lidR'] + [f + s for s in 'LR' for f in ('ixA', 'ixB', 'ixC', 'fgA', 'fgB', 'fgC', 'tbA', 'tbB')]
IDX = {n: i for i, n in enumerate(NAMES)}


def _bone_map():
    """MakeHuman bone -> [(game bone, share)]"""
    bones = mh.load('base.pack')[0]['bones']
    parent = {b['name']: b['parent'] for b in bones}
    fixed = {'root': 'hips', 'spine05': 'hips', 'spine03': 'spine', 'spine01': 'chest', 'neck01': 'neck', 'neck02': 'neck', 'head': 'head', 'jaw': 'jaw',
             'spine04': [('hips', .5), ('spine', .5)], 'spine02': [('spine', .3), ('chest', .7)], 'neck03': [('neck', .5), ('head', .5)]}
    side = {'pelvis': 'hips', 'breast': 'chest', 'clavicle': 'chest', 'upperarm01': 'sh', 'upperarm02': 'sh', 'lowerarm01': 'el', 'lowerarm02': 'el', 'wrist': 'hand',
            'upperleg01': 'th', 'upperleg02': 'th', 'lowerleg01': 'kn', 'lowerleg02': 'kn', 'foot': 'ft', 'eye': 'eye', 'orbicularis03': 'lid',
            'finger1-1': 'tbA', 'finger1-2': 'tbB', 'finger1-3': 'tbB', 'finger2-1': 'ixA', 'finger2-2': 'ixB', 'finger2-3': 'ixC'}
    for f in '345':
        for k, seg in enumerate('ABC'): side['finger%s-%d' % (f, k + 1)] = 'fg' + seg
    out = {}
    for b in bones:
        n = b['name']; base, _, s = n.partition('.')
        if n in fixed: out[n] = fixed[n] if isinstance(fixed[n], list) else [(fixed[n], 1)]
        elif base == 'shoulder01': out[n] = [('chest', .5), ('sh' + s, .5)]
        elif base in side: g = side[base]; out[n] = [(g if g in IDX else g + s, 1)]
        elif base.startswith('metacarpal'): out[n] = [('hand' + s, 1)]
        elif base.startswith('toe'): out[n] = [('ft' + s, 1)]
        else:  # small face muscles: they follow the jaw or the skull
            p = n
            while p and p not in ('jaw', 'head'): p = parent[p]
            out[n] = [(p or 'head', 1)]
    return [b['name'] for b in bones], out


def body_weights():
    """(vertices, game bones) matrix of skin weights for the whole base mesh, helper geometry included."""
    A = mh.load('base.pack')[1]
    names, table = _bone_map()
    M = np.zeros((len(names), len(NAMES)))
    for i, n in enumerate(names):
        for g, w in table[n]: M[i, IDX[g]] = w
    n = len(A['wOff']) - 1
    W = np.zeros((n, len(names)))
    row = np.repeat(np.arange(n), np.diff(A['wOff'].astype(int)))
    np.add.at(W, (row, A['wBone'].astype(int)), A['wVal'])
    W = W @ M
    # vertices without weights ride on the hips
    W[W.sum(1) == 0, 0] = 1
    return W / W.sum(1, keepdims=True)


def joint(P, name, end='head'):
    return P[mh.load('base.pack')[0]['joints']['%s____%s' % (name, end)].copy()].mean(0)


def rot_between(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), a @ b
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)


class Rig:
    """Bind-pose joint positions of the game skeleton, and the warp taking the body to them."""

    def __init__(self, P):
        self.gy = P[:13380, 1].min()
        Q = self.scale(P); self.Q0 = Q
        J = lambda n, e='head': joint(Q, n, e)
        p = {'hips': (0, HIP_Y, 0), 'spine': (0, HIP_Y + SPINE, 0), 'chest': (0, HIP_Y + SPINE + CHEST, 0)}
        p['neck'] = (0, HIP_Y + SPINE + CHEST + NECK, 0)
        p['head'] = tuple(np.add(p['neck'], HEAD))
        src, dst = {}, {}
        for s, sg in (('L', 1), ('R', -1)):
            a, e, w = J('upperarm01.' + s), J('lowerarm01.' + s), J('wrist.' + s)
            p['sh' + s], p['el' + s], p['hand' + s] = a, e, w
            p['th' + s] = (sg * HIP_X, HIP_Y - .05, 0); p['kn' + s] = (sg * HIP_X, HIP_Y - .05 - THIGH, 0); p['ft' + s] = (sg * HIP_X, HIP_Y - .05 - THIGH - SHIN, 0)
            for f, g in (('ix', '2'), ('fg', '4'), ('tb', '1')):
                for k, seg in enumerate('AB' if f == 'tb' else 'ABC'): p[f + seg + s] = J('finger%s-%d.%s' % (g, k + 1, s))
            p['eye' + s] = p['lid' + s] = J('eye.' + s)
        p['jaw'] = J('jaw')
        self.p = {k: np.array(v, float) for k, v in p.items()}
        self.W = body_weights()
        # legs: stand straight, on the game's hip, knee and ankle joints. hands: in line with the forearm.
        self.M = {n: (np.eye(3), np.zeros(3)) for n in NAMES}
        for s in 'LR':
            for g, a, b, ga, gb in (('th', 'upperleg01', 'lowerleg01', 'th', 'kn'), ('kn', 'lowerleg01', 'foot', 'kn', 'ft')):
                A, B, GA, GB = J(a + '.' + s), J(b + '.' + s), self.p[ga + s], self.p[gb + s]
                R = rot_between(B - A, GB - GA)
                S = np.diag([1, np.linalg.norm(GB - GA) / np.linalg.norm(B - A), 1])
                R = S @ R
                self.M[g + s] = (R, GA - R @ A)
            # feet stay flat, turned out a little
            A = J('foot.' + s); self.M['ft' + s] = (np.eye(3), self.p['ft' + s] - A)
            h, m = self.p['hand' + s], J('finger3-1.' + s)
            R = rot_between(m - h, h - self.p['el' + s])
            half = R
            self.M['hand' + s] = (half, h - half @ h)
            for f in ('ixA', 'ixB', 'ixC', 'fgA', 'fgB', 'fgC', 'tbA', 'tbB'):
                self.M[f + s] = self.M['hand' + s]; self.p[f + s] = half @ self.p[f + s] + self.M['hand' + s][1]

    def scale(self, P):
        return (P - [0, self.gy, 0]) * SCALE + [0, 0, DZ]

    def warp(self, P, W=None):
        """MakeHuman coordinates -> metres in the game's bind pose."""
        Q = self.scale(P); W = self.W if W is None else W
        out = np.zeros_like(Q)
        for n, (R, t) in self.M.items():
            w = W[:, IDX[n]]; k = w > 0
            if k.any(): out[k] += w[k, None] * (Q[k] @ R.T + t)
        return out

    def finger_axis(self, s):
        """Hinge of the four fingers (curling is a positive turn about it)."""
        a = self.p['ixA' + s] - self.p['handL' if s == 'L' else 'handR']
        # across the knuckles
        k = joint(self.Q0, 'finger2-1.' + s) - joint(self.Q0, 'finger5-1.' + s)
        k = self.M['hand' + s][0] @ k
        ax = k / np.linalg.norm(k)
        return ax


def top4(W):
    J = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, J, 1); w[w < 0.01] = 0
    return np.where(w > 0, J, 0), w / w.sum(1, keepdims=True)
