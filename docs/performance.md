# Performance

## Measuring: `?perf=1`

Add `?perf=1` to the URL (dev server or the live site), for example `/?track=suzuka&ai=10&perf=1`. The code is in `src/perf.js`. Without the flag it installs nothing and does no work each frame.

**The overlay** (top left) updates once a second:

```
60 fps  frame p50 16.7 p90 17.5 max 17.7 ms
render CPU 9.30 ms/frame (2 calls)
825 draws (516+135 + 155 shadow)  6.09 M tris
pixel ratio 1  quality auto 1.00 of 1
```

- **fps and frame times**: the 50th and 90th percentile and the longest frame in the last second. At 60 Hz the frame time is locked to vsync (16.7 ms), so a fast frame and a barely-fast-enough one look the same here. The CPU line shows the headroom.
- **render CPU**: the time spent inside `renderer.render` per frame, summed over every call, and how many calls there were. A frame has one call for the main view, one for the mirrors (desktop, camera within 40 m of your car), and one for each incident or director monitor. This is the CPU cost of preparing and submitting the scene, not GPU time.
- **draws and tris**: draw calls and triangles per frame, over every render call. The brackets split the last frame's draw calls by render call, in the order they ran (the main view, then the mirrors), then the shadow map. three.js draws the shadow map in a render call of its own, nested inside the main view's, so its time is part of the main view's.
- **pixel ratio** and **quality**: the current render resolution, the Graphics setting, and with Auto or Low the adaptive resolution's current ratio out of its maximum.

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
