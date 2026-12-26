// ============================================================================
// Save game: one automatic save, kept in this browser on the player's own computer
// (localStorage; nothing is sent anywhere). The story writes it at the start of every
// beat listed here, and the title menu's "Continue" picks up from the last one.
//
// A save says where the story is, what was decided, what the player carries, and the
// running stats. It doesn't store the world: each chapter knows how to set the stage
// for its own beats (see Story.resume and the chapters' `from` arguments).
// ============================================================================

const KEY = 'cta-save';
const VERSION = 1; // raise when old saves can no longer be resumed

export const CHAPTERS = [
  { title: 'Chapter I — The Thornwood', beats: ['intro', 'ambush', 'path', 'fort', 'welcome', 'defend'] },
  { title: 'Chapter II — Kharsk Keep', beats: ['keep', 'keepwalk'] },
  { title: 'Chapter III — The Long Road', beats: ['road', 'camp', 'checkpoint', 'narrows', 'hq'] },
  { title: 'Chapter IV — Iron and Ash', beats: ['hollin', 'victory', 'roadback', 'duel', 'duel2', 'walkhome'] },
  { title: 'Chapter V — The Ghost', beats: ['ghost', 'pond', 'ghostfight', 'ghostbeaten', 'waterback'] },
];

// The screens a chapter can end on. `next` is the path into Chapter V.
export const END_SCREENS = {
  sealed: { chapter: 'Chapter III — The Long Road', title: 'THE SEAL HELD', sub: 'You delivered the plans. Nobody read them in time.', next: 'sealed' }, // only in older saves: the story now runs straight on
  keep: { chapter: 'Chapter III — The Long Road', title: 'HOLLIN RIDGE BURNS', sub: 'You kept the secret. Now the secret keeps you.', retry: true, next: 'keep' },
  axe: { chapter: 'Chapter IV — Iron and Ash', title: 'THE WEIGHT OF THE AXE', sub: 'He surrendered twice. You only believed him once.', next: 'warn' },
  ghost: { chapter: 'Chapter V — The Ghost', title: 'BRASS ON THE STONE', sub: 'He could have killed you. He wanted you to know it.' },
};

const PATHS = ['warn', 'sealed', 'keep'];
const chapterOf = (beat) => CHAPTERS.find((c) => c.beats.includes(beat));
const count = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

// Anything that can't be resumed (damaged, or from an incompatible version) counts as no save.
function valid(s) {
  if (!s || s.v !== VERSION) return false;
  const d = s.data || {};
  if (s.beat === 'end') return Object.hasOwn(END_SCREENS, d.screen);
  const c = chapterOf(s.beat);
  if (!c) return false;
  if (['checkpoint', 'narrows', 'hq'].includes(s.beat)) return d.choice === 'warn' || d.choice === 'sealed';
  if (c === CHAPTERS[4]) return PATHS.includes(d.path);
  return true;
}

export function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return valid(s) ? s : null;
  } catch (e) { return null; }
}

// Returns false if the browser won't store it (private mode, storage full or blocked).
export function writeSave(beat, data, player) {
  const st = player.stats;
  const w = player.weapons;
  const save = {
    v: VERSION, at: Date.now(), beat, data,
    player: {
      current: player.current,
      melee: player.meleeKind || 'sabre',
      weapons: { rifle: { ...w.rifle }, lmg: { ...w.lmg }, sword: { ...w.sword } },
    },
    stats: { kills: st.kills, shots: st.shots, hits: st.hits, ms: Math.round(performance.now() - st.start) },
  };
  try { localStorage.setItem(KEY, JSON.stringify(save)); return true; } catch (e) { return false; }
}

export function restoreStats(player, s = {}) {
  Object.assign(player.stats, { kills: count(s.kills), shots: count(s.shots), hits: count(s.hits), start: performance.now() - count(s.ms) });
}

// Give back what the player was carrying. `minRifle` tops the rifle up the way the death
// checkpoints do, so a save made with an empty rifle can't leave a fight unwinnable.
export function restoreLoadout(player, s, { minRifle = 0 } = {}) {
  if (!s || !s.weapons) return;
  if (s.melee === 'axe') player.setMelee('axe');
  for (const id of ['rifle', 'lmg']) {
    const from = s.weapons[id] || {}, to = player.weapons[id];
    to.has = !!from.has; to.mag = count(from.mag); to.reserve = count(from.reserve);
  }
  player.weapons.sword.has = !!(s.weapons.sword && s.weapons.sword.has);
  if (minRifle) {
    const r = player.weapons.rifle;
    r.has = true; r.mag = Math.max(r.mag, 5); r.reserve = Math.max(r.reserve, minRifle);
  }
  player.equip(player.weapons[s.current]?.has ? s.current : 'none', true);
}

// Rewind the save to the start of the chapter it is in ("Restart chapter").
export function rewindToChapter() {
  const s = loadSave();
  const c = s && chapterOf(s.beat);
  if (!c) return false;
  s.beat = c.beats[0];
  s.data = s.data && s.data.path ? { path: s.data.path } : {};
  s.at = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch (e) { return false; }
}

export function describeSave(s) {
  const where = s.beat === 'end' ? `${END_SCREENS[s.data.screen].chapter} · Complete` : chapterOf(s.beat).title;
  const when = new Date(s.at);
  if (Number.isNaN(when.getTime())) return where;
  return `${where} · ${when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}
