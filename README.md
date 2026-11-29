# SOLPRISM

![make.fun · make-minecraft-01](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
![rank](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
![reward](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

**A twilight voxel sandbox where light is a building material.**

![make.fun · make-minecraft-01](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
![rank](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
![reward](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

Bounty page: <https://make.fun/bounty/make-minecraft-01>

![SOLPRISM title screen](screenshots/01-title.png)

## The twist

Every beam is real. A **Sun Pillar** casts a shaft into the canyon; a **Mirror** turns it,
a **Prism** splits it into cyan, amber and violet, and a **Resonator** turns the light it
catches into a walkable **hard-light bridge**. Light both spreads colour through the voxel
world and changes how you move through it: the shortest path to the Sky Beacon is often the
path you build out of beams.

The eclipse is coming. Find the **three spectrum receptors** on the Sky Beacon and feed each
one its own colour before the light dies. Mine **quartz** for shards that buy more time, craft
optics, and turn the canyon into one optical machine. If the eclipse wins, the run ends; press
`R` and the world is instantly rebuilt.

## Screenshots

| | |
|---|---|
| ![The cyan hard-light bridge over the canyon](screenshots/02-canyon-bridge.png) | ![A prism splitting light in the carved basalt cavern](screenshots/03-cavern-prism.png) |
| **The bridge** — a powered resonator spans the chasm in luminous cyan. | **The split** — a grounded prism throws gold, cyan and violet across the shrine. |
| ![The engineered Sky Beacon with all three spectrum rays locked in](screenshots/04-beacon-tower.png) | |
| **The beacon** — every relay stands on its pier, all three colours lock in, and the optical overlay reads the network. | |

## Play

```bash
node serve.ts          # serves game/ at http://localhost:8080
```

Open <http://localhost:8080> in desktop Chrome. No build step, no network requests, no
external assets: every texture and sound is generated in code.

### Controls

| Input | Action |
| --- | --- |
| `W A S D` | Move |
| Mouse | Look (click the canvas to lock the pointer) |
| `Space` | Jump / swim |
| `Shift` | Sprint |
| Left mouse | Mine (hold to break) |
| Right mouse | Place the selected block |
| `1`–`9` / mouse wheel | Select hotbar slot |
| `R` | Rotate the optic you are aiming at, or the next optic you place |
| `C` | Craft optics from quartz |
| `V` | Toggle the optical ray overlay |
| `Esc` | Pause |

`Enter` / click starts the run. `R` or `Enter` restarts instantly after a win or loss.
The pause menu has a **mouse sensitivity** slider (saved locally); look speed defaults to
0.0018 rad/px and ignores single-event pointer-lock spikes above 120 px.

Aim at a voxel to see a crisp gold face highlight and a translucent placement ghost. Optical
blocks show a direction arrow before you place them (mirrors show where falling sunlight would
bounce), and the selected block is held in a small viewmodel in the bottom-right.

## How it works

- **World**: a seeded 128 × 96 × 128 voxel canyon with terraced mesas, strata, a deep
  chasm, water, quartz and shard veins, an amethyst cavern, Sun Pillars and the Sky Beacon.
  Chunks are meshed with face culling, baked ambient occlusion, skylight and RGB light.
- **Optics**: axis-aligned ray marching through the voxel grid. Twelve mirror orientations,
  colour-cycling prisms, lenses, resonators, three-colour receivers and 3 × 9 hard-light
  bridge cells — all pure simulation code in `game/js/optics.js`.
- **Light**: the beams seed a six-neighbour BFS per colour channel, which is baked onto every
  vertex so the spectrum spills across stone instead of only glowing in mid-air.
- **Rendering**: WebGL2, additive volumetric beam quads with a bloom/tonemap post chain, a
  procedural twilight sky with stars, aurora and sun, and a 512 px code-painted texture atlas.
  Optical blocks carry faceted crystal cores, hard-light bridges draw an energy grid, and the
  held-block viewmodel, target highlight and placement ghost are rendered in the same pass.
- **Audio**: WebAudio wind, pad, stone crunches, spectrum chimes and a bridge chord.

## Verify the hand-in

```bash
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts
```

For the full automated playtest — boot and title click, all four movement axes, diagonal
movement and jumping, camera smoothing and spike clamping, the sensitivity slider, keys 1–9 and
the wheel, placement and mining, rotation and beam recalculation, the overlay toggle, crafting,
a walkable powered hard-light bridge, routing all three colours into the Beacon for the victory
screen and instant restart, plus an FPS sample — start the server and run:

```bash
node tools/playtest.mjs   # set CHROME=/path/to/chrome if it is not the cached Playwright build
```

The suite runs 37 assertions and exits non-zero on the first failed table row; it is kept out
of `game/` and only sees a small read-only/staging API when the page is opened with `?test=1`.

`main.ts` is deterministic and runs the real game code headlessly: it generates the world,
traces the optical network, bakes the light field, drops and walks a player through the AABB
collision, proves the resonator bridge (1 bridge, 27 hard-light cells) and proves that all
three beacon receptors can be lit in one network. Only after those checks pass does it copy
`game/` and `screenshots/` and write `out/dossier.json`.

## Layout

```
game/index.html          page shell, canvas, boot/error surface
game/js/main.js          boot, loop, input, mining/placing, eclipse, win/lose, shot staging
game/js/worldgen.js      deterministic canyon, cavern, vista and Sky Beacon
game/js/world.js         voxel storage, dirty chunks, DDA raycast, hard-light cells
game/js/optics.js        beams, mirrors, prisms, lenses, resonators, receivers, bridges
game/js/lighting.js      RGB BFS light field
game/js/mesher.js        face-culled chunk meshes with AO and light
game/js/renderer.js      WebGL2 terrain, sky, beams, bloom, UI gizmos
game/js/physics.js       gravity, swimming and axis-separated AABB collision
game/js/blocks.js        procedural texture atlas and hotbar icons
game/js/audio.js         procedural WebAudio
game/js/ui.js            HUD, hotbar, title/pause/end panels
game/js/shots.js         the four real screenshot scenes
main.ts                  headless check + dossier hand-in
```

Built with [Freebuff](https://freebuff.com) for make.fun's **Make Minecraft (with a twist!)**
bounty. Original code, art, names, world and sounds.

## License

MIT — see [LICENSE](LICENSE).
