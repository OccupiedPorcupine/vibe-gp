// The driver's helmet cam (body frame: +Z forward, +Y up), shared by camera.js ('driver') and
// carShots.js ('cockpit'): a plain data module, so the Node scripts can read it too.
//
// The eye where the driver model's visor is (forward over the wheel, not back against the
// headrest), under the halo, so the hoop runs along the top of the view, its centre pillar drops
// down the middle and both front tyres and mirrors sit at the sides. The look is ~10 degrees
// down, as a seated driver's is, over the wheel to the road ahead.
// fov: vertical, degrees (16:9 gives ~107 across, the mirrors at its edges); speedFov: how much it widens flat out (at
// 90 m/s), for the sense of speed. codeEye: the code-built car (?car=code, or until the model
// file is in) has its halo's hoop higher and further back: the eye sits that much higher and
// further back in it (m: up, forward), so the hoop still shows.
export const DRIVER_CAM = { eye: [0, 0.785, 0.13], look: [0, -2.8, 20], fov: 74, speedFov: 13, codeEye: [0.05, -0.1] };
