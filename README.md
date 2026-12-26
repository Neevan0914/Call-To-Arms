# Call To Arms — Chapters I–V

A third-person 3D action game that runs in the browser (Three.js + WebGL2). There are
no external assets: the terrain, forest, fort, soldiers, weapons, textures, flags,
sound effects, music and voices are all generated in code when the game loads.

## Story (Chapter I)

1. **Wake up.** You come round in a forest clearing with a head wound and no memory.
   The cutscene shows the canopy through blurred, blinking eyes; then you sit up and stand.
2. **Ambush.** A five-man Kharzan patrol (grey-coated soldiers) opens fire. Your rifle,
   the *Varn M.09*, is lying in the grass beside you: pick it up (**E**) and fight them off.
3. **Out of ammo.** That was your last round, so you draw your **cavalry sabre**. Find
   the dirt road and follow it, cutting down two bayonet-wielding scouts on the way.
4. **Fort Velmar.** The road leads to a log fort flying the flag of the *Free Marches
   of Velmora*, a fictional nation (diagonal green/burgundy field, gold border, ivory
   roundel with a golden eight-pointed star). The sentries spot your burgundy collar
   tabs and open the gate.
5. **Welcome.** The garrison greets you as one of their own, and you suspect they're
   on your side. The quartermaster hands you an **Rkm M28 automatic rifle**, modelled
   on the interwar RKM Browning wz. 28.
6. **The attack.** A Kharzan assault blows open the west wall and storms the gate.
   You fight beside the garrison, but the fort falls and you are taken alive.

## Story (Chapter II: *Kharsk Keep*)

1. **The cell.** You wake tied to a chair in a stone cell inside Kharsk Keep, a Kharzan
   stronghold. Marshal Dravek questions you: *"Where are Velmoran Headquarters? Tell
   me… or die."* Pick your answer with **1–4** (or tap it): plead ignorance, lie, defy
   him, or say nothing. If you don't answer in time, you stay silent.
2. **The raid.** Whatever you say, the sirens start. A formation of Velmoran bombers
   crosses the keep and the bombs walk right up to your cell.
3. **The rescue.** A Velmoran raiding party kicks in the door and shoots the guard and
   the surrendering Marshal. Then they cut you loose.
4. **Ashes.** Walk out through the burning keep while the raiders torch every building
   and shoot the last prisoners, and find the General waiting outside the gate.
5. **The reveal.** The raid was never about you. They came for the Kharzan war plans.
   *"After all… why risk so many soldiers' lives for one man?"* *To be continued…*

Start straight at Chapter II with `?skip=keep` on the URL.

## Story (Chapter III: *The Long Road*)

Night falls under a sky of a great ringed planet and its moons.

