# Performance

## Measuring: `?perf=1`

Add `?perf=1` to the URL (dev server or the live site), for example `/?track=suzuka&ai=10&perf=1`. The code is in `src/perf.js`. Without the flag it installs nothing and does no work each frame.

**The overlay** (top left) updates once a second:

```
60 fps  frame p50 16.7 p90 17.5 max 17.7 ms
render CPU 9.30 ms/frame (2 calls)  GPU 11.4 ms
825 draws (516+135 + 155 shadow)  6.09 M tris
pixel ratio 1  quality auto 1.00 of 1
```

- **fps and frame times**: the 50th and 90th percentile and the longest frame in the last second. At 60 Hz the frame time is locked to vsync (16.7 ms), so a fast frame and a barely-fast-enough one look the same here. The CPU line shows the headroom.
- **render CPU**: the time spent inside `renderer.render` per frame, summed over every call, and how many calls there were. A frame has one call for the main view, one for the mirrors (desktop, camera within 40 m of your car), and one for each incident or director monitor. This is the CPU cost of preparing and submitting the scene, not GPU time.
- **GPU**: the GPU's busy time per frame, from WebGPU timestamp queries on every render pass (shadow map, main view, mirrors, monitors, post-processing). `?perf=1` asks the renderer for them (`trackTimestamp`). Each pass's start and end stamps go into a union of intervals, so passes that overlap on a tile-based GPU (one pass's vertex work under the one before's fragment work) aren't counted twice; summing the passes' own times reads several times too high (36 ms a frame on High at 160 fps), and three.js's own `resolveTimestampsAsync()` only covers the last top-level render call. It's the median over the reads in the last second, and it doesn't depend on the frame cap (the same at 60 fps capped and 200 fps uncapped, within the scene's own variation). It's left out where the browser has no timestamp queries (the WebGL2 backend usually doesn't).
- **draws and tris**: draw calls and triangles per frame, over every render call. The brackets split the last frame's draw calls by render call, in the order they ran (the main view, then the mirrors), then the shadow map. three.js draws the shadow map in a render call of its own, nested inside the main view's, so its time is part of the main view's. The two mirrors take turns, one a frame, and they see a little different scene, so the draw count of a single frame alternates between two values a few draws apart (Barcelona on the grid: 530 and 535, every other frame). Read a single frame's numbers (the overlay, `renderer.info`) with that in mind: compare an even number of frames, or the averages, which `perf-bench` reports along with the min and max of its 1 s windows (#387).
- **pixel ratio** and **quality**: the current render resolution and the Graphics setting; with Auto or Low, also the display rate the quality governor judges against once its warm-up is over (e.g. "30 Hz" under a 30 fps cap; "60 Hz" for a device that reads 30 but reached 60 in the 2 s low-resolution probe) and its step (how many rungs it has taken, the last one, and "(lowest)" once every rung is on).

**The report**: `window.__perfReport` holds one line a second for the first 30 s on track, to catch warm-up hitches, then one line every 10 s while racing. Each line covers every frame since the line before and adds `slow`, the number of frames over 50 ms. Time in menus, loading or paused doesn't count, and loading a track starts the report's clock again.

In the console:

```js
__perfReport.table()   // print it as a table
__perfReport.clear()   // start it again
```

## The benchmark: `scripts/perf-bench.mjs`

A repeatable run of the whole game, for before and after numbers (issue #144):

```
pnpm dev                                   # or any URL with URL=...
node scripts/perf-bench.mjs                # Spa, Monaco, Las Vegas, Nordschleife, on Auto and High
TRACKS=spa QUALITY=high DUR=10 PORT=5173 node scripts/perf-bench.mjs
```

For each track and graphics setting it launches a headed Chrome with WebGPU and the frame cap off (`--disable-gpu-vsync --disable-frame-rate-limit`), at a 1440x900 viewport with deviceScaleFactor 2 (2880x1800 pixels), loads `?track=X&ai=10&perf=1` (High adds `&quality=full`), lets the field settle for 10 s, pins the camera at the player's grid slot (driver's eye, mirrors on) so every run draws the same scene, brings the window to the front and records for 20 s. It prints fps and the frame time p50 / p90 / p99 (from `requestAnimationFrame` timestamps), the main-thread JS per animation frame (the time inside the page's rAF callbacks, which wrap the game's whole frame of work), and render CPU, GPU, draw calls (with the shadow share) and triangles from the `?perf=1` report.

- Run it at normal priority with the window in front: a Chrome at background priority is throttled to about 9 fps. One run at a time, and not alongside a build or a check.
- `CAPPED=1` leaves the frame cap on (the GPU figure should barely change); `JSON=1` also prints the rows as JSON.
- Runs on a laptop vary by a few percent (thermals, other apps): repeat a number before trusting a 5% change.

## Comparing before and after

- The benchmark above does this for the whole game; for one scene by hand:
- Use the same URL, window size and pixel ratio for both runs. Draw calls and triangles don't depend on the resolution. CPU time does a little, and the GPU time a lot.
- With `?ai=10` the field holds on the grid for about 5 s and then drives off. If you don't touch the controls, your car stays on the grid, so from about 10 s on the numbers settle to the scenery around the grid as seen by the main view and the mirrors.
- In dev, `window.__fixedCam = { x, y, z, tx, ty, tz }` pins the camera, for screenshots or numbers from the same spot.
- `renderer.info.memory` (`__game.renderer.info.memory` in dev) counts live geometries and textures. Compare it after a few track switches to check that nothing leaks.

## Post-processing (Graphics: High)

On High (not Auto, Low or the light profile) the main view goes through a post-processing pipeline (`src/post.js`): the scene is drawn into a half-float target, then TRAA (temporal anti-aliasing) and bloom run on it before it's tone mapped to the screen. The mirrors and the incident and director monitors stay plain render calls.

- **TRAA** jitters the camera by a sub-pixel each frame and blends the frames, reprojected by a velocity buffer, so moving cars don't smear. It smooths what MSAA can't: the fence wire, kerb stripes, painted lines and thin distant poles. The scene pass has MSAA off.
- **Bloom** makes what's brighter than the threshold in its brightest channel glow: lamps, start lights, LED strips, tail lights and the sun. Daylit paint and asphalt stay under it.
- **Cost**: about 0.9 ms of GPU time per frame at 2880×1800 on an Apple M-series GPU (Spa 2.5 → 3.4 ms, Las Vegas 2.8 → 3.7 ms, main view only). TRAA is about 0.7 ms of that and bloom about 0.25 ms. The render CPU goes up by about 0.4 ms.
- **URL switches** for comparing: `?post=0` turns the pipeline off (the same image as Auto at full resolution), `?bloom=0` leaves the glow out, and `?aa=smaa` or `?aa=msaa` swaps TRAA for SMAA or the renderer's 4× MSAA.

With the pipeline on, the main view's scene pass runs nested inside the pipeline's render call. `?perf=1` still counts it as the main view, not as a shadow map.

## Shader branches: only pay for the pixels that need a detail

A ground detail that covers a few pixels (the forest floor on wooded cells, the alpine flowers on rough meadow) should not cost every ground pixel. Put it in a branch so the cost follows what is on screen. Forest floor #397: +0.14 to +0.24 ms GPU before, none after. The pattern (`landBlend` in `src/materials.js`, `alpineFlowers` in `src/groundDetail.js`):

```js
const body = Fn(() => {
  const a = someSample.toVar();        // read everything the branch needs first
  const out = a.toVar();
  If(weight.greaterThan(0.001), () => {
    out.assign(/* the expensive detail */);
  });
  return out;
})();
```

- **`If` only works inside a `Fn`.** Called while a material is being built it fails with `Cannot read properties of null (reading 'If')`.
- **No plain texture reads inside the branch.** WGSL needs `textureSample` in uniform control flow, so a texture-derived node first used inside an `If` fails to compile on WebGPU. Take explicit gradients from outside (`const dpx = dFdx(p).toVar()` and `dpy`) and sample with `texture(tex, uv).grad(dpx.mul(s), dpy.mul(s))`, and `toVar()` every texture-derived value you use inside, before the `If`. Texture-free work (hashes like `pebbles`) is fine in the branch.
- **Don't capture a variable you reassign afterwards.** The `Fn` body runs later, at build time. If it reads a `let` that was reassigned to the branch's own output, TSL reports `Recursion detected` and writes invalid WGSL. Copy the input to a `const` before building the `Fn` (`const rgbIn = rgb`).
- **Check on headed WebGPU, not just headless WebGL.** The `?webgl=1` path compiles GLSL, which accepts all of the above, so none of these fail there. Run `GPU=1` off-screen headed Chrome (`--enable-unsafe-webgpu`) and look for console `error`/`warning` lines from `THREE.WebGPURenderer` or `Error while parsing WGSL`.
- **Measure.** A branch can cost more than it saves on a GPU that runs both sides in a wave. Compare `perf-bench` GPU at `AI=0` over several interleaved runs, before and after.

## Static scenery

Once a circuit is built, `Track` merges and freezes its scenery (`src/staticScene.js`):

- **Merging**: plain meshes that share a material, shadow flags and vertex layout become one mesh for each 1 km tile, with their transforms baked into the vertices. Tiles are centred on the start line, so the grid, the pits and the main stands share one tile. Instanced meshes (trees, crowd, fence posts) are left as they are.
- **Freezing**: world matrices are computed once, and three.js no longer recomputes them on every render call.

New scenery stays cheap if it follows these rules:

- **Reuse one material** for things that look alike, and put per-object differences in vertex attributes or uvs rather than in separate materials. The grandstands' seat colour is a vertex attribute, and their sponsor offset is in the ad uvs. The garage name boards and pit boxes each share one atlas texture.
- **Work in world space or on uvs**, never in `positionLocal` or `normalLocal`. After merging, local space is the track's.
- **Mark anything that moves later** with `mesh.userData.dynamic = true` so it isn't merged, then call `updateMatrix()` on it and `freezeStatic(track.group)` again after moving it. Changing a material (the start lamps) or animating in the shader (the crowd) is fine.
- **Bound animated instances yourself**. Three.js can't compute a sphere for instances that move every frame. The pit crews share one sphere round the garages, so they're culled away from the pit lane.

## Cars

With 22 cars the cars are most of the scene's objects, and **every object costs each frame, drawn or not**: three.js recomputes its world matrix, and each render call's scene walk (`project`: the main view, the shadow map, the mirrors) visits it, hidden by its layer or not. Only `visible = false` stops the walk below it, and not the matrix update. A CPU profile of the model-file car (#364 stage 6, 22 cars on Low, headless WebGL) put its extra main-thread time in `project` (+0.54 ms a frame) and `updateMatrixWorld` (+0.30 ms), not in draw calls or materials: the ~1600 code-built meshes it replaced were still in the scene, only hidden. So, for anything on a car:

- **Take what isn't drawn out of the scene** (`removeFromParent`) rather than hiding it: the meshes a model replaces (`car.retireMeshes`), the levels of detail not in use (`car.applySwaps` swaps a level's meshes in and out), a prop nobody uses (AI cars have no spare wing).
- **No groups for structure.** Put meshes straight into the group that moves them, and set `matrixAutoUpdate = false` on those that never move within it.
- **Merge what doesn't move on its own**, per material, while it's undamaged (`car.setMergedBody`), keeping each part's own meshes aside for when it's hit.

### Render bundles (tried, no gain)

Issue #144, step 1. three.js r187's `BundleGroup` (WebGPU render bundles) records the draws of a group once per view and replays them. The scenery was put in one group per 1 km tile (`bundleStatic()`), and the main view, mirrors and shadow map were made to replay them correctly. It doesn't lower the render CPU, so it wasn't merged. The code is in the closed PR #164, branch `perf-bundles` (head 56b2a2a), with screenshots on `perf-bundles-shots`.

Render CPU (ms per frame, from `scripts/perf-bench.mjs`, Auto / High, machine otherwise idle):

| track | plain | bundles |
|---|---|---|
| Spa | 3.41 / 4.55 | 3.44 / 5.00 |
| Monaco | 3.22 / 4.81 | 3.75 / 4.80 |
| Las Vegas | 3.91 / 5.16 | 4.08 / 5.22 |
| Nordschleife | 5.13 / 6.62 | 5.27 / 6.74 |

Draw calls and triangles in `?perf=1` fall by a third to a half (Spa 501 to 348 draws), only because bundled draws aren't counted: the CPU and GPU times stay the same. With `static = true` (which skips the per-object refresh on replay, and so freezes the view) it was no better (Spa Auto 3.83 ms, Nordschleife Auto 5.69 ms). **The frame's CPU isn't the encoding of the static draws.**

If bundles are tried again, what it took to make them correct:

- The main view and the mirrors draw into targets of the same format, so three.js gives them one render context and the same render objects. A replay uses whichever camera drew last: point `renderObject.camera` at the current camera before each render.
- `BundleGroup.static` is `true` by default, which skips the per-object matrix refresh on replay and freezes the view. Set it to `false`.
- three.js runs a pass's bundles after all its other draws, so opaque scenery paints over blended meshes (the fence wire). The bundles have to run after the background instead (that took patching the backend's `addBundle`, `draw` and `finishRender`). Keep blended meshes out of them.
- A bundle references its textures: anything that replaces one (the shadow map's size, on the governor's step) must record the bundles again.
