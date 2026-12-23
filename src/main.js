import { Game } from './game/Game.js';
import { loadSave, rewindToChapter, describeSave } from './game/save.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// Back to the title menu by reloading (a clean world), without sitting through the intro again.
const QUICK = 'cta-quick-reload';
function toTitle() {
  try { sessionStorage.setItem(QUICK, '1'); } catch (e) { /* the intro plays, then */ }
  location.reload();
}
function quickReload() {
  try { const q = sessionStorage.getItem(QUICK); sessionStorage.removeItem(QUICK); return !!q; } catch (e) { return false; }
}

// A button that throws progress away asks for a second click first.
function confirmClick(btn, question, action) {
  const label = btn.textContent;
  let timer = 0;
  btn.onclick = () => {
    if (timer) { clearTimeout(timer); timer = 0; btn.textContent = label; action(); return; }
    btn.textContent = question;
    timer = setTimeout(() => { timer = 0; btn.textContent = label; }, 4000);
  };
}

// ---- studio intro: plays while the game loads, then fades into the menu ----
const intro = (() => {
  const el = $('intro'), vid = $('introVideo');
  let videoDone = false, loaded = false, gone = false;
  const reveal = () => {
    if (gone || !videoDone || !loaded) return;
    gone = true;
    el.classList.add('out');
    setTimeout(() => el.remove(), 1000);
  };
  const endVideo = () => {
    if (videoDone) return;
    videoDone = true;
    if (!loaded) el.classList.add('waiting'); // hold on the logo with a progress bar
    reveal();
  };
  if (!el || !vid) return { progress() {}, ready() {}, fail() {} };
  vid.addEventListener('ended', endVideo);
  vid.addEventListener('error', endVideo);
  if (quickReload()) { vid.pause(); endVideo(); } else {
    const p = vid.play();
    if (p && p.catch) p.catch(endVideo); // autoplay blocked: skip straight to the loading bar
  }
  const skip = (e) => { if (e) e.preventDefault(); vid.pause(); endVideo(); };
  el.addEventListener('click', skip);
  el.addEventListener('touchstart', skip, { passive: false });
  window.addEventListener('keydown', function onKey() { if (!videoDone) skip(); if (videoDone) window.removeEventListener('keydown', onKey); });
  return {
    progress(f) { const b = $('introFill'); if (b) b.style.width = `${Math.round(f * 100)}%`; },
    ready() { loaded = true; reveal(); },
    fail() { gone = true; el.remove(); },
  };
})();

async function boot() {
  const game = new Game($('app'));
  window.__game = game;
  try {
    await game.init((p, text) => {
      $('loadFill').style.width = `${Math.round(p * 100)}%`;
      $('loadText').textContent = text;
      intro.progress(p);
    });
  } catch (e) {
    console.error(e);
    intro.fail();
    $('loadText').textContent = 'Failed to start: ' + (e && e.message ? e.message : e) + ' — WebGL2 is required.';
    return;
  }
  intro.ready();
  $('loading').classList.add('hidden');
  $('menu').classList.remove('hidden');

  // settings UI
  const s = game.settings;
  $('setQuality').value = s.quality;
  $('setSens').value = s.sensitivity;
  $('setInvert').checked = s.invertY;
  $('setVoice').checked = s.voice;
  $('setDiff').value = s.difficulty;
  $('setQuality').onchange = (e) => game.setQuality(e.target.value);
  $('setSens').oninput = (e) => { s.sensitivity = +e.target.value; game.input.sensitivity = s.sensitivity; game.saveSettings(); };
  $('setInvert').onchange = (e) => { s.invertY = e.target.checked; game.saveSettings(); };
  $('setVoice').onchange = (e) => { s.voice = e.target.checked; game.audio.voice = s.voice; if (!s.voice) game.audio.stopSpeech(); game.saveSettings(); };
  $('setDiff').onchange = (e) => game.setDifficulty(e.target.value);

  const start = (save = null) => {
    $('menu').classList.add('hidden');
    game.audio.init();
    game.input.lock();
    game.started = true;
    game.story.saving = !params.has('skip');
    $('btnRestart').classList.remove('hidden');
    $('pauseSave').classList.toggle('hidden', !game.story.saving);
    (save ? game.story.resume(save) : game.story.run(params.get('skip') || 'intro')).catch((e) => console.error(e));
  };
  const save = params.has('skip') ? null : loadSave();
  if (save) {
    $('btnLoad').classList.remove('hidden');
    $('btnLoad').onclick = () => start(save);
    $('saveInfo').textContent = describeSave(save);
    $('saveInfo').classList.remove('hidden');
    $('btnStart').textContent = 'New game';
    $('btnStart').classList.remove('primary');
    confirmClick($('btnStart'), 'Erase save and start over?', () => start());
  } else $('btnStart').onclick = () => start();
  $('btnSettings').onclick = () => { $('pause').classList.remove('hidden'); $('btnResume').textContent = 'Back'; };
  $('btnResume').onclick = () => {
    if (!game.started && !game.story.inCutscene && $('menu').classList.contains('hidden') === false) {
      $('pause').classList.add('hidden');
      $('btnResume').textContent = 'Resume';
      return;
    }
    game.setPaused(false);
  };
  confirmClick($('btnRestart'), 'Lose progress in this chapter?', () => { if (game.story.saving) rewindToChapter(); toTitle(); });
  $('btnReplay').onclick = toTitle;
  // clicking the canvas re-captures the mouse during play
  game.renderer.domElement.addEventListener('click', () => {
    if (game.started && !game.paused && !game.ended && !game.input.locked) game.input.lock();
  });
  if (params.has('autostart')) start();
}

boot();

// which build is this? (title screen, bottom right)
{ const el = document.getElementById('buildStamp'); if (el) el.textContent = `Build ${typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev'}`; }
