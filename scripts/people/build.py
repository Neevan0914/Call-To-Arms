"""Builds the game's people: public/assets/characters/people_*.glb. See README, "3D assets".

  npm pack ara3d-data@1.4.0      # CC0 MakeHuman data; unpack it anywhere
  python3 scripts/people/build.py <unpacked>/package/assets/ <out dir>
"""
import io, json, os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mhdata as mh
from rig import Rig, NAMES, top4
from cloth import Body, SIZE
from uniform import *
from heads import Head, AW, AH

mh.DATA = os.path.join(sys.argv[1], '')
OUT = sys.argv[2]; ONLY = sys.argv[3].split(',') if len(sys.argv) > 3 else None
BASE = {'macrodetails/universal-male-young-maxmuscle-averageweight': .22, 'macrodetails/caucasian-male-young': 1}


def webp(a, q, size=None, lossless=False):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
    if size: im = im.resize(size if isinstance(size, tuple) else (size, size), Image.LANCZOS)
    f = io.BytesIO(); im.save(f, 'webp', quality=q, method=5); return f.getvalue()


def skinned(m):
    J, W = top4(m['W']); return {**{k: m[k] for k in ('V', 'N', 'UV', 'T', 'C') if k in m}, 'J': J, 'W': W}


def uniform(name, u, trim_tab):
    """One uniform -> one GLB: cloth (tinted in the game), gear, metal, trim."""
    g = mh.GLB(); nm, alb = u.bake()
    # albedo is a multiplier on the faction's cloth colour; stored at half range so it can brighten
    ca = np.repeat((alb[..., None] / 1.6) ** (1 / 2.2), 3, -1)
    cloth = g.material(name='cloth', doubleSided=True, pbrMetallicRoughness=dict(baseColorTexture=dict(index=g.texture(webp(ca, 82, 1024))), metallicFactor=0, roughnessFactor=.92),
                       normalTexture=dict(index=g.texture(webp(nm * .5 + .5, 88))))
    pieces = [{k: x[k] for k in ('V', 'N', 'UV', 'T', 'W')} for x in u.cloth] + [u.hem]
    for t in u.trim_cloth:
        t['UV'] = np.array([.40, .30]) + (t['UV'] - t['UV'].mean(0)) * .12; pieces.append({k: t[k] for k in ('V', 'N', 'UV', 'T', 'W')})
    g.mesh('cloth', skinned(merge(pieces)), cloth)
    g.mesh('gear', skinned(merge(u.gear)), g.material(name='gear', doubleSided=True, pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=.62)))
    g.mesh('metal', skinned(merge(u.metal)), g.material(name='metal', pbrMetallicRoughness=dict(metallicFactor=.8, roughnessFactor=.42)))
    g.mesh('trim', skinned(merge(u.trim)), g.material(name='trim', pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=.9)))
    p = os.path.join(OUT, 'uniform_%s.glb' % name); g.save(p)
    print(name, 'tris', {m['name']: g.acc[m['primitives'][0]['indices']]['count'] // 3 for m in g.meshes}, os.path.getsize(p) // 1024, 'KB', flush=True)


P = mh.morph(BASE); rig = Rig(P); body = Body(rig, P)


def head(name, **o):
    h = Head(rig, BASE, **o); g = mh.GLB(); m = h.skin(); c, n = h.texture(m)
    g.mesh('skin', skinned(m), g.material(name='skin', pbrMetallicRoughness=dict(baseColorTexture=dict(index=g.texture(webp(c, 86))), metallicFactor=0, roughnessFactor=.58), normalTexture=dict(index=g.texture(webp(n, 84, (AW // 2, AH // 2))))))
    from PIL import ImageEnhance
    tex = lambda f, size=None, dull=False: (lambda im: (lambda b: (ImageEnhance.Color(im.convert('RGB')).enhance(.55).point(lambda v: int(v * .74)).save(b, 'webp', quality=88), b.getvalue())[1])(io.BytesIO()) if dull else (lambda b: (im.save(b, 'webp', quality=86), b.getvalue())[1])(io.BytesIO()))(Image.open(mh.DATA + 'textures/' + f).convert('RGBA' if f.endswith('png') else 'RGB').resize((size, size), Image.LANCZOS))
    _, e = h.proxy('eyes_low-poly'); g.mesh('eyes', skinned(e), g.material(name='eyes', pbrMetallicRoughness=dict(baseColorTexture=dict(index=g.texture(tex('eyes_%s.png' % h.eyes, 512, True))), metallicFactor=0, roughnessFactor=.12)))
    cut = lambda nm, f, size, r: g.material(name=nm, doubleSided=True, alphaMode='MASK', alphaCutoff=.42, pbrMetallicRoughness=dict(baseColorTexture=dict(index=g.texture(tex(f, size))), metallicFactor=0, roughnessFactor=r))
    _, b = h.proxy('eyebrows_' + h.brows); g.mesh('brows', skinned(b), cut('brows', 'eyebrows_%s.png' % h.brows, 512, .8))
    _, b = h.proxy('eyelashes_eyelashes01'); g.mesh('lashes', skinned(b), cut('lashes', 'eyelashes_eyelashes01.png', 256, .8))
    if h.hair_name: _, b = h.proxy('hair_' + h.hair_name); g.mesh('hair', skinned(b), cut('hair', 'hair_%s_dye.png' % h.hair_name, 1024, .55), dict(rgb=[float(x) for x in h.hair_rgb]))
    f = [x for x in (h.moustache(m) if o.get('moustache') else None, h.moustache(m, .0062, True) if o.get('beard') else None) if x]
    if f: g.mesh('whiskers', skinned(merge(f)), g.material(name='whiskers', pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=.75)))
    p = os.path.join(OUT, 'head_%s.glb' % name); g.save(p); print(name, {m['name']: g.acc[m['primitives'][0]['indices']]['count'] // 3 for m in g.meshes}, os.path.getsize(p) // 1024, 'KB', {k: v.round(3).tolist() for k, v in h.landmarks().items()}, flush=True)


F = lambda **k: {x.replace('__', '/').replace('_', '-'): v for x, v in k.items()}
BROWN, DARK, BLACKH, SANDY, GREY, WHITE, RED = (.050, .028, .015), (.026, .016, .010), (.012, .010, .009), (.16, .095, .045), (.13, .125, .12), (.36, .35, .34), (.12, .042, .016)
HEADS = dict(
    # people with names
    player=dict(shape=F(head__head_oval=.4, chin__chin_width_incr=.35, nose__nose_scale_vert_decr=.2), skin='young_caucasian_male', hair='culturalibre_hair_02', brows='eyebrow001', eyes='brown', hair_rgb=BROWN, stubble=.5),
    morrow=dict(shape=F(macrodetails__caucasian_male_old=.55, head__head_square=.5, chin__chin_prominent_incr=.4, nose__nose_hump_incr=.5, cheek__l_cheek_bones_incr=.6, cheek__r_cheek_bones_incr=.6, forehead__forehead_scale_vert_incr=.3), skin='old_caucasian_male', hair='short04', brows='eyebrow008', eyes='grey', hair_rgb=GREY, stubble=.25, moustache=1),
    ashby=dict(shape=F(macrodetails__caucasian_male_old=.35, head__head_rectangular=.7, nose__nose_scale_vert_incr=.4, nose__nose_width2_decr=.4, mouth__mouth_scale_horiz_incr=.2, head__head_fat_decr=.5), skin='middleage_caucasian_male', hair='short04', brows='eyebrow004', eyes='blue', hair_rgb=(.09, .075, .06), stubble=.2, moustache=1),
    halvek=dict(shape=F(head__head_square=.6, chin__chin_cleft_incr=.7, chin__chin_width_incr=.4, nose__nose_curve_convex=.4, eyes__l_eye_height2_decr=.5, eyes__r_eye_height2_decr=.5), skin='middleage_caucasian_male', hair='short01', brows='eyebrow002', eyes='bluegreen', hair_rgb=DARK, stubble=.45),
    dravek=dict(shape=F(macrodetails__caucasian_male_old=.3, head__head_fat_decr=1, cheek__l_cheek_bones_incr=1, cheek__r_cheek_bones_incr=1, cheek__l_cheek_volume_decr=.7, cheek__r_cheek_volume_decr=.7, nose__nose_hump_incr=.6, nose__nose_width1_decr=.5, chin__chin_prominent_incr=.5, mouth__mouth_angles_down=.5), skin='middleage_caucasian_male', hair='short04', brows='eyebrow004', eyes='ice', hair_rgb=BLACKH, stubble=.15, tone=(.95, .96, .97)),
    varek=dict(shape=F(head__head_square=1, head__head_scale_horiz_incr=.3, chin__chin_width_incr=.8, nose__nose_compression_compress=.4, nose__nose_width2_incr=.6, forehead__forehead_nubian_incr=.5, eyebrows__eyebrows_trans_down=.5), skin='middleage_caucasian_male', hair='short01', brows='eyebrow008', eyes='lightblue', hair_rgb=DARK, stubble=.8, beard=1, scar=True),
    dell=dict(shape=F(head__head_round=.8, head__head_fat_incr=.6, nose__nose_scale_horiz_incr=.4, nose__nose_volume_incr=.5, cheek__l_cheek_volume_incr=.6, cheek__r_cheek_volume_incr=.6), skin='middleage_caucasian_male', hair='short01', brows='eyebrow002', eyes='brownlight', hair_rgb=RED, stubble=.45, moustache=1, tone=(.88, .80, .76)),
    hale=dict(shape=F(macrodetails__african_male_young=.8, macrodetails__caucasian_male_young=-.8, head__head_oval=.4), skin='young_african_male', hair='short01', brows='eyebrow001', eyes='darkbrown', hair_rgb=BLACKH, stubble=.3),
    # soldiers
    a=dict(shape=F(head__head_round=.5, nose__nose_point_up=.5, nose__nose_scale_vert_decr=.4, mouth__mouth_scale_horiz_incr=.4), skin='young_caucasian_male2', hair='short01', brows='eyebrow001', eyes='blue', hair_rgb=SANDY, stubble=.2),
    b=dict(shape=F(head__head_rectangular=.6, nose__nose_hump_incr=.7, nose__nose_scale_depth_incr=.4, chin__chin_height_incr=.4, ears__l_ear_wing_incr=.7, ears__r_ear_wing_incr=.7), skin='young_caucasian_male', hair='culturalibre_hair_02', brows='eyebrow002', eyes='bluegreen', hair_rgb=DARK, stubble=.7),
    c=dict(shape=F(head__head_square=.7, nose__nose_width2_incr=.5, mouth__mouth_lowerlip_volume_decr=.4, cheek__l_cheek_volume_decr=.5, cheek__r_cheek_volume_decr=.5), skin='middleage_caucasian_male', hair='short01', brows='eyebrow008', eyes='brown', hair_rgb=BROWN, stubble=.8, moustache=1),
    d=dict(shape=F(macrodetails__asian_male_young=.75, macrodetails__caucasian_male_young=-.75, head__head_oval=.3), skin='young_asian_male', hair='short04', brows='eyebrow004', eyes='darkbrown', hair_rgb=BLACKH, stubble=.25),
    e=dict(shape=F(head__head_invertedtriangular=.6, chin__chin_width_decr=.4, eyes__l_eye_corner2_down=.5, eyes__r_eye_corner2_down=.5, nose__nose_curve_concave=.5, head__head_age_decr=.3), skin='young_caucasian_male', hair='short02', brows='eyebrow001', eyes='green', hair_rgb=RED, stubble=.1, tone=(1.04, .98, .95)),
    f=dict(shape=F(macrodetails__caucasian_male_old=.3, head__head_diamond=.5, nose__nose_scale_vert_incr=.4, nose__nose_flaring_incr=.5, forehead__forehead_temple_decr=.4), skin='old_caucasian_male', hair='short04', brows='eyebrow008', eyes='grey', hair_rgb=(.085, .075, .065), stubble=.7, beard=1),
)


def velmora():
    u = Uniform(body); u.puttees(); u.shoes(P, LEATHER); u.belt()
    for d in (24, 47, 70, -24, -47, -70): u.pouch(d)
    u.strap(.062, .05); u.strap(-.062, -.05)
    u.pack(CANVAS, KHAKI); u.bottle(-118, KHAKI); u.bag(118, (.20, .20, .07), CANVAS, -.13, straps=2)
    return u


def kharzan():
    u = Uniform(body, style='kharzan'); u.tall_boots(); u.shoes(P, BLACK); u.belt(BLACK, STEEL, plate=True)
    for d in (22, 40, 58, -22, -40, -58): u.pouch(d, (.050, .072, .034), BLACK, STEEL)
    u.strap(.058, .045, BLACK, .026, buckle=STEEL); u.strap(-.058, -.045, BLACK, .026, buckle=STEEL)
    u.canister(160, (.050, .058, .052)); u.bag(-125, (.21, .20, .065), (.115, .12, .10), -.13, straps=2); u.bottle(-98, (.05, .055, .05), -.10)
    return u


def coat():
    u = Uniform(body, coat=True, style='kharzan'); u.tall_boots(); u.shoes(P, BLACK); u.belt(BLACK, STEEL, plate=True)
    for d in (24, 43, -24, -43): u.pouch(d, (.056, .072, .034), BLACK, STEEL)
    u.sling(1, BLACK, .024); u.canister(150, (.050, .058, .052))
    return u


def officer():
    u = Uniform(body, style='officer'); brown = (.10, .042, .016); u.tall_boots(brown); u.shoes(P, brown); u.belt(brown, width=.054)
    u.sling(-1, brown, .026); u.holster(-75, brown); u.bag(112, (.17, .20, .035), brown, -.13, puff=.004)
    return u


def plain():
    """the player, bandits, the quartermaster"""
    u = Uniform(body); u.puttees(); u.shoes(P, LEATHER); u.belt(); u.pouch(40); u.pouch(-40); u.sling(-1, CANVAS); u.bag(-105, (.22, .21, .07), CANVAS, -.13, straps=2)
    return u


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for f in (velmora, kharzan, coat, officer, plain):
        if not ONLY or f.__name__ in ONLY: uniform(f.__name__, f(), None)
    if not ONLY or 'hats' in ONLY:
        from hats import Hats
        for k, (parts, W) in Hats(rig, body).all().items():
            g = mh.GLB()
            for nm, m in parts.items():
                m['V'] = m['V'] - rig.p['head']  # hats hang on the head bone
                g.mesh(nm, {q: m[q] for q in ('V', 'N', 'UV', 'T', 'C')}, g.material(name=nm, doubleSided=True, pbrMetallicRoughness=dict(metallicFactor=.8 if nm == 'metal' else 0, roughnessFactor={'cloth': .92, 'gear': .4, 'metal': .42, 'trim': .9}[nm])))
            g.save(os.path.join(OUT, 'hat_%s.glb' % k)); print('hat', k, flush=True)
    if not ONLY or 'skeleton' in ONLY:
        f = lambda v: '[' + ', '.join('%.4f' % x for x in v) + ']'
        js = ['// Written by scripts/people/build.py: do not edit. Joint positions (metres) of the people models in their bind pose.', 'export const BIND = {'] + ['  %s: %s,' % (n, f(rig.p[n])) for n in NAMES] + ['};',
              '// The hinge the fingers curl about, across the knuckles from the little finger to the first.', 'export const KNUCKLES = { L: %s, R: %s };' % (f(rig.finger_axis('L')), f(rig.finger_axis('R'))), '']
        open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../src/chars/skeleton.js'), 'w').write('\n'.join(js))
    for k, o in HEADS.items():
        if not ONLY or k in ONLY: head(k, **o)
