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
- **GPU**: the GPU time per frame, over every render pass (shadow map, main view, mirrors, monitors, post-processing), from WebGPU timestamp queries. `?perf=1` asks the renderer for them (`trackTimestamp`). It's the median over the reads in the last second. It's left out where the browser has no timestamp queries (the WebGL2 backend usually doesn't). Unlike the frame time it isn't capped by vsync, so it shows what a change costs on the GPU even when frames already make the display rate.
- **draws and tris**: draw calls and triangles per frame, over every render call. The brackets split the last frame's draw calls by render call, in the order they ran (the main view, then the mirrors), then the shadow map. three.js draws the shadow map in a render call of its own, nested inside the main view's, so its time is part of the main view's.
- **pixel ratio** and **quality**: the current render resolution and the Graphics setting; with Auto or Low, also the display rate the quality governor judges against once its warm-up is over (e.g. "30 Hz" under a 30 fps cap; "60 Hz" for a device that reads 30 but reached 60 in the 2 s low-resolution probe) and its step (how many rungs it has taken, the last one, and "(lowest)" once every rung is on).

**The report**: `window.__perfReport` holds one line a second for the first 30 s on track, to catch warm-up hitches, then one line every 10 s while racing. Each line covers every frame since the line before and adds `slow`, the number of frames over 50 ms. Time in menus, loading or paused doesn't count, and loading a track starts the report's clock again.

In the console:

```js
__perfReport.table()   // print it as a table
__perfReport.clear()   // start it again
```

## Comparing before and after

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

## Static scenery

Once a circuit is built, `Track` merges and freezes its scenery (`src/staticScene.js`):

- **Merging**: plain meshes that share a material, shadow flags and vertex layout become one mesh for each 1 km tile, with their transforms baked into the vertices. Tiles are centred on the start line, so the grid, the pits and the main stands share one tile. Instanced meshes (trees, crowd, fence posts) are left as they are.
- **Freezing**: world matrices are computed once, and three.js no longer recomputes them on every render call.

New scenery stays cheap if it follows these rules:

- **Reuse one material** for things that look alike, and put per-object differences in vertex attributes or uvs rather than in separate materials. The grandstands' seat colour is a vertex attribute, and their sponsor offset is in the ad uvs. The garage name boards and pit boxes each share one atlas texture.
- **Work in world space or on uvs**, never in `positionLocal` or `normalLocal`. After merging, local space is the track's.
- **Mark anything that moves later** with `mesh.userData.dynamic = true` so it isn't merged, then call `updateMatrix()` on it and `freezeStatic(track.group)` again after moving it. Changing a material (the start lamps) or animating in the shader (the crowd) is fine.
- **Bound animated instances yourself**. Three.js can't compute a sphere for instances that move every frame. The pit crews share one sphere round the garages, so they're culled away from the pit lane.
