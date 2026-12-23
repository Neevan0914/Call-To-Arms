import * as THREE from 'three';
import { POND } from '../world/terrain.js';
import { dressGhost, buildGhostRifle, buildGlint, GHOST_LOOK } from '../chars/ghost.js';
import { GhostPresence } from '../chars/ghostanim.js';
import { restoreLoadout } from './save.js';
import { rand, clamp, easeInOut, damp } from '../core/utils.js';

// ============================================================================
// Chapter V — The Ghost
// Every road leads back to the Seventh's camp at Kharsk Keep: after Hollin Ridge held,
// after it burned with the sealed plans in a drawer, or after the secret was kept.
// The well is choked with ash, so the player is sent to the millpond in the hollow behind
// the keep for water. Across the pond, filling his own canteen, is the Ghost: the Kharzan
// marksman the whole front tells stories about. He fights like no one else: from cover,
// one patient shot at a time, a glint of light the only warning; he moves under smoke and
// you hear his whistle before you see him. Beaten, he isn't killed: he walks into his own
// smoke and leaves a brass casing standing on a stone. He remembers you. He'll be back.
// (Keep every this.say / this.bark on one line: the voice script reads them.)
// ============================================================================

const COL = { you: '#e8d9a8', ally: '#9fc7a8', general: '#d6bf7c', ghost: '#dfe3dc' };
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const GHOST = { max: 1200, rifle: 0.6, melee: 0.75 };
const ghostHp = (stage) => GHOST.max * (4 - stage) / 3; // his health as each stage begins
const MEMORY_KEY = 'cta-ghost';

function ghostMemory() {
  try { return JSON.parse(localStorage.getItem(MEMORY_KEY) || '{}'); } catch (e) { return {}; }
}
function rememberGhost(patch) {
  try { localStorage.setItem(MEMORY_KEY, JSON.stringify({ ...ghostMemory(), ...patch })); } catch (e) { /* private mode */ }
}

// a WW2-style water can (two of them ride on the player's back)
function buildWaterCan() {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0x4d5338, roughness: 0.6, metalness: 0.4 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2b28, roughness: 0.5, metalness: 0.8 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.28, 0.2), paint);
  const ribs = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.02, 0.17), paint); ribs.position.y = 0.04;
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.01, 6, 10, Math.PI), steel);
  handle.position.set(0, 0.14, -0.03); handle.rotation.y = Math.PI / 2;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 8), steel); cap.position.set(0, 0.15, 0.06);
  g.add(body, ribs, handle, cap);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

// the casing he leaves behind, standing on its end
function buildCasing() {
  const g = new THREE.Group();
  const brass = new THREE.MeshStandardMaterial({ color: 0xc7a052, roughness: 0.28, metalness: 1 });
  const c = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.057, 12), brass); c.position.y = 0.0285;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0062, 0.012, 12), brass); neck.position.y = 0.063;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.0068, 0.0068, 0.004, 12), brass); rim.position.y = 0.002;
  g.add(c, neck, rim);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.scale.setScalar(1.6); // a touch larger than life, so you can see it on the stone
  return g;
}