1. **Orders.** General Morrow hands you the Kharzan war plans: take them east along the
   old road to Command at **Hollin Ridge**, alone, and don't break the seal. You get your
   sabre back and a rifle with twenty rounds (fallen enemies' rifles give you more ammo).
2. **The road.** Bandits loot a wagon by the roadside, and later spring an ambush in the
   rocky narrows. A Kharzan checkpoint with a machine gun blocks the road between them.
3. **The camp.** At an abandoned campsite you rest by the fire, and you can **break the
   seal** or leave it alone.
   - Read it, and you find *Operation Iron Tide*: the Kharzans will attack Hollin Ridge,
     the very base you're walking to. Then choose to **warn them** or **keep the secret
     and turn back**.
4. **Three endings:**
   - *Sealed:* you deliver the plans, the Colonel files them for the morning… and the
     guns open before dawn. The story goes straight on to Chapter V.
   - *Warn:* you tell the Colonel; he reads it, rings the bell and mans the walls.
   - *Keep the secret:* you tell the General the plans were delivered, and you're there
     when word comes that Hollin Ridge has fallen.

Start straight at Chapter III with `?skip=road`. Keeping the secret stops here, with
a **Make a different choice** button that takes you back to the campfire.

## Story (Chapter IV: *Iron and Ash*, after warning Hollin Ridge)

1. **The third day.** The warning bought two days, and Hollin Ridge used them: a sandbag
   trench, a flooded moat, sharpened stakes, barbed wire and a minefield on the west road.
2. **Iron Tide.** Three Kharzan waves come out of the treeline. The mines and the wire
   break them while you hold the trench with the Rkm M28 (ammo crates in the trench refill
   you). The survivors run.
3. **The axe.** The armorer replaces your notched sabre with a **double-bladed battle
   axe**. It uses the sabre's moves (combo, spins, flips) but swings slower and hits harder.
4. **The road back.** Walking west to rejoin the Seventh at Kharsk, you're stopped by
   **Varek**, whose brothers died in the keep. He makes you put the rifle away: steel only.
   He parries, ripostes and circles. When he's beaten he yields… then pulls a hidden dagger.
   **Dodge** (Space, A, D or tap) and stop holding back.
5. **The end of it.** On his knees, he dares you to finish it like Kharsk. You do; the
   camera looks away. The walk home is spent arguing with every life you've taken since
   the clearing, and the General is waiting at camp: he knows you broke his seal.

Start straight at Chapter IV with `?skip=hollin` (or `?skip=duel` for the road back).

## Story (Chapter V: *The Ghost*)

Every road leads here. If the seal held, the story runs straight on; after Hollin Ridge held,
or after you kept the secret, the end screen offers **Continue to Chapter V**. Either way
you wake at the Seventh's camp at Kharsk Keep. The opening talk with the General changes
with the path you took.

1. **Water.** The well is choked with ash. Corporal Hale sends you to the millpond in the
   hollow behind the keep, and passes on a story: a Kharzan marksman the lads call **the
   Ghost**. Nobody has seen his face. He leaves a brass casing standing on its end.
2. **Across the water.** The birds go quiet. Someone is whistling. A man in a peaked cap,
   his face lost in the shadow of the visor, and a ragged ash-grey shroud on his shoulders is filling his own
   canteen on the far shore. *"I've heard about you."*
3. **The fight.** He fights like no one else in the game:
   - He shoots from cover, one patient shot at a time. Before every shot, his scope **glints**
     and you hear the bolt click. Break line of sight, or keep moving, and he misses.
   - After each shot he works the bolt. That's your window.
   - He moves between nests under smoke. You'll hear his whistle where he settles.
   - Get too close and he drives the rifle butt into you, then vanishes into smoke.
   - At two-thirds health: *"You're persistent."* Every move is now covered by smoke.
   - At one-third: *"You've earned my attention."* He rolls his shoulders, lets the shroud
     fall, cracks his neck, and then walks straight at you. He doesn't run. The whistling
     stops and he aims faster.
   - An ammunition crate behind the log on the south slope refills your rifle rounds.
4. **Not today.** Beaten, he isn't killed. Smoke, a whistle going over the ridge, and on
   the stone where he knelt, a brass casing standing on its end.

**How he carries himself** (`src/chars/ghostanim.js`): he is never in a hurry. He stands
upright, chin raised, and breathes slowly; his breath clouds in the cold under the visor.
His head turns more slowly than anyone else's, and once it finds you it stays on you,
even while he walks or works the bolt. Signature gestures: two fingers to the cap brim (hello
and goodbye), an appraising tilt of the head, a glance down at a wound and straight back up,
a breath out before each shot, a beat held after it, the bolt worked in one clean motion.
He slings his rifle and turns his back on you to walk away. Beaten, he goes down on one
knee with his head bowed, looks up in his own time, and stands up with your rifle on him.
A cold rim of light picks out his silhouette, strongest in the cutscenes, and the hem of
the shroud stirs and trails as he moves.

He remembers you. Die in the fight and he greets you with *"You again."* Meet him on a
later playthrough and he'll know you from the start.

Start straight at Chapter V with `?skip=ghost` (add `&path=sealed` or `&path=keep` for the
other openings).

## Running it

```bash
npm install
npm run dev        # then open the printed URL (default http://localhost:5173)
```

Production build (static files in `dist/`, can be hosted anywhere):

```bash
npm run build
npm run preview
```

Single standalone file (everything inlined, opens straight from disk with no server):

```bash
npm run build:single   # -> dist/CallToArms.html
```

You need a browser with WebGL2 (current Chrome, Edge, Firefox or Safari) and a
reasonably capable GPU. The default is the **High** preset; switch to Medium or Low in
the pause menu (**Esc**) if the frame rate drops.

## Controls

| Action | Key |
| --- | --- |
| Move / sprint / jump / crouch | `WASD` / `Shift` / `Space` / `C` |
| Look | Mouse |
| Aim | Right mouse |
| Fire / sabre attack | Left mouse (keep clicking for the 4-hit combo: slash, backhand, spinning slash, flip slam) |
| Sabre acrobatics | `Space` with the sabre drawn: front flip when moving, back flip when standing; click mid-air for a spinning air attack |
| Reload | `R` |
| Switch weapon | `1` rifle, `2` sabre, `3` Rkm M28, or mouse wheel |
| Interact | `E` |
| Skip cutscene | Hold `Space` |
| Pause / settings | `Esc` |

## Saves

The game saves by itself at the start of each part of the story ("Progress saved" shows in the
corner). **Continue** on the title menu picks up from there with your choices, weapons, ammo and
stats. There is one save, and **New game** replaces it. **Restart chapter** in the pause menu goes
back to the start of the chapter you're in.

The save stays on your computer, in the browser's local storage (`cta-save`). It belongs to that
browser and that address, so another browser, or the game hosted somewhere else, starts fresh, and
clearing the browser's site data erases it. The `?skip=` shortcuts never read or change it.

## Graphics & presentation

- Physical sky with image-based lighting, a golden-morning sun with soft shadows that
  follow the player, and exponential haze.
- GPU-instanced forest in streaming tiles, with wind sway on pines, broadleaf trees,
  bushes and ferns. Around the camera, wind-blown grass that bends away from the player
  (two blades per tuft, 170k tufts on High), and a ring of wider meadow tufts beyond it.
- Splat-mapped terrain (grass, forest floor, dirt road with wheel ruts, rock) with
  anti-tiling, plus light shafts and drifting dust motes in the clearing.
- Cascaded shadow maps (3 cascades on High, 2 on Medium), so trees cast shadows
  far into the distance while staying crisp near the player.
- Screen-space ambient occlusion, volumetric sun shafts through the canopy, and
  cinematic depth of field that focuses on each cutscene shot's subject.
- Backlit translucency on leaves, needles and grass. Tree LODs (detailed near,
  lightweight far) give a longer draw distance, and the forest floor has pebbles,
  fallen branches, mushrooms and wildflowers.
- Generated PBR surfaces (`src/world/surfaces.js`) for log walls, planks, keep masonry,
  shingles, sandbags and bark, with moss and grime, framed crates, hooped barrels and
  faceted boulders.
- The mill pond mirrors its banks (Medium and High), the moat ripples, and the night sky
  has sharp, twinkling stars.
- Layered explosions with scorch marks on the ground, smoke lit from one side, and
  campfires with real flame shapes.
- Post-processing: 4× MSAA, bloom, ACES tone mapping, split-tone grade, vignette,
  subtle chromatic aberration and film grain. Cutscenes add eyelid, blur and
  desaturation effects (waking up, the final shell blast).
- Enemy riflemen find their way round obstacles (`src/world/nav.js`), send a few men round
  your flank while the rest keep you busy, and fight from behind trees, rocks and sandbags
  (`src/chars/tactics.js`).
- Procedurally animated soldiers: gait cycle, two-bone arm IK onto weapon grips,
  aiming, recoil, reloads, sabre swings, bayonet thrusts, get-up and death falls.
- The HUD is semi-transparent: objective, compass with a waypoint, health, ammo,
  hit markers, damage-direction indicators, subtitles and letterboxed cutscenes.
- Synthesized audio: gunshots with forest reverb, bolt cycling, bullet whizz,
  impacts, footsteps, explosions, an officer's whistle, birdsong and wind, and adaptive
  music. Dialogue uses the browser's speech synthesis (you can turn it off in settings).

## 3D assets

The game now uses real models for the people, rifle, Rkm M28, sabre and scabbard, helmets,
the forest (pine, birch, oak, bushes, ferns, rocks), PBR ground textures and a painted sky panorama. The high-poly source files live in `assets-src/`, which is git-ignored
because it's large. To rebuild the game-ready versions in `public/assets/`, run:

```bash
node scripts/process-assets.mjs
```

The building surfaces are made from noise, with no third-party source. To rebuild them, run
`python3 scripts/make-surfaces.py public/assets/textures` (needs numpy and Pillow).

`process-assets.mjs`:
- **Trees:** builds a near and a mid-distance version (the mid one thins leaf clusters
  and enlarges the ones it keeps), and repairs broken normals.
- **Weapons:** cuts them to about 15k triangles.

At runtime:
- **People:** `src/chars/modelrig.js` picks a uniform, a head and headgear for each person.
  Named characters always wear the same face, and the ranks draw from a pool of them.
- **Animation:** `src/chars/humanoid.js` moves the body, closes the fingers round whatever is held,
  and adds blinking, wandering eyes and a talking jaw.
- **Distant trees:** pictures of each tree, rendered from 8 angles at load, shown on cards
  that turn to face you.
- **Fallback:** if a file is missing, that object falls back to its procedural version.

### People

There are 14 heads, 5 uniforms and 3 hats, all skinned to one 38-bone skeleton (fingers, jaw, eyes and
eyelids included), each with a thinner version for the distance. `scripts/people` builds them.
The bodies, faces, skin and hair start from MakeHuman's base mesh, targets and proxies, which are CC0,
as packaged in the npm package `ara3d-data` 1.4.0 (also CC0). The uniforms, gear and hats are made by
the scripts. To rebuild (needs numpy, scipy and Pillow), unpack that package and run:

```bash
python3 scripts/people/build.py <ara3d-data>/assets/ /tmp/people
node scripts/people/lod.mjs /tmp/people public/assets/characters
node scripts/far-gear.mjs   # light rifles and helmets for soldiers past ~18 m
```

![Before and after](docs/graphics/people-line-up.jpg)

## Voices

Every character has their own voice (`src/game/voices.js`), and every line in
`src/game/story.js` carries a delivery direction such as `groggy`, `panic`, `warm`,
`command` or `menace`. The lines are recorded in two stages:

1. **Voice samples:** Kokoro-82M (Apache-2.0) records a clean sample of each character's
   voice.
2. **Acted takes:** Chatterbox (Resemble AI, MIT) performs each line in that voice, with
   emotion intensity and pacing set by the line's delivery. It records several takes per
   line, Whisper transcribes them, and the script keeps the take that is word-accurate, a
   sensible length, and the most dynamic.

After that, the line gets its character's audio treatment: shouts, distant calls, a deeper
and grittier voice for the Kharzan, an echo for inner thoughts.

```bash
# one-time tools (big download: PyTorch + models from huggingface.co)
npm i --no-save kokoro-js@1.2.1
uv venv -p 3.11 .ttsenv && VIRTUAL_ENV=.ttsenv uv pip install chatterbox-tts==0.1.7

node scripts/generate-voices.mjs --json voicework/lines.json   # lines + delivery
node scripts/generate-voices.mjs --refs voicework/refs         # voice samples
.ttsenv/bin/python scripts/voices/chatterbox_takes.py voicework/lines.json voicework/refs voicework/raw
node scripts/generate-voices.mjs --from-raw voicework/raw      # effects -> public/assets/voice
```

To quickly redo everything with Kokoro alone, run `node scripts/generate-voices.mjs --force`.
Any line without a recording falls back to the browser's speech synthesis.

## Adding more 3D assets

See [ASSETS.md](ASSETS.md) for the list of models, animations and textures
that will replace the procedural stand-ins, and where to put them.

## Developer shortcuts

- `?q=low|medium|high` forces a quality preset.
- `?skip=ambush|path|fort|welcome|defend` jumps straight to a chapter section.
- `?autostart` skips the title screen.

## Project layout

```
src/
  core/    noise, audio synth, input, post-processing, helpers
  world/   terrain + road, sky/lighting, vegetation + grass, fort, physics/raycasts, VFX
  chars/   humanoid rig & animation, weapons, player controller, soldier AI
  game/    Game loop, camera rig, HUD, story/cutscene director
```

New chapters go in their own `src/game/chapterN.js`. List the chapter's save points in
`src/game/save.js`, call `this.save('beat')` at each one, and handle them in `Story.resume()`.
