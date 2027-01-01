# Vibe GP

[![Vibe GP: an orange open-wheel race car on the starting grid of a street circuit](public/og-image.jpg)](https://occupiedporcupine.github.io/vibe-gp/)

Vibe GP is a Formula 1-style racing game that runs in the browser. You drive a current-era open-wheel car round real circuits against a full grid of 22 cars (eleven teams of two), with tyre wear and pit stops, damage, flags and a safety car. It is built with [three.js](https://threejs.org/) using `WebGPURenderer` and node-based (TSL) materials. The tracks, the scenery and the liveries are built in code with procedural surface detail; the cars' bodies come from one CC BY model file (see [Credits](#credits)), with a code-built car behind `?car=code`.

**Play it at [occupiedporcupine.github.io/vibe-gp](https://occupiedporcupine.github.io/vibe-gp/).**

The project was started by Ben Houston ([bhouston/vibe-gp](https://github.com/bhouston/vibe-gp)) and is now developed in [OccupiedPorcupine/vibe-gp](https://github.com/OccupiedPorcupine/vibe-gp).

What is in it:

- **The grid**: all eleven 2026 teams, each with its own livery, garage and pit box. Pick a car on the menu; your car starts at the back of the grid.
- **A car model with real behaviour**: four tyres on a Pacejka tyre model with temperature, wear and three compounds, aerodynamic load and drag, an 8-speed gearbox, brake temperature, fuel burn and part-by-part damage. See [Driving physics](#driving-physics) and [Damage](#damage).
- **AI opponents** that drive the same physics, pass, defend, pit for tyres and make mistakes, at four difficulty levels. See [AI opponents](#ai-opponents).
- **Race control**: yellow flags, a safety car and standing starts.
- **Cameras and tools**: chase, far, T-cam, driver and TV views, a free camera with an incident monitor and replays, and a director mode that shows every car's onboard view.

## Running

You need [Node.js](https://nodejs.org/) and [pnpm](https://pnpm.io/) (the repository has a `pnpm-lock.yaml`; `npm install` also works, without the lock file).

```sh
pnpm install
pnpm dev        # dev server (Vite) at http://localhost:5173
pnpm build      # production build into dist/
pnpm preview    # serve dist/ at http://localhost:4173
```

Open the dev server and pick a circuit. A browser with WebGPU support is recommended; three.js falls back to WebGL2 otherwise. For a plain static build, as the GitHub Pages workflow does (`.github/workflows/pages.yml`), run `GITHUB_PAGES=1 pnpm exec vite build --base=/vibe-gp/`. `pnpm run deploy` runs `cf deploy`, the Cloudflare deployment the original site uses.

### URL parameters

Add these to the address (`http://localhost:5173/?track=monaco&ai=3`). The race options override the matching setting for that page load only.

| Parameter | Effect |
| --- | --- |
| `track=<id>` | Start on that circuit (the ids are in [Circuits](#circuits)) |
| `team=<id>` | Drive that team's car: `mclaren`, `mercedes`, `redbull`, `ferrari`, `williams`, `racingbulls`, `astonmartin`, `haas`, `audi`, `alpine` or `cadillac` |
| `ai=<0-21>` | Number of AI opponents (0 for none, 21 for the full grid, whatever the device); which teams is `pick` if given, else the *Which teams* setting (spread by default) |
| `pick=first\|spread\|random` | With less than the full grid, which cars: the first n (the front of the field), spread evenly through the field, or random. The *Which teams* setting is spread by default |
| `laps=<n>` | Race length in laps, as given (the *Race length* setting is scaled on very long circuits) |
| `difficulty=easy\|normal\|hard\|expert` | AI difficulty |
| `chaos=<0-100>` | AI chaos |
| `line=old` | the AI's old racing line (and its profiles) instead of the minimum-curvature one (#206) |
| `resets=0` | No-resets mode: crashed AI cars are not put back on the track |
| `quality=full\|mobile` | Force the full or the light scene (see [Quality and settings](#quality-and-settings)) |
| `webgl=1` | Force the WebGL2 backend instead of WebGPU |
| `depth=classic` | Use an ordinary depth buffer instead of reversed-Z |
| `perf=1` | Performance overlay and report ([docs/performance.md](docs/performance.md)) |
| `post=0` | Turn off the post-processing pipeline (High quality only) |
| `aa=smaa\|msaa` | Anti-aliasing for post-processing instead of the default TRAA |
| `bloom=0` | Turn off bloom |
| `workers=0` | Build the terrain on the main thread, not in workers |
| `nowarm=1`, `compileyield=<ms>` | Debug switches for the loading screen's shader compile |

`studio.html?team=<id>&view=grid|detail|side|front|rear|top|three|threeRear|nose|pod|tail|corner|...` shows one car on a grid of fixed views (`detail`: nine close-ups of the wing, sidepod, corners, cooling outlet and halo; the view list is at the top of `src/studio.js`), for comparing the model against photos (a dev tool). More switches: `ai=1` (built as an AI car) with `lod=0..2`, `quality=mobile` (the Low build), `aero=1` (active aero opened), `explode=0.4` (the parts spread apart), `damage=1` (a damaged car and its broken-off parts) and `boxes=1` (the collision boxes and damage points). `node scripts/car-shot.mjs <teams> [outDir] --webgl [--view=...] [--q=ai=1,lod=1]` screenshots it headless and prints the car's meshes and triangles.

## Circuits

The menu has a test oval and twenty-nine real circuits. Each real circuit is built from OpenStreetMap's centreline and pit lane, with its real height profile. The list below is what `src/tracks/index.js` registers; add a row when you add a circuit.

On the circuit-select screen the circuits sit in a strip along the bottom third: scroll it with the mouse wheel, swipe or drag it, or use the arrow keys (Home and End for the ends, 1-9 to jump). The card in the middle is the one picked, and the picture and details above (lap length, elevation change, the named corners, your best lap) follow it. Enter, GO, or a second click on the picked card starts the race; Backspace or Esc goes back to the cars. The pictures are in `public/previews/` (see [Adding a track](#adding-a-track)).

| `track=` id | Circuit | Country | Lap | Notes |
| --- | --- | --- | --- | --- |
| `oval` | Test Oval | | 1.3 km | Testing ground |
| `bahrain` | Bahrain International Circuit | Bahrain | 5.4 km | Night race, desert |
| `jeddah` | Jeddah Corniche Circuit | Saudi Arabia | 6.2 km | Night race |
| `albertpark` | Albert Park | Australia | 5.3 km | Park roads around the lake |
| `shanghai` | Shanghai International Circuit | China | 5.4 km | 1.2 km back straight, T14 hairpin |
| `redbullring` | Red Bull Ring | Austria | 4.3 km | 63 m of climb, T1 to the T3 hairpin |
| `lusail` | Lusail International Circuit | Qatar | 5.4 km | night race, 1.1 km start straight |
| `portimao` | Algarve International Circuit | Portugal | 4.7 km | 29 m of crests and dips, blind climbs |
| `istanbul` | Istanbul Park | Turkey | 5.3 km | 40 m of elevation, the four-apex Turn 8 |
| `suzuka` | Suzuka | Japan | 5.8 km | Figure of eight, crossing over itself |
| `montreal` | Circuit Gilles Villeneuve | Canada | 4.4 km | |
| `miami` | Miami International Autodrome | United States | 5.4 km | Around Hard Rock Stadium |
| `monaco` | Circuit de Monaco | Monaco | 3.3 km | Tunnel |
| `barcelona` | Circuit de Barcelona-Catalunya | Spain | 4.7 km | |
| `silverstone` | Silverstone | United Kingdom | 5.9 km | Black/white kerbs |
| `spa` | Spa-Francorchamps | Belgium | 7.0 km | |
| `hungaroring` | Hungaroring | Hungary | 4.4 km | |
| `zandvoort` | Zandvoort | Netherlands | 4.3 km | |
| `monza` | Monza | Italy | 5.8 km | Under the old banking |
| `baku` | Baku City Circuit | Azerbaijan | 5.9 km | Street circuit, the castle section |
| `singapore` | Marina Bay | Singapore | 4.9 km | Night race, tunnels |
| `cota` | Circuit of the Americas | United States | 5.5 km | The climb to T1 |
| `mexico` | Autódromo Hermanos Rodríguez | Mexico | 4.3 km | Through the Foro Sol stadium, 2,240 m up |
| `interlagos` | Interlagos | Brazil | 4.3 km | |
| `lasvegas` | Las Vegas Strip Circuit | United States | 6.2 km | Night race |
| `yasmarina` | Yas Marina | United Arab Emirates | 5.3 km | Night race |
| `imola` | Imola | Italy | 4.9 km | |
| `sepang` | Sepang International Circuit | Malaysia | 5.5 km | |
| `nurburgring` | Nürburgring | Germany | 5.1 km | GP-Strecke |
| `nordschleife` | Nürburgring Nordschleife | Germany | 25.4 km | 24h layout |

Every circuit has a pit lane with a garage and pit box for each team. The lane's white lines (its track side, and the fast lane's edge) are paint that starts where it clears the track's asphalt, so the entry and exit lines run off the track's own edge line instead of across the racing surface; the speed-limit lines cross the lane at its start and end.

Twenty-three circuits have their real track width, varying along the lap: Albert Park, Bahrain, Baku, Barcelona, Circuit of the Americas, Hungaroring, Imola, Interlagos, Jeddah, Las Vegas, Miami, Monaco, Montreal, Monza, the Nordschleife, the Nürburgring Grand-Prix-Strecke, Sepang, Silverstone, Singapore, Spa-Francorchamps, Suzuka, Yas Marina and Zandvoort. Most were measured off aerial imagery, and the narrowest stretches were checked against the FIA's minimum widths for licensed circuits. The road runs from 7.5 m at Baku's castle section to 28.5 m at COTA's Turn 1. The other circuits have one width for the whole lap.

The Nordschleife's 24h layout is the GP-Strecke without the Mercedes-Arena plus the 20.8 km Nordschleife: 14 m on the GP-Strecke and 7–12 m on the Nordschleife (from OpenStreetMap's width tags), Armco close to the road almost everywhere, and the Karussell banked. On a lap over 10 km the *Race length* setting counts laps of a ~5 km circuit (1-4 laps of the Nordschleife).

Suzuka's figure of eight crosses over itself: the back straight runs over the section after Degner on a bridge. Sections more than 4 m apart in height don't squeeze each other's walls or collide with each other's barriers, and a concrete deck carries the upper road.

## Controls

| Key | Action |
| --- | --- |
| W / ↑ | Throttle |
| S / ↓ | Brake / reverse |
| A D / ← → | Steer |
| V | Free camera, flying like creative mode in Minecraft: WASD move across the ground in the direction you face (looking up or down doesn't make it climb or dive), Space (or E) up, Shift (or Q) down, double-tap W to sprint, arrows or a mouse drag to look around, the mouse wheel for a slower or faster flying speed. While it's on, your car drives itself on the AI's line. V or C goes back |
| Click a car in the timing tower (in free cam) | Watch that car: the camera views (C) ride on it, including its driver view with its own steering wheel and dash, and the HUD and engine sound follow it. [ and ] step to the car ahead or behind; clicking YOU or pressing V goes back |
| B (free cam) | Replay the last crash or spin in the incident monitor. In free cam a monitor pops up whenever a car crashes, spins, makes contact or goes into the gravel, with a camera near that car. Once it has sorted itself out the monitor rewinds and replays the incident in slow motion from a couple of seconds before. A retirement replays the crash that caused it. Click the monitor to watch that car |
| M | Director mode: the game's view becomes a broadcast director's monitor wall. The main view follows one car (the leader to start with, and your own car drives itself), with the camera views (C) and G to take its wheel as when watching. Down the left is a column of small onboard monitors, one per car in race order, from the camera on its airbox, with position and speed (or PIT / OUT). The running order (the timing tower) moves to the right under the minimap, and the highlights (the incident monitor's crashes, spins and replays) sit in the bottom right corner. A label at the top names the car in the main view. Click a monitor, the highlight or a name in the tower to put that car in the main view. The small monitors take turns, two redrawn a frame. M again goes back to your car
| G (watching a car) | Take the wheel of the car you're watching: you drive it with your own assists while your car drives itself. 1-3 and F set its next pit stop, R puts it back on the track, and G hands it back to its AI driver, which carries on from where you left it |
| C | Cycle camera (chase, far, T-cam, driver, TV); the side mirrors work in every view. The driver view sits at the driver's eyes, behind the halo's slim centre pillar, wide enough to show both mirrors and widening further with speed, over a steering wheel in the driver's gloved hands that turns with the car and has shift lights and a dash (speed, gear, position, lap, assists and tyre life) |
| F | Change the front wing at the next pit stop (on / off; also on the HUD) |
| N | Cycle the minimap's view: *zoomed* (centred on your car and turning with it like a satnav, the next corner's name and distance on top, zooming out with speed), *tilted* (the same, tilted back in 2.5D) or *full* (the whole track, north up). Also in Settings → Display → HUD; saved |
| O | Show the cars' collision boxes (debug): solid parts cyan, wings orange, wheels yellow; a box that touches another car flashes red. Also in Settings → Display → Debug, for touch screens; off each time the game loads |
| R | Restart the race from the grid |
| Esc / P | Pause menu: resume, restart the race, settings, or change car or circuit. The race also pauses when the window loses focus |

On a phone or tablet the game shows touch controls (steering pad, gas, brake, menu, camera, reset); phones play in landscape. Tyre and front wing choices are keyboard or desktop HUD only.

## Quality and settings

Touch devices also get a lighter scene (`src/quality.js`): no crowd, half the trees, no mirror views, smaller shadows and lighter sponsor decal textures. Settings > Display > Graphics > **Quality** picks it on any device:
- *Auto* (the default): the full scene, scaled down step by step while frames stutter. Once a second it looks at the slowest tenth of that second's frames: if they take over 1.3× the display's frame time (21.7 ms at 60 Hz) three seconds running, it takes one step down a ladder, cheapest visible change first: each mirror redrawn at 15 Hz instead of 30 (at 60 fps; the two take turns), 85% resolution, a 1024 shadow map, 70% resolution, no mirrors (dark glass), the incident monitor and director tiles at half rate, then AI cars' small parts dropped nearer the camera. The display's frame time is measured during the first 20 s on track (the median of the fastest quarter of frames, snapped to a common refresh rate), so a device held to 30 fps (a 30 Hz screen, a battery saver or Low Power Mode) is judged at 30 Hz and isn't scaled down for its cap; a faster screen is still judged at 60 Hz. When it reads slower than 60 Hz, the game drops to the lowest resolution for 2 s once (a brief soft picture) to tell a cap from a device too slow to reach 60: if frames then come faster, it's judged at 60 Hz and scaled down as usual. It waits those 20 s on track before judging (shaders and textures still loading), 5 s after a step, and 3 s after a pause, a menu, a hidden tab, a long hitch or the phone held upright. It never steps back up until the next track is loaded, and says GRAPHICS SCALED DOWN at most once a minute. No step recompiles a shader.
- *High*: the full scene at the screen's own resolution (up to 2×), never lowered.
- *Low*: the light scene at 1× resolution, still scaling down as Auto does (down to 50%), with 10 AI cars (11 on the grid) on a desktop; the 22-car grid needs Auto or High. On Suzuka with 11 cars it draws about 1.7 million triangles a frame instead of 5.9 million.

Changing it reloads the game. Add `?quality=full` or `?quality=mobile` to the URL to force either scene.

Add `?perf=1` to the URL for a performance overlay (frame times, render CPU, draw calls, triangles) and a report on `window.__perfReport`. See [docs/performance.md](docs/performance.md).

The renderer uses a reversed-Z depth buffer: a float depth buffer that keeps its precision in the distance, so flat ground layers a few millimetres apart don't z-fight even kilometres away. It works on WebGPU, and on WebGL2 where the browser has `EXT_clip_control`. Without that extension, three.js falls back to an ordinary depth buffer, and the ground layers are then pushed apart with polygon offset as well (`layered()` in src/materials.js). Settings > Display shows which backend and depth mode are in use. To compare, add `?depth=classic` for the ordinary depth buffer, or `?webgl=1` to force the WebGL2 backend.

The gear in the top-right corner opens **Settings**: traction control (traction, stability & steering assists), ABS, damage on / off (off also repairs the car), music and sound effects. Settings are saved between sessions.

## Developing

### Checks and benchmarks

Everything below runs from the repository root. The headless scripts run the real physics and AI in Node with no browser. `collision-check`, `grid-check`, `lap-check`, `sc-check`, `sector-check` and `track-hash` exit 1 when a check fails. `scripts/` also holds the importers and data fetchers (`import-track.mjs`, `fetch-*.mjs`, `ai-learn.mjs`, `tyre-work.mjs`, `track-cards.mjs`); each starts with a comment saying what it does.

| Command | What it checks |
| --- | --- |
| `node scripts/ai-check.mjs <track> [laps] [opponents] [easy\|normal\|hard\|expert]` | A whole race with every car driven by the AI: best laps, wall and car contacts, time off track, respawns, pit stops, flags. `NORESETS=1`, `SEED=<n>`, `CHAOS=0..1` and `SC=0` change the race; `JSON=1` also prints every metric |
| `node scripts/ai-compare.mjs [--level hard] [--tracks spa,monaco] [--seeds 12]` | Many seeds and tracks of `ai-check`, this tree against `fork/main` run back to back, with a 95% interval per metric and a verdict (outside the noise or not). `ai-compare.mjs run --out f.json` only runs this tree; `--baseline f.json` compares against a stored run (`ai-baseline/`, see its README) |
| `node scripts/ai-scenarios.mjs [track ...] [--level hard] [--compare]` | Scripted two-car overtaking trials (braking zone, straight, corner) and how often they end in a clean pass, contact or a car off |
| `node scripts/collision-check.mjs` | The car-box geometry and scripted crashes: walls, car-to-car contact, launches, landings |
| `node scripts/grid-check.mjs [track] [seed] [seconds]` | A player who sits on the grid doesn't cause a yellow or a safety car |
| `node scripts/lap-check.mjs [track ...]` | Lap counting from the grid to the flag, on a track whose grid starts ahead of the timing line and on one that doesn't: crossings, the flag, the finish order and no part lap timed. Exits 1 on a failure |
| `node scripts/sc-check.mjs [track] [seed]` | A stopped car brings the safety car out, the field queues behind it, and racing resumes |
| `node scripts/sector-check.mjs [track ...]` | Sector timing adds up to the lap time, for AI races with a clock on every car |
| `node scripts/track-check.mjs <track> [outDir]` | A track definition: lap length, tightest corner, sections too close together, an autopilot lap and a pit-lane lap. Writes an SVG map to `track-check/<track>.svg` |
| `node scripts/physics-report.mjs` | The car's numbers (acceleration, braking, cornering) and the AI's lap times, to compare before and after a physics change |
| `node scripts/ideal-lap.mjs [--track id,...] [--centre]` | The ideal lap of the game's own car on each circuit's racing line (a point-mass sim: the car's grip, aero, power and brake limits), next to the real pole; `physics-report` uses it to show how far the AI drives under the car's limit |
| `node scripts/perf-bench.mjs [track ...]` | Frame time, draw calls and triangles of the running game, for each graphics setting ([docs/performance.md](docs/performance.md)) |
| `node scripts/load-bench.mjs [track ...]` | Where a track's loading time goes, cold and warm |
| `node scripts/track-hash.mjs [track ...]` | A track builds identically with and without the terrain workers. Exits 1 on any difference |

There are more focused checks in `scripts/` (`restart-check`, `yellow-check`, `launch-check`, `debris-check`, `furniture-check`, `boards-check`, `giveback-check`, `road-pit-check`, `brake-check`, `vlim-check`, `carshape-check`, `asset-check`); each documents itself in its first lines.

`perf-bench`, `load-bench` and `track-hash` drive a real Chrome. Start a dev server first (`pnpm dev`; they use port 5173 unless `PORT=` or `URL=` says otherwise) and have [playwright-core](https://www.npmjs.com/package/playwright-core) installed somewhere: `PLAYWRIGHT_FROM` is the `node_modules` directory it is loaded from, and `CHROME` is the Chrome executable (the default is the macOS path). Their defaults are set for one developer's machine, so set both. They open a visible window and want a quiet machine, since they measure timing.

### Project layout

- `src/geometry.js`: hand-built geometry helpers (rings, walls, boxes, lofts, tubes, wheels)
- `src/materials.js`: TSL node materials and the sky
- `src/tracks/*.js`: track definitions (centreline control points in metres, start line first, in racing direction); most are generated by `scripts/import-track.mjs`
- `scripts/circuits.mjs`: the real circuits' import settings (OSM relation, official length, direction, kerb colours, scenery, elevation source and calibration)
- `src/trackPath.js`: centreline sampling, kerbs, wall clearance and nearest-point queries
- `src/track.js`: builds the road, kerbs, walls, gantry and grid for any track definition
- `src/barriers.js`: concrete walls with sponsor boards, tyre barriers (conveyor-belt facing) on the outside of corners, and leaning catch fences
- `src/grandstands.js`, `src/sceneryAssets.js`, `src/crowdAtlas.js`, `tools/scenery-asset/crowd/`, `public/scenery/crowd-*.webp`: picks grandstand sites (opposite the pits and around the tightest corners, clear of the circuit) and builds stepped, roofed stands with a crowd of impostors: one quad per spectator, turned to face the camera, showing a rendered person from an atlas (24 people from 4 angles, mirrored for the other side; mostly seated, some cheering or standing), with the shirt and trousers tinted per spectator. `tools/scenery-asset/crowd/build.mjs` rebuilds the atlas (headless Blender with MPFB and MakeHuman's CC0 assets, which it downloads by pinned URL and checksum; cwebp). The stands' structure is code too (steel trusses and purlins under the roof, a front railing, half steps and handrails in the aisles, stair towers at the back); on High the roof sheets are corrugated and the concrete brushed, from two CC0 textures (`tools/scenery-asset/stands/build.mjs`; `scripts/scenery-asset-check.mjs` checks every file in `public/scenery/`)
- `src/night.js`: night races (`night` in a track definition): floodlight towers with lamp halos, a floodlit-area mask that leaves the land beyond the circuit dark, and a pool of point lights that follows the camera between the nearest towers
- `src/ads.js`: the canvas atlas of made-up trackside sponsor boards
- `src/furniturePlan.js`, `src/furniture.js`, `src/boards.js`: the trackside furniture, placed from the AI's speed plan. Braking-distance boards (300, 200, 100, 50 m) stand on the outside of the approach to each big stop, beside the track on the verge or run-off a few metres past the kerb, or on top of the barrier where the wall is right at the kerb (street circuits). A car that runs into one breaks it: it loses a little speed but takes no damage, the board's face and posts fly off as debris, and it stays down until the race is restarted. Each named corner also has a turn board on its outside at the apex or just past it (the turn number where the name gives one, and the name), placed and broken the same way, and so are the pit-entry warning boards (PIT 300, 200 and 100 m before the lane leaves the track, on its side). Marshal posts and the pit-lane signs stand behind the barriers; the sector and timing-line markers (S1 and S2 at the sector clock's split points, and a chequered TIMING LINE sign at the line) are big boards, up to twice a braking board's size, beside the track like the braking boards (on the run-off, or on the barrier), on the pit wall's side and as near their line as there's room (within 45 m); none of those is physical (only the braking and turn boards break); each post has a fire-extinguisher post a few metres along and every third one a medical point (a white shelter with a green cross); each post's LED panel shows yellow when its sector has a yellow out, and SC under the safety car. Everything is one merged mesh per circuit
- `src/car.js`, `src/carBody.js`: the car model, a 2026-regulation car assembled from separate parts (`car.parts`: survival cell, halo, nose, front wing halves with their active-aero flaps and endplates, sidepods, radiators, engine cover, power unit, gearbox, rear wing, floor edges, diffuser, mirrors, suspension corners, wheels), each a group with its pivot at its mounting point so damage can bend, detach or throw it; each part that can break off has a fixed debris box (`DEBRIS_BOXES`), so the art doesn't change the races; wishbones that follow the wheels as the body moves; working mirrors, levels of detail for the AI cars
- `src/carAsset.js`, `tools/car-asset/`, `public/models/car-2026.glb`: the car body from a model file (#364), the default (`?car=code` brings back the code-built car). Each car keeps its code-built body until the file has loaded (and for good if it fails to), then swaps each part's meshes for the file's, so pivots, damage, debris, active aero and the wheels stay the code's. `tools/car-asset/build.mjs <source .blend>` rebuilds the file (Blender, then gltfpack with quantized geometry and no decoders); `scripts/asset-check.mjs` checks it
- `src/freecam.js`: the free camera (V)
- `src/director.js`: director mode (M): every car's onboard monitor down the left of the view, with the main view and the highlights
- `src/incidents.js`: the incident monitor in free cam: spotting crashes and spins, the picture-in-picture view and replays from the last 60 s of recorded car poses
- `src/wheel.js`, `src/wheelLayout.js`, `src/armReach.js`, `tools/cockpit-asset/`, `public/models/cockpit.glb`, `public/models/hands-*.webp`: the player's steering wheel and the driver's gloved arms for the driver view. The wheel (sculpted rubber grips, a raised display bezel, buttons, rotaries and paddles, no branding) is modelled to `wheelLayout.js`, its printed face and its dash display (shift lights, speed, gear, position, lap, assists and tyre life) are canvas textures drawn in the game. The arms are one skinned mesh made with MPFB from MakeHuman's CC0 body, posed on the grips, in race gloves and the suit's sleeves: the gloves' finger panels, seams and stitching, padded knuckles and back panel, suede palm with silicone grip dots and fingertips, gauntlet and wrist strap (with a small plain chevron mark) and the suit's ribbed knit cuff are baked into a 1K colour and normal map; the sleeves and the straps take the team's colour, the stitching and trim its accent. The wheel turns 4× the front wheels' steer, eased towards about 105° at full lock; `armReach.js` works out each arm's pose through the turn so the forearm rises from the bottom edge of the view and the wrist stays as straight as it can. `tools/cockpit-asset/build.mjs` rebuilds the model and textures (headless Blender with MPFB, which it downloads by pinned URL and checksum; gltfpack; cwebp), and `scripts/cockpit-asset-check.mjs` checks the files
- `src/carGeometry.js`: car-specific geometry builders (smooth lofts through the shape tables, NACA aerofoils, bevelled plates, swept tubes, rounded boxes, slick tyres)
- `src/teams.js`: the full 2026 grid (11 teams, ordered by the 2025 constructors' standings, which is also the garage order): liveries in procedural TSL paint, race numbers and sponsor layouts
- `src/logos.js`: hand-drawn vector stand-ins for the team and sponsor logos (brand colours or single-colour ink)
- `src/decals.js`: packs each body part's logos into one canvas atlas and projects them onto the bodywork (side, rear and top-down)
- `src/physics.js`: four-wheel vehicle model (aero, load transfer, wheel spin, assists) and tuning parameters
- `src/tyres.js`: tyre model and surface table (asphalt, kerb, grass)
- `src/damage.js`: collision damage to every part of the car (wings, floor, sidepods, mirrors, suspension, tyres, engine)
- `src/perf.js`: the `?perf=1` overlay and report (docs/performance.md)
- `src/camera.js`, `src/driverCam.js`, `src/race.js`, `src/hud.js`, `src/input.js`: cameras (the driver view's eye and field of view in `driverCam.js`, shared with the car shots), lap timing, HUD, keyboard input
- `src/main.js`: the game loop, the menu (the circuit-select screen's card strip and pictures are `TrackCarousel`) and the glue between everything else; `src/loading.js` is the loading screen every track load shares
- `src/ai.js`: the AI drivers, the racing line, the difficulty levels, and the `Race` that runs a whole field (also used headless by the check scripts); `src/lineSolve.js` solves the minimum-curvature racing line; `src/tracks/aipaceMc.js` holds each circuit's learned speed profile (`aipace.js`: the old line's)
- `src/flags.js`, `src/safetyCar.js`, `src/safetyCarView.js`, `src/gtCar.js`: yellow flags, the safety car's behaviour, and its on-screen body
- `src/pitStop.js`, `src/pitCrew.js`, `src/pitBoxes.js`, `src/boxMarker.js`: pit stops in the player's own box, the crews, and the garage fronts and box markings
- `src/sectors.js`: the three timed sectors per lap
- `src/debris.js`, `src/marshals.js`: parts that break off in a crash (and the pieces of a broken braking board), and the crane that removes a retired car
- `src/terrain.js`, `src/terrainCore.js`, `src/terrainJobs.js`, `src/terrainWorker.js`, `src/land.js`, `src/cityscape.js`, `src/horizon.js`, `src/runoffPlan.js`: the ground, trees, land cover, city blocks, skyline and run-off around a circuit (the terrain's heavy part runs in a Web Worker)
- `src/landmarks.js`, `src/tracks/landmarks/<id>.js`, `scripts/landmark-check.mjs`: a circuit's recognisable buildings (#188), hand-written per circuit from OpenStreetMap outlines and heights, each item with its `src`: Monaco (Casino, Hôtel de Paris, Fairmont, the Rock and Palace, yachts), Jeddah (the unfinished Diamond Tower, the Sail Tower and the marina yachts), Suzuka (the Circuit Wheel), Singapore (the Flyer), Las Vegas (the Sphere, the Eiffel Tower replica, the High Roller, Wynn, the Campanile, the Bellagio fountain jets and the Stratosphere), Baku (the Flame Towers and the Maiden Tower) and Yas Marina (the hotel's two wings and podium, and its link bridge over the track at about 4440 m, 9 m clear). Item kinds: `footprint`, `tower`, `dome`, `rock`, `yachts`, `crane`, `block` (any outline, optionally with a High-only steel diagrid `shell`) and `wheel` (a Ferris wheel: two rim rings, spokes, hanging cabins, rim LEDs on High), `loft` (an outline tapering as it rises, windowed), `jets` (static, semi-transparent fountain arcs, lit at night, High only), `spire` (a lathe needle tower, kept on Low with a cheaper profile), `sphere` (an LED skin in an abstract colour sweep, lit at night), `lattice` (a braced four-legged tower with lit decks) and `link` (a block over the road: the only thing allowed there, with its underside at least `LINK_CLEAR` = 6 m above it). `landmark-check` fails on anything in the road, run-off, barriers or pit lane, and tests that no other kind can use the link's exemption.
- `src/staticScene.js`, `src/post.js`, `src/quality.js`: merged static meshes, the post-processing pipeline, and the graphics quality profiles
- `src/settings.js`, `src/pause.js`, `src/touch.js`: the Settings popup, the pause menu and the touch controls
- `src/sound.js`, `src/music.js`, `src/engineProfile.js`: synthesised sound effects, music and the engine's spectrum (no sample files)
- `src/carShape.js`, `src/shapeOverlay.js`: the cars' collision boxes and their debug overlay
- `src/studio.js` (`studio.html`): the car studio

### Adding a track

After adding or changing a track, run `pnpm cards` to regenerate its menu card (`src/tracks/cards.js`), then `pnpm previews <id>` for its picture on the circuit-select screen (`public/previews/<id>.jpg`). The preview script (`scripts/track-previews.mjs`) starts its own dev server, loads the circuit with a full grid in headless Chrome (WebGL, through playwright-core: see `PLAYWRIGHT_FROM` and `CHROME` below), holds the start lights and saves a 1280×720 JPEG, about 50-110 KB, from high over the back of the grid, looking up the start straight at the pits and grandstands. Night circuits come out at night. Its `SPOTS` table overrides the view per circuit (a named corner, or another stretch): `SPOT='{"corner":"Eau Rouge","side":1}' OUT=/tmp/try node scripts/track-previews.mjs spa` tries one out. A circuit without a picture shows its outline instead.

Real circuits: add an entry to `scripts/circuits.mjs`, register the id in `src/tracks/index.js`, then

```sh
node scripts/import-track.mjs <id>     # centreline, pit lane, start line and corner names from OpenStreetMap
node scripts/fetch-elevation.mjs <id>  # real height profile (DEM or LiDAR), calibrated to published figures
```

The importer joins the circuit's raceway ways (and, for street circuits, its OSM relation's roads) into a graph and takes the lap as the cycle closest to the official length; `via` / `avoid` points pick between layouts of similar length. Direction comes from the raceway ways' oneway tags, the start line from the `raceway=finish` node where mapped. That is the timing line: laps, sectors and the chequered flag go from it. Some circuits start the race from a line of their own further up the straight (Silverstone, Mexico City, Las Vegas, Singapore): `grid: [lat, lon]` in the circuit's entry gives the track a `gridAt` (lap metres past the timing line), and the grid boxes, a white start line and the start gantry go there. The grid is built back from its start line, pole 11 m behind it and 8 m a slot; the front of such a grid sits ahead of the timing line, so lap 1 is the shorter run from the grid to the line, as in real F1, and the race is that much shorter than its laps. A track's `scenery` sets tree cover, conifers, palms, desert or dune ground, and city blocks around street circuits.

Made-up tracks: create `src/tracks/<id>.js` (see `oval.js` for the format) and register it in `src/tracks/index.js`.

Then check it:

```sh
node scripts/track-check.mjs <id>
```

This prints the lap length, the tightest corner, any sections that are too close together, and an autopilot lap time. It also writes an SVG map to `track-check/<id>.svg`.

A track can have a pit lane: add `pitlane: { points: [...] }` with the lane's centreline in the same map coordinates, in the driving direction, from where it leaves the track to where it rejoins. The real circuits use the pit lane ways from OpenStreetMap, registered onto the track's centreline. The game builds the pit wall, merges, outer wall, garages and the 80 km/h speed-limit zone from that line. Where the real lane runs well away from the track (Monaco's sits midway between the start straight and the Swimming Pool), `hug: true` (`pitHug` in `scripts/circuits.mjs`) rebuilds it alongside the track, a pit wall's width off, keeping the real entry and exit, so the garages behind it stay clear of the other road. `track-check` reports a garage block that stands on any part of the track. `track-check` then drives a lap through the lane and reports the drive-through time loss, and also writes `track-check/<id>-pit.svg`.

Each team has its own garage and pit box, in `TEAMS` order from the pit entry (`teamGarage` in `src/teams.js`); spare garages have their shutters down. The box is painted on the working lane in team colours with a stop line for the front axle (`src/pitBoxes.js`). Pull into your team's box and stop on the marks: the crew holds the car and fits fresh tyres, and the stop takes longer the further you are off the marks (`src/pitStop.js`). The HUD counts down the distance to your box, and the minimap marks it. `track-check` also drives into every team's box, stops there and drives out.

## AI opponents

By default you race a full grid of 22 cars over 5 laps: the other ten teams' two cars and your own teammate (10 opponents on Low graphics, 5 on phones and tablets). The *AI opponents* setting picks the field: Off, 3, 5, 10 or Full grid, held to the device's cap, and *Which teams* says which cars race when it is less than the full grid (spread through the field by default, random, or the top teams). Changing either restarts the race. You start from the back of the grid (`src/ai.js`). The AI cars drive the same physics as yours:

- **Racing line**: the minimum-curvature line inside the asphalt and clear of any walls that squeeze into it: the lateral offsets that minimise the total squared curvature of the path (a quadratic, solved coarse to fine in `src/lineSolve.js` in a few tens of milliseconds a circuit, with a small smoothing term so a chicane isn't crossed as one diagonal). It goes out-in-out: out to the far edge before a corner, to the apex, and out again on the exit. (Until #206 the line was found by smoothing each offset towards the midpoint of its neighbours 12 m either side, which stops measuring curvature in a tight corner and left the line on the apex side right through it and the straight after; `?line=old` still gives it, with its own profiles in `src/tracks/aipace.js`.)
- **Speed profile**: corner speeds start from the tyre grip summary in `PARAMS`, and braking zones are worked backwards using the grip there is at each speed (with downforce, about three times as much at 300 km/h as at walking pace). Each circuit's profile is then learned (`src/tracks/aipaceMc.js`, made by `node scripts/ai-learn.mjs`; `OLDLINE=1` makes the old line's `aipace.js`). A lone AI car runs a standing start and a flying lap at 102% pace again and again. Every 20 m segment where it got to its target speed without sliding is raised; a segment where it left the track, touched a wall or ran wide is lowered, with the way into it. A segment never goes back above just under where it caused trouble. The quickest clean stint is kept, so the profile sits close to the car's limit while even the quickest AI keeps a margin. Regenerate it after changing the car physics or a track.
- **Driving**: pure pursuit on that line, holding the profile speed scaled by the team's pace, with a slow random wobble so they don't drive like a train. Off the racing line (passing, giving room) a corner is tighter, so the car slows by about what the smaller radius costs.
- **Difficulty**: the leading team's share of the profile, how much each team down the 2025 constructors' order gives away, and how quickly they react to the start lights. Easy 86%, Normal 88.5%, Hard 95%, Expert 98% (with McLaren at 98% and Cadillac at 95.5%, reacting in 0.10–0.22 s).
- **Traffic**: each car looks further up the road the faster it goes. It follows a car ahead by the speed that car is about to slow to (its braking already, and the next corner), keeping 7 m plus 0.15 s, with more room around your car. If it's about to hit one anyway, it brakes as hard as it can. It pulls out to pass on the side with more room (never across a car alongside), and keeps a car's width from a car next to it. For the first seconds after the start everyone holds their grid lane, with no dives for gaps. A car in trouble (getting going again, off the track, crawling) keeps to the side it's on while faster cars come past. A car stuck, facing backwards or wrecked (broken suspension, dead engine) is put back on the line behind where it was, repaired, unless *No resets* is on (below).
- **Narrow roads**: on a road narrower than 14 m, a car with another car alongside takes the corners more carefully, since a slide there has a neighbour to hit. On its own it uses the road's full width.
- **Contact**: cars are three circles along their length; overlaps are pushed apart, the closing speed is shared, off-centre hits spin the car, and (with damage on) both cars are damaged.
- **Driving styles**: every race deals each AI driver a style. *Aggressive* drivers brake later, carry more speed into corners, follow closer and dive for gaps, and push on regardless of tyre wear. *Smooth* ones brake earlier, leave more room and look after their tyres. *Rookies* are erratic. *Balanced* sits in the middle. Each style also gets a mistake rate: now and then a driver misses a braking point and runs wide through the corner (often across the grass or into the gravel), or gets on the power too early with the traction control off and snaps into a slide, which a driver catches about half the time (smooth drivers more often than rookies; the driver lifts, puts the traction control back on and points the nose where the car is going) and otherwise rides all the way round into a spin. Hover over a name in the timing tower to see its style.
- **Tyres**: each AI car starts on soft, medium or hard (aggressive drivers favour softs, smooth ones hards), shown in the timing tower and on its sidewalls. It drives to the grip it actually has: its speed profile is rebuilt for the compound, the temperature (cold hards take care) and the wear, corners and braking alike. Softs are quicker early and fade as they wear; hards are slow until they come in.
- **AI chaos** (Settings slider, 0–100, or `?chaos=`): how differently the drivers race. At 40 (the default) the styles are as described here. Lower narrows them to about 60%: tidier racing, about half the mistakes. Higher widens them, steepest at the top, to 4.2× at 100: late brakers brake far later, aggressive drivers leave almost no room, follow closer and dive for gaps, mistakes come about six times as often, and each driver gets their own twist on corner speed, braking and pace. At 100, expect carnage: in a 3-lap race about 25 mistakes, 15–30 car-to-car contacts and 10 respawns. It applies at once, mid-race too.
- **Pit stops**: once a lap, on the way to the pit entry, each AI driver checks its tyres against the wear it has measured so far. If they won't last to the flag and won't last another lap, it pits this time. It picks the compound for the rest of the race: one that needs the fewest further stops, chosen between those by its style's taste in tyres. Aggressive drivers run their tyres further and gamble on reaching the flag on the cliff; smooth ones come in earlier, and every driver has their own idea of how far a set goes. It pulls across to the pit side, brakes for the lane, holds the limiter, turns into its team's box and stops on the marks. Its crew does the stop, the car goes up on the jacks and the wheels come off. The car waits for a car coming down the lane or pulling out of a box behind, rejoins, and merges back onto the racing line. A badly damaged front wing brings a car in too. The timing tower shows PIT while a car is in the lane; hover over a name for its stops.

**No resets** (Settings, or `?resets=0`): a crashed AI car is never put back. It gets itself going: it backs away from whatever it hit, steering so the nose swings towards the line, then drives off. Facing the wrong way, that becomes a three-point turn. Off the road, in gravel or grass, a car can only creep (a metre or two a second, and turning round takes about nine seconds), so it keeps going forward, for up to 12 s a try, for as long as it closes on the road or swings its nose round towards it, and counts that as progress; on the asphalt a try gets 4 s. A car whose tries get it nowhere six times in a row retires. So does a car with broken suspension or a dead engine (it can't pit for repairs): it coasts to just off the asphalt and stops. Retired cars stay where they stopped with the brakes on (shoved if another car hits them, their locked tyres scrubbing them to a stop within a few metres), the other cars drive round them, and the timing tower shows them as OUT.

The HUD shows your position and laps, and a timing tower with gaps to the leader (and, from 8 s after the green, a PASS tag on a car within 200 m of yours that is going for the car ahead and a DEF tag on one holding off the car behind it, read from the AI's overtake and defend states; your own row says ATTACKED while a car in the overtake state is on your tail). Settings has *AI opponents* (Off, 3, 5, 10, Full grid) and *Which teams*, *AI difficulty* (easy / normal / hard / expert), *Race length* (3, 5, 10 or 20 laps; on the Nordschleife 1, 1, 2 or 4), *No resets* and, under Tyres, *Starting tyres* (soft, medium or hard: the compound you start on, medium by default; restarts the race). URL overrides: `?ai=<0-21>` opponents, `?pick=first|spread|random`, `?laps=<n>`, `?difficulty=easy|normal|hard|expert`, `?resets=0`.

`node scripts/ai-check.mjs <track> [laps] [opponents] [level]` runs a whole race headless (every car AI-driven) and prints the result, each car's style and tyres (every stint's compound and the lap it pitted on), best laps, wall contacts, time off track, respawns, mistakes and car-to-car contacts (`NORESETS=1` for no-resets mode, `SEED=<n>` for another deal of styles and tyres, `CHAOS=0..1` for the chaos setting).

`node scripts/sector-check.mjs [track ...]` (default Monaco and Imola) checks the sector timing: AI races with a clock on every car, checking that the three sectors add up to each lap time (and agree with the line crossings to a frame), that the out-lap isn't timed, that best sectors, the board's best and the theoretical best are right, and that a reset or a teleport leaves nothing wrong. `LAPS=` and `OPP=` set the race.

`node scripts/physics-report.mjs [--track <id>[,<id>...]] [--seeds <n>] [--json <file>] [--no-bench]` measures the car, to compare before and after a physics change: 0–100/200/300 km/h, top speed and 200–0/300–0 km/h braking on a flat strip, peak lateral g near 100, 200 and 300 km/h on flat skidpads, and per circuit the expert AI's best of 2 laps alone on track (median of a few seeds) next to a real pole lap, with speeds at named points. Each lap is run again with the slopes switched off (`gradeAt` and `vcurvAt` stubbed to 0) to show what the elevation does. It ends with the physics + AI cost per step for 11 cars. Deterministic apart from that timing; about a minute for every circuit.

## Damage

Hitting a wall can damage every part of the car except the survival cell (monocoque and halo) (`src/damage.js`). Switch damage off and on in Settings; switching it off also repairs the car.

Each part is described by its outermost points. The wall touches whichever point sticks out furthest towards it, and the hit then crushes into the car further the faster it was going into the wall. Every part within that depth is damaged, the parts nearest the first contact most. So a head-on hit breaks the front wing, and a harder one also reaches the front wheels. A side swipe catches the wing endplate, both wheels and the floor edge on that side; only a heavy one crushes the sidepod or takes off a mirror. Reversing into a wall breaks the rear wing, then the gearbox. Very hard hits anywhere also shake the engine. Gentle scrapes do no damage.

| Part | What it does to the car | What you see |
| --- | --- | --- |
| Front wing (each half) | Loses that side's front downforce: understeer, and the car handles differently in left and right corners | Bends back, loses its endplate, then breaks off |
| Rear wing | Loses rear downforce (oversteer) but also drag | Folds back and twists, then snaps off |
| Floor (each side) | Loses downforce on both axles | The floor-edge wing tears off |
| Sidepods | Adds drag; a crushed radiator overheats the engine and costs power | Crumple inwards |
| Mirrors | — | Knocked off; that mirror's view is gone |
| Suspension (each corner) | The wheel toes out (the car pulls to that side), loses grip from the wrong camber, and drags | The wheel leans and toes out, and sags |
| Tyres (each corner) | Less grip and more rolling resistance | Red bar on the tyre's HUD box |
| Engine / gearbox | Loses up to half its power | Smoke, from grey wisps to thick black |

The damage diagram beside the dash shows the whole car from above, each part coloured from green to red, dashed where it has broken off. A warning flashes for the worst thing each hit breaks. Broken-off parts fly away and stay on the track until you reset.

Broken suspension (any corner) or a dead engine wrecks the car: it can't race on, and a pit stop can't fix it. Only damage wrecks a car. Pitch and roll in the air stop at 60° (no full flips), and a car that lands from there is wrecked only if the landing breaks something. Your car isn't put back for you: it stays where it is, and WRECKED stays up, saying what to do. **R** restarts the race in your own car; in a car you've taken the wheel of (G), R puts it back on the track. The notice clears once the car is repaired (a restart, or switching damage off). AI cars that are wrecked are put back, or retire with *No resets* (see AI opponents).

In the pits, every stop fits new tyres, which clears tyre damage on all four corners. To get a new front wing, press **F** (or click *New front wing* on the HUD) any time before the stop. While it's on, two wing crew wait in the garage holding the spare. In the box, two crew pull the old wing off and carry it into the garage, and two more fit the new one while the tyres are changed. That takes the stop to about 7.5 s, against about 2.2 s for tyres only. The choice is reset after the stop. Nothing else can be fixed in a pit stop: reset (**R**) for a fresh car. `track-check` turns damage off for its autopilot lap.

## Driving physics

Grip comes from a tyre model rather than fixed grip numbers, so each of the four tyres can be on a different surface.

- **Tyre forces**: a Pacejka "Magic Formula" curve on combined slip (slip angle and slip ratio share one friction ellipse). Slicks peak at about 5° slip angle and 10% slip ratio, then fall away into a slide.
- **Balance**: the rear tyres are wider (405 mm vs 305 mm), so they get 5% more grip, which keeps the rear stable.
- **Load sensitivity**: peak force grows with vertical load to the power 0.85, so the friction coefficient drops as downforce and load transfer pile on. Weight shifting onto the outside tyres costs total grip.
- **Aero and load transfer**: downforce and drag grow with v² (ClA 7.5, about 3.8× the car's weight at 300 km/h; that's more than a real F1 car, chosen for grip; CdA 1.1, down from 1.27 to reach real top speeds: it fits Monza, Baku, Spa and Jeddah within −10…+4 km/h of the 2025 speed sheets, and the cost of one setting for every circuit is that the car is 30–40 km/h too fast at Las Vegas, Suzuka and Monaco, where real teams run high-downforce wings). Each wheel's load includes weight, downforce split by aero balance, and longitudinal and lateral load transfer.
- **Wheel spin**: each wheel's spin is integrated against drive, brake and tyre torque, so wheelspin happens on its own. Traction control caps drive torque at what the rear tyres can take (on by default, since keyboard input is on/off). The brakes are always anti-lock: brake pressure is capped at each tyre's grip, a wheel can never slow past peak-grip slip, and while you steer about 30% of the front tyres' grip is held back for turning, so the car turns under braking. Steering assist, on the T key, aims the front tyres at their peak-grip slip angle relative to where the front axle is travelling, so full lock on the keyboard always gives the tightest turn the tyres allow without scrubbing. Stability control, on the same key as traction control, countersteers toward the direction of travel and trims the throttle once the car slides more than about 4°, so quick corrections and rejoining from the grass don't spin the car.
- **The ground under each wheel**: each wheel reads the road's height under itself (banking included, and flat beyond the banking's edge), plus a kerb's own profile: a painted kerb is about 2 cm high with 1.2 cm ridges, a sausage kerb an 11 cm hump. The car sits on the plane through the four, so a wheel on a kerb lifts its corner and rolls the car (about 1° on a painted kerb, about 4.5° with two wheels on a sausage kerb), and a change of grade within the wheelbase pitches it. Gravity pulls along the road's slope. Each axle feels the road's vertical curvature under it, so a dip loads the car and over a crest the front goes light a moment before the rear.
- **Engine and gearbox**: the engine's revs come from the rear wheels through an 8-speed gearbox and final drive, and its torque at those revs drives the rear axle. The power curve is a 2014–2025 hybrid V6's: the ICE's fuel flow limit makes its power climb with the revs to 10,500 rpm and then stay flat, the MGU-K adds 120 kW at any revs, 735 kW in all, falling off past 12,000 rpm toward the 13,000 rpm limiter. The gearbox is automatic and seamless: up at 12,300 rpm and down as soon as the lower gear would be under 11,300 (so the engine stays high in its band), with a short torque dip on each upshift. From a standstill the clutch slips until 1st gear catches up. The rev counter, the shift lights and the engine sound follow the real revs.
- **Sector times**: every lap has three timed sectors, S1, S2 and S3 (src/sectors.js), the last ending at the start line, separate from the ~200 m marshal sectors that yellow flags use. They end where the real F1 timing sectors end (`src/tracks/sectors.js`, fractions of the lap, measured off the cars' live-timing data by `scripts/research/sector-splits.py`: 25 circuits), and at one third and two thirds of the lap on the four with no live-timing data (Portimao, Istanbul Park, the Nurburgring GP-Strecke and the Nordschleife). The timing panel shows each sector as it finishes, in F1 colours: purple for the best of all cars this session, green for your own best, yellow for slower (a faded time is the last lap's). Below are the running delta to your best lap and the theoretical best lap (your best three sectors added up). The AI cars are timed the same way, which is what the purple compares against. A sector crossed by a teleport (a reset) isn't counted for a best.
- **Fuel**: the car burns fuel at the rate the engine's fuel-flow limit sets, times the throttle, and gets lighter and quicker as it goes (800 kg dry). A race starts with 100 kg on board and burns it over the race distance, as a Grand Prix would over 305 km, finishing nearly empty; lap times fall a little through a race. Pit stops don't refuel. Driving alone, the car carries 50 kg throughout, the load its handling is tuned at. The HUD shows the fuel on board.
- **Brake temperature**: each axle's carbon brakes heat up with the work they do and cool in the airflow, faster at speed. They bite fully from about 250 °C to 1,000 °C; stone cold, they have about 40% of their bite (so the first braking zone of a race, on brakes warmed only on the way to the grid, and one after a long straight, stop a little longer), and past 1,000 °C they fade. The bars between the tyres on the HUD show them: blue cold, green working, red fading.
- **Tyre temperature**: tread temperature rises with sliding and carcass flex and falls with airflow. Grip peaks at 105 °C with about 1% loss at 100 °C and 115 °C (Pirelli's stated window). The front tyres also take heat from the front brakes (the rears a little from theirs), so front and rear run within a few degrees of each other. Tyres start at the 70 °C blanket temperature and take about a lap and a half to come in. The HUD shows each tyre's temperature, outlined white when sliding, red on a kerb and green on grass.
- **Tyre wear**: the tread wears with how hard each tyre works: hard braking, hard acceleration and fast cornering wear it several times as fast as a steady straight, and sliding faster still. The wear is scaled to each circuit (`src/tracks/tyrework.js`, made by `node scripts/tyre-work.mjs`), so a racing lap wears the hardest-worked tyre as much on one track as another and stints last as long as ever; what changes is where in the lap the tread goes, and a driver who is hard on the brakes and the throttle wears it faster. Softs wear about 1.6× as fast as mediums, hards about 0.65×. Grip fades a little at a time (about 5% gone at half worn), then falls off a cliff from 72% worn, down to about 68% of new at 100%. A worn tread also heats up quicker, so worn tyres overheat and slide more. In a race, wear is scaled to the race distance, so a set of mediums reaches the cliff about 60% of the way through. Softs then need a stop, and hards just about go the distance. The pit wall calls you in on the radio when the tyres start to go off, and again at the cliff. Driving alone, the tyres wear at the normal rate. The Nordschleife has its own tyre life, in a race or alone: softs reach the cliff after about 2.5 laps of racing, mediums 5 and hards 10.

| Surface | μ | Other effects |
| --- | --- | --- |
| Asphalt | 1.8 | none |
| Kerb | 1.6 (non-slip paint) | about 2 cm high with ridges, which make the tyre load fluctuate; the floor loses ~20% downforce per wheel on the kerb |
| Grass | 0.55 | flat slip curve (sliding is about as good as gripping), extra rolling resistance, ~20% downforce loss, picks up dirt that costs up to 8% grip until it scrubs off on asphalt |
| Gravel | 0.42 | flat slip curve, ~35% downforce loss, picks up grit. Drag depends on speed: a fast tyre ploughs in (0.45 × wheel load above ~60 km/h, so a car arriving at 150 km/h stops in ~45–90 m), a slow one rides over the stones (0.07 at walking pace), so a car that stops in the trap can still crawl out at ~20 km/h, forwards or in reverse |

Measured in the model: about 2 g in slow corners, about 4.5 g at 230 km/h, 0–100 km/h in 2.5 s, 300–0 km/h in about 154 m and 4.7 s (peak deceleration about 4 g, from 300 km/h), and a 337 km/h top speed (a real car's speed trap at Monza reads 349–356 km/h). Braking is set to real F1 figures (#145): 318→140 km/h takes about 107 m and 1.8 s where Brembo measure 101 m and 1.85 s for Austria's turn 1, 310→118 km/h about 118 m (Zandvoort turn 1: 119 m), peak about 4.4–5.4 g against the 5.3–5.6 g quoted for F1 cars (`TYRE.brakeGripScale`: the tyres brake with half the longitudinal grip they drive with). Cornering grip is still tuned above real F1 figures (about 5 g peak) to make the car more responsive.

## Credits

- Circuit centrelines, pit lanes and surrounding land: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the [Open Database License](https://opendatacommons.org/licenses/odbl/).
- Circuit elevation: Mapzen terrain tiles, EU-DEM 25 m and USGS 3DEP / NED 10 m, looked up through the [OpenTopoData](https://www.opentopodata.org) API; Environment Agency LiDAR Composite DTM 1 m (© Environment Agency); NRCan HRDEM Mosaic DTM (Open Government Licence - Canada).
- Track widths on some circuits (Silverstone, Bahrain, Suzuka, Circuit of the Americas, Sepang, Zandvoort, Singapore, Las Vegas, Baku, Monaco, Montreal, Imola, Albert Park, Miami, Hungaroring, Barcelona, Monza, Spa-Francorchamps, Interlagos, Nürburgring, Jeddah, Yas Marina): measured off [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) (Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community). Only the widths read off it are kept in the repo, not the imagery.
- Car model (`public/models/car-2026.glb`, the cars' bodies, and `car-2026-lod1.glb` / `car-2026-lod2.glb`, its far levels of detail; `?car=code` for the code-built car): "[F1 2025 McLaren MCL39](https://sketchfab.com/3d-models/f1-2025-mclaren-mcl39-c6194270002b401bb25be7e35ab56e34)" by shunqi is licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). Changes: moved to the game's car frame and 3.4 m wheelbase, wheels rescaled to the 2026 tyre sizes and every wheel part squared and centred on the axle (the source's front wheels lean 2.2° off it), the front wheel covers removed (2026 cars have none on the front axle) and spokes, a barrel and a hub added to the open front rims, split into the game's car parts, the original livery (kept for the McLaren, below), the 2025 front-wheel winglets and the normal maps removed, the mirrors moved 6 cm down and 2 cm inboard, reshaped towards the 2026 rules (the front wing's endplate winglets removed and the front wing narrowed to a 1.794 m span, the suspension brought in to the 1.525 m track, the floor and lower bodywork narrowed; the rear wing, beam wing and endplates kept as modelled), the wings and the floor cut into the game's parts (wing halves, flaps, endplates, floor edges and diffuser, the rear wing's main plane cut from its endplates) with the cuts capped, reduced from about 1.06 million to about 70,000 triangles (and to about 18,000 and 6,000 for the far levels of detail), textures shrunk and re-encoded as WebP; the game paints each team's livery on it and recolours the tyres' markings to the compound fitted. The McLaren keeps the source model's own livery: its body, front wing (all but the centre section's fins, which keep the team's black), rear wing, halo, headrest, mirrors and rear wheel covers are painted with the model's original textures, scaled down and re-encoded as WebP (`public/models/liveries/mclaren*.webp`, from the same CC BY 4.0 model by shunqi, by `tools/car-asset/source-livery.mjs`), with each car's race number added on the nose; the other teams keep the generated 2026 liveries. `tools/car-asset/` builds the file from the source model, which isn't in the repo.
- Grandstand crowd (`public/scenery/crowd-albedo.webp`, `crowd-mask.webp`): people made with [MPFB](https://extensions.blender.org/add-ons/mpfb/) (MakeHuman for Blender) from MakeHuman's system assets and system poses (bodies, skins, clothes, hair and poses), released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) by the [MakeHuman](http://www.makehumancommunity.org) team (Data Collection AB, Joel Palmius, Jonas Hauquier). Posed for a grandstand seat, rendered from four angles and the clothes' prints left off (the game tints them) by `tools/scenery-asset/crowd/`, which downloads the sources; they aren't in the repo.
- Driver's arms (`public/models/cockpit.glb`'s arms, `public/models/hands-albedo.webp`, `hands-normal.webp`): made with [MPFB](https://extensions.blender.org/add-ons/mpfb/) (MakeHuman for Blender) from MakeHuman's base mesh and default rig, released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) by the [MakeHuman](http://www.makehumancommunity.org) team (Data Collection AB, Joel Palmius, Jonas Hauquier). Cut down to the arms, posed on the steering wheel's grips, given a glove and a sleeve, and their texture baked, by `tools/cockpit-asset/`, which downloads MPFB; the sources aren't in the repo. The steering wheel in the same file is modelled from scratch by that tool.
- Grandstand surfaces (`public/scenery/stand-roof.webp`, `stand-concrete.webp`): "[Corrugated Iron](https://polyhaven.com/a/corrugated_iron)" (Dimitrios Savva, Jenelle van Heerden) and "[Brushed Concrete](https://polyhaven.com/a/brushed_concrete)" (Dimitrios Savva, Dario Barresi) from [Poly Haven](https://polyhaven.com), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); shrunk, their colour mostly taken out and their height maps packed in, by `tools/scenery-asset/stands/build.mjs`, which downloads them.
- Rendering: [three.js](https://threejs.org/).
- The original game: [bhouston/vibe-gp](https://github.com/bhouston/vibe-gp) by Ben Houston.

## Disclaimer

Vibe GP is an unofficial, non-commercial fan project. It is not affiliated with, endorsed by, sponsored by or otherwise connected to Formula 1, the FIA, or any team, driver, car maker, sponsor, circuit or other brand mentioned in this project or shown in the game. Driver names, three-letter codes and race numbers (src/drivers.js) are text only, used to identify the drivers; there are no faces or likenesses, and the helmets are generic in team colours. All names and trademarks belong to their respective owners and are used only to identify them. Team and sponsor logos in the game are hand-drawn stand-ins, not official artwork.