export const ChapterFive = {
  // ---------- dev entry (?skip=ghost[&path=sealed|keep|warn]) and the end-screen "Continue" ----------
  async continueToFive(path) {
    const g = this.g;
    document.getElementById('endScreen').classList.add('hidden');
    g.ended = false;
    g.hud.show(true);
    if (!g.input.locked) g.input.lock();
    await this.chapterFive(path);
  },

  // ---------- setup: the morning after, the Seventh's camp at the keep ----------
  setupCamp5(path) {
    const g = this.g, p = g.player, K = g.kfort, A = g.audio, u = g.post.u, S = K.spots;
    this.clearChapterOne();
    this.checkpoint = null;
    this.respawning = false;
    this.path5 = path;
    g.setMorning();
    g.effects.emitters.length = 0;
    for (const L of [this.campLight, this.cpLamp]) if (L) L.intensity = 0;
    this.campLight = null; this.cpLamp = null;
    K.activate();
    K.ignite(g.effects, 0); // the keep is a burnt shell; a thread of smoke from the embers
    K.glow(false);
    for (const f of K.spots.fires.slice(0, 2)) g.effects.addFire(f.p.clone().setY(f.p.y + 0.3), 0.35);
    A.fireLoop(0);
    g.timeScale = 1;
    u.uBlur.value = 0; u.uDesat.value = 0; u.uRedTint.value = 0; u.uEyelid.value = 0;
    A.muffle = 0;
    // morning mist pools in the hollow behind the keep
    this._fogSave = { base: g.atmo.baseH, d: g.atmo.fogU.heightD.value };
    g.atmo.baseH = g.millpond.waterY - 1.5;
    g.atmo.fogU.heightD.value = 0.0042;
    // the player
    p.revive(this.kp(-1, -50), Math.PI);
    p.h.root.visible = true;
    Object.assign(p.h.a, { sit: 0, bound: 0, slump: 0, kneel: 0, handsUp: 0, offer: 0, getup: -1, dead: false, swordOverride: null, flip: 0, tuck: 0 });
    for (const k of Object.keys(p.weapons)) p.weapons[k].has = false;
    p.weapons.rifle.has = true; p.weapons.rifle.mag = 5; p.weapons.rifle.reserve = 50;
    p.weapons.sword.has = true;
    if (path === 'warn') p.setMelee('axe'); // the axe from Hollin Ridge
    p.equip('rifle', true);
    g.hud.updateWeapon(p);
    // the camp at the gate
    const fire = this.kp(4, -48);
    g.effects.addFire(fire, 0.9);
    this.general = this.spawnAlly(S.general.clone(), { uniform: 'velmoraOfficer', weapon: 'none', name: 'General Morrow', skin: 0xd2a07f });
    this.corporal = this.spawnAlly(this.kp(-3, -46), { name: 'Corporal Hale', helmet: 'brodie', role: 'idle' });
    this.campMen = [this.kp(6.5, -46), this.kp(2, -50.5), this.kp(7, -50), this.kp(-8, -55)].map((pos, i) => {
      const s = this.spawnAlly(pos, { name: 'Velmoran Soldier', helmet: i === 1 ? 'deep' : 'brodie', role: 'idle' });
      s.forceCrouch = i < 3 ? 0.8 : 0; s.lookAt = fire.clone();
      return s;
    });
    for (const s of [this.general, this.corporal, ...this.campMen]) { s.holdFire = true; s.invulnerable = true; }
    // the water cans, on the player's back
    if (!this.cans) {
      this.cans = new THREE.Group();
      // one on each hip, hung from the belt
      for (const sx of [-0.215, 0.215]) { const c = buildWaterCan(); c.position.set(sx, -0.1, -0.04); c.rotation.set(0.12, 0, sx * 0.25); this.cans.add(c); }
    }
    p.h.hips.add(this.cans);
    this.cans.visible = false;
    this.casingTaken = false;
  },

  // ===== Chapter V =====
  // `from`: a beat to resume at (see save.js); `saved`: the save it came from
  async chapterFive(path = 'warn', from = 'ghost', saved = null) {
    const g = this.g, A = g.audio, u = g.post.u;
    const i = ['ghost', 'pond', 'ghostfight', 'ghostbeaten', 'waterback'].indexOf(from);
    this.phase = 'camp5';
    u.uFade.value = 1;
    this.setupCamp5(path);
    A.setMood('calm');
    if (i > 0) this.resumeCamp5(from, saved);
    if (i <= 0) { this.save('ghost', { path }); await this.briefing5(); }
    if (i <= 1) { this.save('pond', { path }); await this.toThePond(); await this.ghostEncounter(); }
    if (i <= 2) {
      this.save('ghostfight', { path, stage: this.ghostState ? this.ghostState.stage : 1 });
      for (;;) { if (await this.ghostFight()) break; await this.ghostRetry(); }
    }
    if (i <= 3) { this.save('ghostbeaten', { path }); await this.ghostEscape(); await this.takeCasing(); }
    this.save('waterback', { path });
    await this.returnWithWater();
    rememberGhost({ met: (ghostMemory().met || 0) + 1 });
    this.finish('ghost');
  },

  // set the stage for a save made after the briefing
  resumeCamp5(from, saved) {
    const g = this.g, p = g.player, A = g.audio, MP = g.millpond;
    restoreLoadout(p, saved.player, { minRifle: 40 });
    this.cans.visible = true;
    let look = MP.spots.approach;
    if (from === 'pond') g.hud.setObjective('Fetch water from the millpond behind the keep');
    else if (from === 'waterback') {
      p.revive(MP.spots.defeatPlayer.clone(), 0);
      this.casingTaken = true;
      A.setMood('sad');
      look = this.kp(-44, 40);
    } else {
      // him, across the water, in the stage the fight had reached
      p.revive(this.ground(MP.center.x + 1, MP.center.z - 17), 0);
      p.equip('rifle', true);
      A.birdsOn = false;
      const stage = from === 'ghostfight' ? clamp(Math.floor(saved.data.stage) || 1, 1, 3) : 3;
      const G = (this.ghost = this.spawnGhost(MP.spots.ghostShore.clone()));
      this.ghostState = { hp: ghostHp(stage), stage, said: {} };
      this._ghostArms('rifle');
      this._placeGhost(this._pickNest(true));
      G.lookAt = this.headOf(p);
      GHOST_LOOK.rim.value = 0.16;
      if (stage === 3) this._dropShroud(G);
      look = G.position;
    }
    const dx = look.x - p.position.x, dz = look.z - p.position.z;
    p.yaw = Math.atan2(dx, dz); p.h.root.rotation.y = p.yaw;
    this.tween(g.post.u.uFade, 'value', 0, 2);
    this.endCutscene({ yaw: Math.atan2(-dx, -dz), pitch: -0.02 });
  },

  // ---------- 1. the briefing: water, and a story ----------
  async briefing5() {
    const g = this.g, p = g.player, A = g.audio, u = g.post.u, Gn = this.general, Hc = this.corporal, path = this.path5;
    await this.cutscene(async () => {
      g.hud.titleCard('CHAPTER V — THE GHOST', 'Kharsk Keep, morning', 4.4);
      const gp = Gn.position.clone();
      p.position.copy(this.ground(gp.x + 0.2, gp.z - 2.4)); p.vel.set(0, 0, 0);
      p.yaw = Math.atan2(gp.x - p.position.x, gp.z - p.position.z); p.h.root.rotation.y = p.yaw;
      Gn.lookAt = this.headOf(p); Gn.faceYaw = Math.atan2(p.position.x - gp.x, p.position.z - gp.z);
      const mid = gp.clone().lerp(p.position, 0.5);
      const dir = gp.clone().sub(p.position).setY(0).normalize(), side = V(-dir.z, 0, dir.x);
      const K = g.kfort;
      // the burnt keep in the morning light
      this.shot((t, o) => { o.pos.copy(K.center).add(V(-26 + t * 6, 9 - t * 2, -62)); o.look.copy(K.center).add(V(0, 3, -10)); o.fov = 50; }, 6);
      this.tween(u.uFade, 'value', 0, 2.5);
      await this.wait(4.6);
      this.shot((t, o) => { o.pos.copy(mid).addScaledVector(side, 3.8 - t * 0.4).add(V(0, 1.6, 0)); o.look.copy(mid).add(V(0, 1.45, 0)); o.fov = 44; }, 9);
      if (path === 'sealed') {
        await this.say('General Morrow', 'You walked out of Hollin Ridge. Half the Ridge didn\'t.', 3.6, { color: COL.general, voice: 'general', delivery: 'grave', actor: Gn });
        await this.say('You', 'I gave them the plans, sir. Nobody opened them.', 3.0, { color: COL.you, voice: 'you', delivery: 'dry', actor: p });
        await this.say('General Morrow', 'No. Nobody did.', 2.2, { color: COL.general, voice: 'general', delivery: 'grave', actor: Gn });
      } else if (path === 'keep') {
        await this.say('General Morrow', 'Hollin Ridge is ash, and my men still need to drink.', 3.4, { color: COL.general, voice: 'general', delivery: 'grave', actor: Gn });
        this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 0.95, -0.2, -0.04)); o.fov = 30; }, 3.6);
        await this.say('You', '(The folder\'s still in my coat. It gets heavier every day.)', 3.6, { color: COL.you, italic: true, voice: 'youThought', delivery: 'thought', speak: false });
      } else {
        await this.say('General Morrow', 'About that talk, soldier. It\'ll keep. Men can\'t fight thirsty.', 3.8, { color: COL.general, voice: 'general', delivery: 'dry', actor: Gn });
      }
      this.shot((t, o) => { o.look.copy(this.faceCam(Gn, o.pos, 1.3 - t * 0.2, 0.3, 0.0)); o.fov = 36; }, 4.5);
      await this.say('General Morrow', 'The well\'s choked with ash. Hale will show you where to draw water.', 3.6, { color: COL.general, voice: 'general', delivery: 'dry', actor: Gn });
      // Corporal Hale and the cans
      const hp = Hc.position.clone();
      p.yaw = Math.atan2(hp.x - p.position.x, hp.z - p.position.z); p.h.root.rotation.y = p.yaw;
      Hc.lookAt = this.headOf(p); Hc.faceYaw = Math.atan2(p.position.x - hp.x, p.position.z - hp.z);
      const mid2 = hp.clone().lerp(p.position, 0.5), d2 = hp.clone().sub(p.position).setY(0).normalize(), s2 = V(-d2.z, 0, d2.x);
      this.shot((t, o) => { o.pos.copy(mid2).addScaledVector(s2, -3.6).add(V(0, 1.6, 0)); o.look.copy(mid2).add(V(0, 1.4, 0)); o.fov = 44; }, 8);
      await this.say('Corporal Hale', 'There\'s a millpond in the hollow behind the keep. Take the cans.', 3.4, { color: COL.ally, voice: 'corporal', delivery: 'cheerful', actor: Hc });
      this.cans.visible = true;
      A.pickup();
      await this.say('Corporal Hale', 'And Seventh… watch the ridge. Two of the Fourth went for water yesterday. They didn\'t come back.', 5.0, { color: COL.ally, voice: 'corporal', delivery: 'grave', actor: Hc });
      await this.say('You', 'Bandits?', 1.4, { color: COL.you, voice: 'you', delivery: 'dry', actor: p });
      this.shot((t, o) => { o.look.copy(this.faceCam(Hc, o.pos, 1.2, 0.3, 0.02)); o.fov = 34; }, 9);
      await this.say('Corporal Hale', 'The lads say it\'s the Ghost. Kharzan marksman. Nobody\'s seen his face.', 4.2, { color: COL.ally, voice: 'corporal', delivery: 'grave', actor: Hc });
      await this.say('Corporal Hale', 'They say he leaves a brass casing standing on its end, wherever he\'s been. So you know.', 4.6, { color: COL.ally, voice: 'corporal', delivery: 'grave', actor: Hc });
      this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 1.2, -0.3, 0.02)); o.fov = 34; }, 3);
      await this.say('You', 'Ghost stories.', 1.6, { color: COL.you, voice: 'you', delivery: 'dry', actor: p });
      this.shot((t, o) => { o.look.copy(this.faceCam(Hc, o.pos, 1.15, -0.3, 0.0)); o.fov = 34; }, 3.4);
      await this.say('Corporal Hale', '…Take your rifle anyway.', 2.2, { color: COL.ally, voice: 'corporal', delivery: 'dry', actor: Hc });
      await this.wait(0.4);
    }, { canSkip: true });
    Gn.faceYaw = null; Hc.faceYaw = null;
    this.cans.visible = true;
    const pond = g.millpond.spots.approach;
    this.endCutscene({ yaw: Math.atan2(-(pond.x - p.position.x), -(pond.z - p.position.z)) });
    g.hud.setObjective('Fetch water from the millpond behind the keep');
  },

  // ---------- 2. around the keep, down into the mist ----------
  async toThePond() {
    const g = this.g, p = g.player, A = g.audio, MP = g.millpond;
    this.phase = 'water';
    const fill = MP.spots.fill;
    // around the keep's west side, then down into the hollow
    const K = g.kfort;
    const via = [this.kp(-44, -20), this.kp(-44, 44), MP.spots.approach];
    let leg = 0, hushed = false;
    this.phaseUpdate = () => {
      while (leg < via.length && p.position.distanceTo(via[leg]) < 9) leg++;
      const target = leg < via.length ? via[leg] : fill;
      g.hud.setMarker(target.clone().add(V(0, 1.2, 0)));
      // the birds go quiet near the water
      const dp = p.position.distanceTo(MP.center);
      if (!hushed && dp < 55) { hushed = true; A.birdsOn = false; A.setMood('tension'); }
      if (hushed && dp > 75) { hushed = false; A.birdsOn = true; A.setMood('calm'); }
    };
    let filled = false;
    this.addInteract(fill.clone(), 'Fill the water cans', () => { filled = true; }, 3.2);
    await this.until(() => filled && p.alive);
    this.phaseUpdate = null;
    g.hud.setMarker(null);
    void K;
  },

  // ---------- the Ghost himself ----------
  spawnGhost(pos, yaw = 0) {
    const g = this.g;
    const G = g.spawnSoldier({
      faction: 'kharzan', uniform: 'ghost', weapon: 'none', pos, yaw, role: 'scripted', accuracy: 0, damage: 0, hp: 99999, name: 'The Ghost',
      holdFire: true, skin: 0xc79f84,
    });
    G.parts = dressGhost(G.h);
    G.rifle = buildGhostRifle(g.T);
    G.rifleBack = buildGhostRifle(g.T); // slung across his back when he walks
    G.h.setWeaponModel(G.rifle);
    G.presence = new GhostPresence(g, G);
    const upd = G.update.bind(G);
    G.update = (dt) => {
      upd(dt);
      G.presence.update(dt);
      GHOST_LOOK.sway.value = damp(GHOST_LOOK.sway.value, Math.min(1, G.speedNow / 5), 4, dt);
    };
    G.invulnerable = true;
    G.isGhost = true;
    G.radius = 0.36;
    if (!this.glint) { this.glint = buildGlint(g.T); g.scene.add(this.glint); }
    return G;
  },

  // rifle in hand, or slung on his back (the walk of a man in no hurry)
  _ghostArms(mode) {
    const G = this.ghost;
    if (mode === 'carry') { G.h.setWeaponModel(null); G.h.setBackModel(G.rifleBack, 0); G.presence.setStance('carry'); }
    else if (mode === 'rifle') { G.h.setBackModel(null, 0); G.h.setWeaponModel(G.rifle); G.presence.setStance('stand'); }
    else { G.h.setBackModel(null, 0); G.h.setWeaponModel(null); G.presence.setStance('stand'); }
  },

  // ---------- 3. across the water ----------
  async ghostEncounter() {
    const g = this.g, p = g.player, A = g.audio, MP = g.millpond, mem = ghostMemory();
    this.phase = 'ghost';
    const shore = MP.spots.ghostShore, fill = MP.spots.fill;
    const G = (this.ghost = this.spawnGhost(shore.clone(), Math.atan2(fill.x - shore.x, fill.z - shore.z)));
    G.h.a.kneel = 1;
    G.h.setWeaponModel(null); // the rifle leans on the rock beside him
    const lean = G.rifle;
    lean.position.copy(shore).add(V(1.1, 0.55, 0.5)); lean.rotation.set(-1.25, 0.4, 0);
    g.scene.add(lean);
    await this.cutscene(async () => {
      // the player kneels at the water's edge, filling the cans
      p.position.copy(fill); p.vel.set(0, 0, 0);
      p.yaw = Math.atan2(MP.center.x - fill.x, MP.center.z - fill.z); p.h.root.rotation.y = p.yaw;
      p.equip('none', true);
      p.h.a.kneel = 1;
      const toW = V(Math.sin(p.yaw), 0, Math.cos(p.yaw)), side = V(-toW.z, 0, toW.x);
      this.shot((t, o) => { o.pos.copy(fill).addScaledVector(side, 2.4).addScaledVector(toW, 1.5).add(V(0, 0.9, 0)); o.look.copy(fill).add(V(0, 0.5, 0)); o.fov = 40; }, 4.4);
      for (let i = 0; i < 3; i++) setTimeout(() => A.enabled && A._noiseBurst(A.sfx, { dur: 0.9, type: 'bandpass', f0: 520, f1: 300, q: 1.4, gain: 0.25, attack: 0.2, buffer: A.brown }), i * 900);
      await this.wait(2.6);
      // the whistle, across the water
      const wd = A.ghostWhistle(shore.clone().setY(shore.y + 1.2), 0.14, 0);
      A.setMood('ghost');
      await this.wait(1.6);
      // the player looks up: a man kneeling on the far shore, filling his own canteen
      this.shot((t, o) => { o.pos.copy(fill).addScaledVector(toW, -0.6).addScaledVector(side, -0.45).add(V(0, 1.15, 0)); o.look.copy(shore).add(V(0, 0.7 + t * 0.6, 0)); o.fov = 36 - t * 10; }, Math.max(4, wd - 1));
      await this.wait(Math.max(3.4, wd - 1.6));
      // he rises, unhurried: a low shot from his side of the water, against the sky
      GHOST_LOOK.rim.value = 0.3;
      this.tween(G.h.a, 'kneel', 0, 2.6);
      G.lookAt = this.headOf(p);
      const toP0 = fill.clone().sub(shore).setY(0).normalize(), side0 = V(-toP0.z, 0, toP0.x);
      const gs0 = G.position.clone();
      this.shot((t, o) => { o.pos.copy(gs0).addScaledVector(toP0, 2.3).addScaledVector(side0, 0.9 - t * 0.3).add(V(0, 0.32, 0)); o.look.copy(gs0).add(V(0, 1.45 - t * 0.05, 0)); o.fov = 36 - t * 6; }, 4.2);
      await this.wait(3.4);
      // the gaze settles on you; a beat of silence
      this.shot((t, o) => { o.look.copy(this.faceCam(G, o.pos, 2.2 - t * 0.9, 0.35, 0.02)); o.fov = 32; }, 6.5);
      await this.wait(1.2);
      g.hud.bossIntro('THE GHOST', 'Kharzan Dominion · Marksman', '“Nobody has seen his face.”');
      G.presence.play('capTouch'); // two fingers to the brim
      await this.wait(0.7);
      if (mem.met) {
        await this.say('The Ghost', 'You again.', 2.4, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
        this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 1.3, 0.3, 0.05)); o.look.y -= 0.15; o.fov = 34; }, 3);
        await this.say('You', '…Have we met?', 1.8, { color: COL.you, voice: 'you', delivery: 'dry', actor: p });
        this.shot((t, o) => { o.look.copy(this.faceCam(G, o.pos, 1.5 - t * 0.2, -0.3, 0.02)); o.fov = 30; }, 4.5);
        G.presence.play('tilt');
        await this.say('The Ghost', 'Perhaps you don\'t remember.', 2.6, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
      } else {
        await this.say('The Ghost', 'I\'ve heard about you.', 2.6, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
        this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 1.3, 0.3, 0.05)); o.look.y -= 0.15; o.fov = 34; }, 3);
        await this.say('You', '…Who are you?', 1.8, { color: COL.you, voice: 'you', delivery: 'dry', actor: p });
        this.shot((t, o) => { o.look.copy(this.faceCam(G, o.pos, 1.5 - t * 0.2, -0.3, 0.02)); o.fov = 30; }, 4.5);
        G.presence.play('tilt'); // appraising
        await this.say('The Ghost', 'The courier. The one who walks out of fires.', 3.2, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
      }
      // he slings his rifle, and turns his back on an armed man
      g.scene.remove(lean);
      this._ghostArms('carry');
      A.pickup();
      const gs = G.position.clone();
      this.shot((t, o) => { o.pos.copy(gs).addScaledVector(toW, 4.5).addScaledVector(side, 3).add(V(0, 1.4, 0)); o.look.copy(gs).add(V(0, 1.2, 0)); o.fov = 42; }, 3.2);
      await this.wait(0.9);
      await this.say('The Ghost', 'Pick up your rifle.', 2.2, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
      const away = gs.clone().addScaledVector(toP0, -4.2); away.y = g.terrain.getHeight(away.x, away.z);
      G.lookAt = null; G.faceYaw = null;
      G.goTo(away, 1.25);
      const back = fill.clone().addScaledVector(toW, -0.8).addScaledVector(side, -0.5);
      back.y = Math.max(fill.y, g.terrain.getHeight(back.x, back.z)) + 1.6; // over the grass of the bank
      this.shot((t, o) => { o.pos.copy(back); o.look.copy(G.position).add(V(0, 1.3, 0)); o.fov = 30; }, 4);
      await this.wait(2.6);
      // smoke at his feet, and he is gone
      const gz = G.position.clone();
      A.smokePop(gz);
      g.effects.smokeScreen(gz, 7, 2.2);
      await this.wait(1.6);
      G.route = [];
      this._ghostArms('rifle');
      this._placeGhost(this._pickNest(true));
      A.ghostWhistle(G.position.clone().setY(G.position.y + 1.4), 0.1, 1);
      this.shot((t, o) => { o.pos.copy(fill).add(V(0, 1.6, 0)).addScaledVector(toW, -1.5); o.look.copy(MP.center).add(V(0, 3 + t * 2, 0)).addScaledVector(toW, 12); o.fov = 52; }, 3);
      await this.wait(2.4);
    }, { canSkip: true });
    if (lean.parent) g.scene.remove(lean);
    G.route = [];
    this._ghostArms('rifle');
    if (this._nest) this._placeGhost(this._nest);
    GHOST_LOOK.rim.value = 0.16;
    p.h.a.kneel = 0;
    p.equip('rifle', true);
    this.endCutscene({ yaw: Math.atan2(-(MP.center.x - p.position.x), -(MP.center.z - p.position.z)), pitch: -0.02 });
  },

  // ---------- nests: behind the boulders on the slopes around the water ----------
  _pickNest(first = false) {
    const g = this.g, p = g.player, MP = g.millpond, G = this.ghost;
    const eye = V(0, 0, 0), aim = p.aimPoint(V(0, 0, 0));
    let best = null, bs = -Infinity;
    for (const n of MP.nests) {
      if (G && this._nest === n && !first) continue;
      const d = n.pos.distanceTo(p.position);
      eye.copy(n.pos).setY(n.pos.y + 1.5);
      const los = g.physics.lineOfSight(eye, aim);
      let s = (los ? 3 : 0) - Math.abs(d - 27) * 0.08 + rand(0, 1.2);
      if (d < 12) s -= 6;
      if (first && n.pos.z < MP.center.z) s -= 4; // the first time, across the water
      if (s > bs) { bs = s; best = n; }
    }
    return best;
  },

  _placeGhost(nest) {
    const G = this.ghost, g = this.g;
    this._nest = nest;
    G.position.copy(nest.pos); G.lastPos.copy(nest.pos); G.vel.set(0, 0, 0); G.route = [];
    G.yaw = Math.atan2(g.player.position.x - nest.pos.x, g.player.position.z - nest.pos.z); G.h.root.rotation.y = G.yaw;
  },

  // walk round the water, not through it
  _routeTo(to) {
    const G = this.ghost, T = this.g.terrain, MP = this.g.millpond;
    const from = G.position;
    const pts = [];
    for (let k = 1; k <= 10; k++) {
      const q = from.clone().lerp(to, k / 10);
      if (T.pondDist(q.x, q.z) < 1.25) {
        const c = MP.center;
        const mid = from.clone().lerp(to, 0.5).sub(c).setY(0);
        if (mid.lengthSq() < 0.01) mid.set(1, 0, 0);
        mid.normalize();
        const around = V(c.x + mid.x * POND.rx * 1.6, 0, c.z + mid.z * POND.rz * 1.8);
        around.y = T.getHeight(around.x, around.z);
        pts.push(around);
        break;
      }
    }
    pts.push(to.clone());
    return pts;
  },

  // ---------- 4. the fight ----------
  // Three stages: patient sniping from the nests; then smoke on every move; then, having
  // "earned his attention", he stops whistling and closes in, faster and colder.
  // Fair by design: every shot is telegraphed by the scope's glint and the bolt's click,
  // breaking line of sight or moving makes him miss, and after each shot he must work the bolt.
  async ghostFight() {
    const g = this.g, p = g.player, A = g.audio, G = this.ghost, MP = g.millpond;
    const D = (this.ghostState = this.ghostState || { hp: GHOST.max, stage: 1, said: {} });
    D.active = true; D.state = 'settle'; D.t = 0; D.shots = 0; D.waitLos = 0; D.done = false; D.smokeAt = -10;
    G.role = 'scripted'; G.invulnerable = false; G.holdFire = true;
    p.weapons.rifle.has = true;
    g.hud.setObjective('Survive the Ghost');
    const bar = () => g.hud.bossBar('The Ghost', D.hp / GHOST.max, { style: 'ghost', ticks: [2 / 3, 1 / 3], sub: ['', 'Kharzan Dominion · Marksman', 'He moves under smoke', 'He has stopped whistling'][D.stage] });
    bar();
    A.setMood('ghost');
    // an ammunition crate behind the log on the south slope
    if (!this.ammoCrate5) {
      const at = this.ground(MP.center.x + 2.5, MP.center.z - 20.2);
      const crate = new THREE.Group();
      const wood = g.fort.mats.plank, metal = g.fort.mats.metal;
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.4, 0.45), wood); b.position.y = 0.2;
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.05, 0.49), metal); l.position.y = 0.42;
      crate.add(b, l); crate.position.copy(at); crate.rotation.y = 0.2;
      crate.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      g.scene.add(crate);
      this.ammoCrate5 = { pos: at, it: null, last: -99 };
    }
    const crate = this.ammoCrate5;
    const armCrate = () => {
      crate.it = this.addInteract(crate.pos.clone(), 'Take rifle rounds', () => {
        p.weapons.rifle.reserve = Math.max(p.weapons.rifle.reserve, 40);
        A.pickup(); g.hud.notify('Rifle rounds: 40'); g.hud.updateWeapon(p);
        crate.last = g.time;
      }, 2.2);
    };
    if (!crate.it || !crate.it.enabled) armCrate();

    // his reactions to being hit: composed; a step, never a scream
    G.takeDamage = (amount, from, point, dir, part = 'chest', melee = false) => {
      if (!D.active || from !== p) return false;
      const dmg = amount * (melee ? GHOST.melee : GHOST.rifle);
      if (point && dir) g.effects.blood(point, dir);
      A.impact('flesh', point || G.position);
      G.h.a.hurt = Math.min(0.35, dmg / 260); // he barely gives at all
      // a glance down at the wound, and straight back up at you
      if (D.state !== 'aim' && !G.presence.playing('glance') && g.time - (D.glanceAt || -9) > 4) { D.glanceAt = g.time; G.presence.play('glance'); }
      const floor = D.stage === 1 ? GHOST.max * (2 / 3) : D.stage === 2 ? GHOST.max / 3 : 1;
      D.hp = Math.max(floor, D.hp - dmg);
      bar();
      if (!D.said.hit) { D.said.hit = true; this.bark('The Ghost', 'Interesting.', COL.ghost, 2.2, 'ghost'); setTimeout(() => G.presence.play('tilt'), 700); }
      if (melee) { G.knockback(dir || V(0, 0, 0), 2.5); }
      // a hit spoils his aim; a heavy one sends him moving
      if (D.state === 'aim' || D.state === 'peek') { D.state = 'cycle'; D.t = 0.6; this._glint(0); }
      if (dmg > 120 || melee) D.forceMove = true;
      if (D.hp <= floor) {
        if (D.stage < 3) { D.stage++; D.stageChange = true; } else { D.active = false; D.done = true; }
      }
      return false;
    };

    const eye = V(0, 0, 0), aimP = V(0, 0, 0);
    let losT = 0, los = false, hideT = 0;
    this.phaseUpdate = (dt) => {
      if (!D.active) { G.route = []; this._glint(0); return; }
      D.t += dt;
      const a = G.h.a;
      const toP = p.position.clone().sub(G.position).setY(0);
      const dist = toP.length();
      // perception
      losT -= dt;
      if (losT <= 0) {
        losT = 0.15;
        eye.copy(G.position).setY(G.position.y + 1.65); // over the rock, when he rises to aim
        los = p.alive && g.physics.lineOfSight(eye, p.aimPoint(aimP));
      }
      D.los = los;
      hideT = los ? 0 : hideT + dt;
      // the crate refills after a while
      if (crate.it && !crate.it.enabled && g.time - crate.last > 25) armCrate();
      // stage changes: a line, a cloud of smoke, a new nest
      if (D.stageChange) {
        D.stageChange = false;
        this.save('ghostfight', { path: this.path5, stage: D.stage });
        this._glint(0);
        G.route = [];
        if (D.stage === 2) {
          // he stands up out of cover, unhurried, and looks at you a moment
          this.bark('The Ghost', 'You\'re persistent.', COL.ghost, 2.6, 'ghost');
          D.state = 'pose2'; D.t = 0;
          G.presence.play('tilt');
        }
        if (D.stage === 3) {
          // shoulders rolled, the shroud dropped, the neck cracked: now he comes for you
          this.bark('The Ghost', 'You\'ve earned my attention.', COL.ghost, 3.2, 'ghost');
          D.state = 'pose3'; D.t = 0;
          G.presence.play('shrug');
        }
        bar();
        return;
      }
      // you came too close: the rifle butt, then smoke
      if (dist < 3.0 && p.alive && !['butt', 'move', 'pose2', 'pose3'].includes(D.state)) { D.state = 'butt'; D.t = 0; D.hit = false; G.route = []; this._glint(0); }
      if (D.forceMove && !['butt', 'move', 'pose2', 'pose3', 'stalk'].includes(D.state)) { D.forceMove = false; this._ghostMove(D.stage >= 2); return; }
      const aimTime = [0, 1.55, 1.3, 1.0][D.stage];
      const lookAtP = () => { G.faceYaw = Math.atan2(toP.x, toP.z); G.lookAt = this.headOf(p); };
      G.presence.scan = D.state === 'peek' && !los && D.t > 0.6;
      switch (D.state) {
        case 'pose2': { // standing in the open: a look, then smoke
          G.forceCrouch = 0; G.aimHold = 0.2; lookAtP();
          if (D.t > 1.6) this._ghostMove(true);
          break;
        }
        case 'pose3': {
          G.forceCrouch = 0; G.aimHold = 0.15; lookAtP();
          if (D.t > 0.45 && G.parts.shroud.visible) this._dropShroud(G);
          if (D.t > 1.15 && !D.cracked) { D.cracked = true; G.presence.play('neckCrack'); }
          if (D.t > 2.4) { D.cracked = false; this._ghostStalk(); }
          break;
        }
        case 'stalk': { // walking at you. Not running. Rifle low, eyes on you the whole way
          G.forceCrouch = 0; G.aimHold = 0.3; G.lookAt = this.headOf(p);
          if (!G.route.length || D.t > 6 || dist < 11) { G.route = []; D.state = 'peek'; D.t = 0.3; D.shots = 0; }
          break;
        }
        case 'follow': { // he holds the shot a beat after it's gone
          lookAtP(); G.aimHold = 1;
          if (D.t > 0.45) { D.state = 'cycle'; D.t = 0; G.presence.play('bolt'); }
          break;
        }
        case 'move': {
          a.crouch = 0; G.aimHold = 0; G.faceYaw = null;
          if (!G.route.length || D.t > 9) {
            D.state = 'settle'; D.t = 0; D.shots = 0;
            if (D.stage < 3) A.ghostWhistle(G.position.clone().setY(G.position.y + 1.4), 0.09, Math.floor(rand(0, 3)));
          }
          break;
        }
        case 'settle': { // crouched behind the rock
          G.forceCrouch = 0.9; G.aimHold = 0; lookAtP();
          if (D.t > (D.stage === 3 ? 0.4 : rand(0.7, 1.2))) { D.state = 'peek'; D.t = 0; }
          break;
        }
        case 'peek': { // rises to aim over the rock
          G.forceCrouch = 0.25; lookAtP(); G.aimHold = 1;
          if (D.t > 0.35) {
            if (los) { D.state = 'aim'; D.t = 0; A.ghostAim(G.position.clone().setY(G.position.y + 1.4)); G.presence.play('exhale'); }
            else if (D.t > 1.6 + (D.stage === 3 ? 0 : 1.2)) {
              // patient, but not forever: if you stay hidden, he repositions to flank
              if (hideT > 6 && !D.said.wait) { D.said.wait = true; this.bark('The Ghost', 'I can wait.', COL.ghost, 2.0, 'ghost'); }
              this._ghostMove(D.stage >= 2);
            }
          }
          break;
        }
        case 'aim': {
          lookAtP(); G.aimHold = 1; G.forceCrouch = 0.25;
          const k = clamp(D.t / aimTime, 0, 1);
          this._glint(0.25 + k * k * 0.9);
          if (!los && D.t > 0.25) { // you broke line of sight: he holds, then gives up the shot
            if (D.t > aimTime + 0.9) { this._glint(0); D.state = 'peek'; D.t = 0; }
            break;
          }
          if (D.t >= aimTime) { this._ghostFire(D); D.state = 'follow'; D.t = 0; D.shots++; }
          break;
        }
        case 'cycle': { // working the bolt: your window
          G.aimHold = 0.5; lookAtP(); this._glint(0);
          if (!D.bolted) { D.bolted = true; A.boltCycle(G.position.clone().setY(G.position.y + 1.4)); }
          if (D.t > 1.0) {
            D.bolted = false;
            const maxShots = D.stage === 1 ? 2 : D.stage === 2 ? 2 : 1;
            if (D.shots >= maxShots) {
              // the last stage alternates: walk straight at you, or vanish to a new angle
              if (D.stage === 3 && !D.stalked && dist > 14) { D.stalked = true; this._ghostStalk(); }
              else { D.stalked = false; this._ghostMove(D.stage >= 2); }
            } else { D.state = 'peek'; D.t = 0; }
          }
          break;
        }
        case 'butt': { // the rifle butt: a short wind-up, then a hard shove
          G.forceCrouch = 0; G.aimHold = 0; lookAtP();
          a.thrust = Math.min(0.999, D.t / 0.6);
          if (D.t > 0.32 && !D.hit) {
            D.hit = true;
            const fwd = V(Math.sin(G.yaw), 0, Math.cos(G.yaw));
            if (dist < 2.8 && fwd.dot(toP.clone().normalize()) > 0.3 && p.alive && !p.invulnerable) {
              p.takeDamage(18, G, p.aimPoint(V(0, 0, 0)), fwd);
              p.vel.addScaledVector(fwd, 7);
              A.impact('wood', p.position.clone().setY(p.position.y + 1.4));
              g.rig.addTrauma(0.5);
            } else A.swing();
          }
          if (D.t > 0.7) { a.thrust = -1; this._ghostMove(true); }
          break;
        }
      }
    };
    await this.until(() => (D.done && p.alive) || !p.alive);
    this.phaseUpdate = null;
    D.active = false;
    G.route = []; G.aimHold = 0; G.h.a.thrust = -1; G.forceCrouch = 0;
    G.invulnerable = true;
    this._glint(0);
    return p.alive;
  },

  // relocate: smoke where he stands (stage 2+), then a fast, low run to another nest
  _ghostMove(smoke) {
    const g = this.g, A = g.audio, G = this.ghost, D = this.ghostState;
    this._glint(0);
    G.aimHold = 0; G.forceCrouch = 0; G.faceYaw = null; G.h.a.thrust = -1;
    if (smoke && g.time - D.smokeAt > 2) {
      D.smokeAt = g.time;
      const at = G.position.clone();
      A.smokePop(at);
      g.effects.smokeScreen(at, 6, 2.4);
    }
    const nest = this._pickNest();
    this._nest = nest;
    G.goTo(this._routeTo(nest.pos), D.stage === 3 ? 5.8 : 5.0);
    D.state = 'move'; D.t = 0;
  },

  // stage three: he leaves cover and walks toward you, to about twelve metres
  _ghostStalk() {
    const G = this.ghost, D = this.ghostState, p = this.g.player;
    this._glint(0);
    G.forceCrouch = 0; G.faceYaw = null;
    const to = G.position.clone().sub(p.position).setY(0);
    const d = to.length();
    const dest = p.position.clone().addScaledVector(to.normalize(), Math.min(d, 12.5));
    dest.y = this.g.terrain.getHeight(dest.x, dest.z);
    G.goTo(this._routeTo(dest), 1.9);
    D.state = 'stalk'; D.t = 0;
  },

  _ghostFire(D) {
    const g = this.g, p = g.player, A = g.audio, G = this.ghost;
    const muzzle = G.h.muzzleWorld(V(0, 0, 0));
    const aim = p.aimPoint(V(0, 0, 0));
    const dist = muzzle.distanceTo(aim);
    // hard to hit a moving target, harder in the air or rolling; distance tells a little
    let pHit = 0.92;
    if (p.speedXZ() > 4.5) pHit = 0.45; else if (p.speedXZ() > 2.5) pHit = 0.7;
    if (!p.onGround || p.h.a.flip) pHit = 0.2;
    if (dist > 50) pHit *= 0.75;
    pHit = Math.min(0.95, pHit * g.settings.enemyAccuracy);
    const dir = aim.clone().sub(muzzle).normalize();
    let end;
    if (p.alive && D.los && Math.random() < pHit) {
      end = aim.clone();
      p.takeDamage([0, 30, 34, 38][D.stage], G, aim, dir);
      if (p.alive && p.hp < 45 && !D.said.breathe) { D.said.breathe = true; setTimeout(() => this.bark('The Ghost', 'Breathe. Then aim.', COL.ghost, 2.4, 'ghost'), 900); }
    } else {
      const miss = aim.clone().add(V(rand(-1, 1), rand(-0.3, 0.9), rand(-1, 1)).multiplyScalar(rand(0.6, 1.4)));
      const md = miss.sub(muzzle).normalize();
      const r = g.physics.raycast(muzzle, md, 160);
      end = r ? r.point.clone() : muzzle.clone().addScaledVector(md, 160);
      if (r) { g.effects.impact(r.point, r.normal, r.type); A.impact(r.type, r.point); }
      const pp = p.position.clone().setY(p.position.y + 1.5);
      const cp = new THREE.Line3(muzzle, end).closestPointToPoint(pp, true, V(0, 0, 0));
      if (cp.distanceTo(pp) < 3.5) A.whiz(cp);
    }
    g.effects.muzzleFlash(muzzle, dir, true);
    g.effects.tracer(muzzle, end, 0.2);
    A.ghostShot(muzzle);
    G.h.a.recoil = 1;
    this._glint(0);
  },

  // the scope's glint: size k (0 hides it)
  _glint(k) {
    const s = this.glint, G = this.ghost;
    if (!s) return;
    if (!k || !G || !G.h.weaponModel || !G.h.weaponModel.userData.scopeGlint) { s.visible = false; return; }
    G.h.root.updateMatrixWorld(true);
    G.h.weaponModel.localToWorld(s.position.copy(G.h.weaponModel.userData.scopeGlint));
    const cam = this.g.camera.position;
    s.position.addScaledVector(cam.clone().sub(s.position).normalize(), 0.15);
    const flicker = 0.85 + Math.sin(this.g.time * 37) * 0.15;
    s.scale.setScalar(k * flicker * (0.5 + s.position.distanceTo(cam) * 0.02));
    s.visible = true;
  },

  _dropShroud(G) {
    const g = this.g;
    const sh = G.parts.shroud;
    sh.updateMatrixWorld(true);
    const m = sh.clone();
    sh.getWorldPosition(m.position); sh.getWorldQuaternion(m.quaternion);
    sh.visible = false;
    for (const c of G.h.chest.children) if (c !== sh && c.material === sh.material) c.visible = false; // the hood
    g.scene.add(m);
    const y0 = this.g.terrain.getHeight(m.position.x, m.position.z) + 0.05;
    const t0 = g.time;
    const fall = () => {
      const k = Math.min(1, (g.time - t0) / 0.8);
      m.position.y += (y0 - m.position.y) * k * 0.3;
      m.rotation.x += (-1.45 - m.rotation.x) * k * 0.2;
      if (k < 1) requestAnimationFrame(fall);
    };
    fall();
    (this._ghostDrops || (this._ghostDrops = [])).push(m);
  },

  // you fell: fade, then both of you back where the fight began; he knows you now
  async ghostRetry() {
    const g = this.g, p = g.player, A = g.audio, G = this.ghost, D = this.ghostState, MP = g.millpond;
    g.hud.bossBar(null);
    g.controlsEnabled = false;
    const ds = document.getElementById('deathScreen');
    await this.wait(1.2);
    ds.classList.remove('hidden');
    await this.wait(2.6);
    D.hp = ghostHp(D.stage);
    D.said.breathe = false;
    Object.assign(G.h.a, { kneel: 0, slump: 0, thrust: -1, hurt: 0, crouch: 0 });
    G.kb.set(0, 0, 0);
    const start = this.ground(MP.center.x + 1, MP.center.z - 17);
    p.revive(start, Math.PI);
    p.weapons.rifle.mag = 5; p.weapons.rifle.reserve = Math.max(p.weapons.rifle.reserve, 40);
    p.equip('rifle', true);
    Object.assign(p.h.a, { flip: 0, tuck: 0, moveCrouch: 0, kneel: 0 });
    g.hud.updateWeapon(p);
    this._placeGhost(this._pickNest(true));
    ds.classList.add('hidden');
    await this.cutscene(async () => {
      const gp = G.position.clone();
      this.shot((t, o) => { o.pos.copy(gp).add(V(2.2, 1.6, 0)).lerp(p.position.clone().add(V(0, 1.6, 0)), 0.88); o.look.copy(gp).add(V(0, 1.2 + t * 0.1, 0)); o.fov = 26 - t * 6; }, 3.6);
      A.ghostWhistle(gp.clone().setY(gp.y + 1.4), 0.1, 2);
      G.lookAt = this.headOf(p); G.forceCrouch = 0;
      await this.wait(1.2);
      G.presence.play('nod'); // a small acknowledgement, across sixty metres
      await this.say('The Ghost', 'You again.', 2.2, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
    }, { canSkip: true });
    this.endCutscene({ yaw: Math.atan2(-(G.position.x - p.position.x), -(G.position.z - p.position.z)), pitch: -0.02 });
  },

  // ---------- 5. beaten, not broken: smoke, and he is gone ----------
  async ghostEscape() {
    const g = this.g, p = g.player, A = g.audio, u = g.post.u, G = this.ghost, MP = g.millpond;
    g.hud.bossBar(null);
    await this.cutscene(async () => {
      A.setMood('silent');
      // staged on the open bank north of the water; the smoke of the fight blown away
      g.effects.clearSmoke();
      G.route = [];
      G.position.copy(MP.spots.defeatGhost); G.lastPos.copy(G.position);
      const gp = G.position.clone();
      p.vel.set(0, 0, 0);
      p.position.copy(MP.spots.defeatPlayer);
      const n = gp.clone().sub(p.position).setY(0).normalize();
      p.yaw = Math.atan2(gp.x - p.position.x, gp.z - p.position.z); p.h.root.rotation.y = p.yaw;
      p.equip('rifle', true);
      p.h.a.aim = 1;
      // down on one knee, his rifle in the grass
      const rifle = G.h.weaponModel;
      G.h.setWeaponModel(null);
      if (rifle) { rifle.position.copy(this.ground(gp.x + 0.9, gp.z + 0.4)).add(V(0, 0.05, 0)); rifle.rotation.set(0, 1.9, Math.PI / 2); g.scene.add(rifle); }
      G.faceYaw = Math.atan2(p.position.x - gp.x, p.position.z - gp.z); G.lookAt = this.headOf(p);
      // one knee down, forearm on the other, head bowed. Beaten, not broken.
      Object.assign(G.h.a, { kneel: 0, slump: 0, aim: 0, crouch: 0, hurt: 0 });
      G.forceCrouch = 0; G.aimHold = 0;
      G.presence.setStance('oneKnee'); G.presence.knee = 1; G.presence.bow = 1;
      GHOST_LOOK.rim.value = 0.3;
      const side = V(-n.z, 0, n.x);
      this.shot((t, o) => { o.pos.copy(p.position).addScaledVector(side, 1.4).addScaledVector(n, -1.2).add(V(0, 1.5, 0)); o.look.copy(gp).add(V(0, 0.9, 0)); o.fov = 40; }, 5);
      A.heartbeat(0.4, 0.45); A.heartbeat(1.5, 0.45);
      await this.wait(2.2);
      this.shot((t, o) => { o.look.copy(this.faceCam(G, o.pos, 1.4 - t * 0.25, 0.3, 0.05)); o.look.y -= 0.1; o.fov = 30; }, 6);
      await this.wait(0.6);
      this.tween(G.presence, 'bow', 0, 1.6); // he lifts his head, in his own time
      await this.wait(1.6);
      await this.say('The Ghost', 'Enough.', 1.8, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
      this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 1.2, 0.3, 0.02)); o.fov = 34; }, 3);
      await this.say('You', 'It\'s over. Who are you?', 2.4, { color: COL.you, voice: 'you', delivery: 'dry', actor: p });
      this.shot((t, o) => { o.look.copy(this.faceCam(G, o.pos, 1.2 - t * 0.2, -0.25, 0.04)); o.fov = 28; }, 7);
      // he stands. Slowly, with a rifle pointed at him, as if it isn't
      G.presence.setStance('stand');
      await this.wait(1.6);
      G.presence.play('capTouch');
      await this.wait(0.8);
      await this.say('The Ghost', 'Not today.', 2.0, { color: COL.ghost, voice: 'ghost', delivery: 'calm', actor: G });
      // the pin: smoke, all at once
      A.smokePop(gp);
      g.effects.smokeScreen(gp.clone(), 9, 2.8);
      g.effects.smokeScreen(gp.clone().add(V(rand(-2, 2), 0, rand(-2, 2))), 8, 2.2);
      this.shot((t, o) => { o.pos.copy(p.position).addScaledVector(side, -1.3).addScaledVector(n, -1.6).add(V(0, 1.6, 0)); o.look.copy(gp).add(V(0, 1.2, 0)); o.fov = 46; }, 9);
      await this.wait(1.4);
      // the player fires into the smoke: nothing
      const muzzle = p.h.muzzleWorld(V(0, 0, 0));
      g.effects.muzzleFlash(muzzle, n, false);
      g.effects.tracer(muzzle, gp.clone().add(V(0, 1.2, 0)).addScaledVector(n, 30), 1);
      A.shot('rifle', null);
      // he leaves at a walk, over the ridge, whistling
      const casingAt = gp.clone();
      G.goTo(this._routeTo(MP.spots.escape), 3.2);
      G.h.a.kneel = 0; G.h.a.slump = 0; G.faceYaw = null; G.lookAt = null;
      GHOST_LOOK.rim.value = 0.16;
      G.h.root.visible = false; // the smoke takes him
      const steps = 5;
      for (let i = 0; i < steps; i++) setTimeout(() => A.enabled && A.ghostWhistle(MP.spots.escape.clone().lerp(casingAt, 1 - i / steps).setY(casingAt.y + 2), 0.06 / (i + 1), 0), i * 50);
      await this.wait(3.2);
      await this.say('The Ghost', 'Until next time, soldier.', 2.6, { color: COL.ghost, voice: 'ghost', delivery: 'calm' });
      await this.wait(1.6);
      // when the smoke thins: the rifle is gone too, and a casing stands on the stone
      if (rifle && rifle.parent) g.scene.remove(rifle);
      // a flat stone where he knelt, and on it, standing on its end, a brass casing
      const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.16, 9), g.fort.mats.stone);
      stone.position.copy(casingAt).add(V(0, 0.04, 0)); stone.rotation.set(0.04, 0.7, -0.03); stone.scale.set(1, 1, 0.8);
      stone.castShadow = true; stone.receiveShadow = true;
      g.scene.add(stone);
      this.casing = buildCasing();
      this.casing.position.copy(casingAt).add(V(0, 0.12, 0));
      g.scene.add(this.casing);
      this.casingAt = casingAt;
      const cp = casingAt.clone();
      this.shot((t, o) => { o.pos.copy(cp).add(V(0.55 - t * 0.2, 0.32, 0.65)); o.look.copy(cp).add(V(0, 0.16, 0)); o.fov = 24; }, 5.5);
      await this.wait(4.2);
      this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 1.2, -0.3, 0.02)); o.fov = 32; }, 4);
      await this.say('You', '(Gone. Like he was never here.)', 3.0, { color: COL.you, italic: true, voice: 'youThought', delivery: 'thought', speak: false });
      void u;
    }, { canSkip: true });
    G.h.root.visible = false;
    G.route = []; G.position.copy(MP.spots.escape);
    for (const m of this._ghostDrops || []) g.scene.remove(m);
    this._ghostDrops = [];
    if (!this.casing) {
      this.casing = buildCasing();
      this.casingAt = G.position.clone();
      this.casing.position.copy(this.casingAt);
      g.scene.add(this.casing);
    }
    p.h.a.aim = 0;
    A.setMood('sad');
    A.birdsOn = true;
    this.endCutscene({ yaw: g.rig.yaw });
  },

  async takeCasing() {
    const g = this.g, p = g.player;
    this.phase = 'casing';
    g.hud.setObjective('See what he left behind');
    g.hud.setMarker(this.casingAt.clone().add(V(0, 0.6, 0)));
    let took = false;
    this.addInteract(this.casingAt.clone(), 'Pick up the casing', () => { took = true; }, 2.4);
    await this.until(() => took && p.alive);
    g.hud.setMarker(null);
    g.scene.remove(this.casing);
    g.audio.pickup();
    this.casingTaken = true;
    this.bark('You', '(A rifle casing, standing on its end. He wanted me to find it.)', COL.you, 4.2, 'youThought', 'thought');
  },

  // ---------- 6. back to camp with the water ----------
  async returnWithWater() {
    const g = this.g, p = g.player, A = g.audio, u = g.post.u, Hc = this.corporal, Gn = this.general;
    this.phase = 'return5';
    if (this._fogSave) { g.atmo.fogU.heightD.value = this._fogSave.d; }
    g.hud.setObjective('Bring the water back to camp');
    const via = [this.kp(-44, 40), this.kp(-44, -20), Hc.position];
    let leg = 0;
    this.phaseUpdate = () => {
      while (leg < via.length - 1 && p.position.distanceTo(via[leg]) < 9) leg++;
      g.hud.setMarker(via[leg].clone().add(V(0, 1.6, 0)));
    };
    await this.until(() => p.position.distanceTo(Hc.position) < 7 && p.alive);
    this.phaseUpdate = null;
    g.hud.setMarker(null);
    await this.cutscene(async () => {
      A.setMood('calm');
      const hp = Hc.position.clone();
      p.vel.set(0, 0, 0);
      const toC = hp.clone().sub(p.position).setY(0);
      if (toC.length() > 3.2) { const n = toC.normalize(); p.position.copy(this.ground(hp.x - n.x * 2.6, hp.z - n.z * 2.6)); }
      p.yaw = Math.atan2(hp.x - p.position.x, hp.z - p.position.z); p.h.root.rotation.y = p.yaw;
      Hc.lookAt = this.headOf(p); Hc.faceYaw = Math.atan2(p.position.x - hp.x, p.position.z - hp.z);
      const mid = hp.clone().lerp(p.position, 0.5), dir = hp.clone().sub(p.position).setY(0).normalize(), side = V(-dir.z, 0, dir.x);
      this.shot((t, o) => { o.pos.copy(mid).addScaledVector(side, 3.8 - t * 0.4).add(V(0, 1.6, 0)); o.look.copy(mid).add(V(0, 1.45, 0)); o.fov = 44; }, 6);
      await this.say('Corporal Hale', 'We heard shooting from the hollow. One rifle, long gaps. Then nothing.', 4.0, { color: COL.ally, voice: 'corporal', delivery: 'grave', actor: Hc });
      this.cans.visible = false;
      A.pickup();
      this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 1.2, 0.3, 0.02)); o.fov = 34; }, 3);
      await this.say('You', 'I met your ghost.', 2.0, { color: COL.you, voice: 'you', delivery: 'dry', actor: p });
      // the General, and the casing
      const gp = this.ground(p.position.x - side.x * 2.3 + dir.x * 0.6, p.position.z - side.z * 2.3 + dir.z * 0.6);
      Gn.position.copy(gp); Gn.route = []; Gn.lookAt = this.headOf(p); Gn.faceYaw = Math.atan2(p.position.x - gp.x, p.position.z - gp.z);
      p.yaw = Math.atan2(gp.x - p.position.x, gp.z - p.position.z); p.h.root.rotation.y = p.yaw;
      const mid2 = gp.clone().lerp(p.position, 0.5);
      this.casingProp = this.casingProp || buildCasing();
      this.casingProp.scale.setScalar(1.6);
      this.casingProp.position.set(0, 0, 0.02); this.casingProp.rotation.set(Math.PI / 2, 0, 0);
      Gn.h.handR.add(this.casingProp);
      this.tween(Gn.h.a, 'offer', 0.7, 0.8);
      this.shot((t, o) => { o.pos.copy(mid2).addScaledVector(dir, -3.4).add(V(0, 1.6, 0)); o.look.copy(mid2).add(V(0, 1.4, 0)); o.fov = 42; }, 5);
      await this.wait(1.6);
      await this.say('General Morrow', 'He doesn\'t miss, soldier. Everyone who\'s seen him is dead.', 3.8, { color: COL.general, voice: 'general', delivery: 'grave', actor: Gn });
      this.shot((t, o) => { o.look.copy(this.faceCam(Gn, o.pos, 1.25 - t * 0.2, 0.3, 0.0)); o.fov = 32; }, 7);
      await this.say('General Morrow', 'If you\'re still breathing, it\'s because he wants to see you again.', 4.2, { color: COL.general, voice: 'general', delivery: 'menace', actor: Gn });
      this.tween(Gn.h.a, 'offer', 0, 0.8);
      this.shot((t, o) => { o.look.copy(this.faceCam(p, o.pos, 0.95, -0.2, -0.04)); o.fov = 30; }, 5);
      await this.say('You', '(He said I walk out of fires. He knew who I was before I did.)', 4.4, { color: COL.you, italic: true, voice: 'youThought', delivery: 'thought', speak: false });
      // the hollow, the mist, a whistle from very far away
      const MP = g.millpond;
      this.shot((t, o) => { o.pos.copy(MP.center).add(V(-30 + t * 8, 18 + t * 4, -46)); o.look.copy(MP.center).add(V(0, 4, 20)); o.fov = 50; }, 9);
      A.ghostWhistle(MP.spots.escape.clone().setY(MP.spots.escape.y + 20), 0.035, 2);
      await this.wait(6.5);
      this.tween(u.uFade, 'value', 1, 2.5);
      await this.wait(2.8);
    }, { canSkip: true });
    if (this.casingProp && this.casingProp.parent) this.casingProp.parent.remove(this.casingProp);
    if (this._fogSave) { g.atmo.baseH = this._fogSave.base; g.atmo.fogU.heightD.value = this._fogSave.d; }
  },
};
