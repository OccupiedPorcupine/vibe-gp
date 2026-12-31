// The player's steering wheel's layout, shared by src/wheel.js (the printed face, the display, the
// hands' rig) and the build of its model (tools/cockpit-asset/, which models the wheel to it and
// puts the hands on its grips). A plain data module: no imports, so the build can read it in Node.
//
// The wheel frame: x to the car's left (the driver's right is -x), y up, z forward (the face is
// at -z, towards the driver). In the car, the wheel's centre sits at AT (body frame), the frame
// turned about x by LEAN (top forward, the face tipped up towards the eyes).

// centre of the wheel, and how far it leans back towards the driver's eyes: low, a little over
// 0.3 m in front of the driver view's eye (driverCam.js)
export const AT = [0, 0.615, 0.44];
export const LEAN = 0.32; // rad
export const THICK = 0.026; // the carbon body
export const FACE = -THICK / 2; // the face towards the driver

// Positions are (sx, y) m from the wheel's centre, sx + to the driver's right (the wheel frame's
// -x). The carbon body's half outline (the right side; mirrored), top to bottom:
export const OUTLINE = [
  [0, 0.088], [0.09, 0.088], [0.118, 0.082], [0.136, 0.068], [0.15, 0.04], [0.156, 0], [0.153, -0.05], [0.142, -0.085],
  [0.122, -0.103], [0.1, -0.103], [0.086, -0.09], [0.07, -0.098], [0, -0.1],
];
// the grips: a sculpted rubber handle down each side, along `path` (the right one; mirrored),
// an oval section `half` m across (out from the wheel, front to back) centred `z` behind the
// body's middle, with `ridges` finger ridges on the back; the hands hold it `hand` of the way down
// the path
export const GRIP = {
  path: [[0.138, 0.07], [0.149, 0.04], [0.154, 0.0], [0.153, -0.04], [0.146, -0.08], [0.134, -0.098]],
  half: [0.02, 0.023],
  z: 0.007,
  ridges: 4,
  hand: 0.42,
};
// the display: shift lights over the screen, in a raised bezel
export const PANEL = { w: 0.152, h: 0.088, y: 0.022 };
// buttons: [sx, y, colour, label]
export const BUTTONS = [
  [-0.097, 0.056, 0x2bb24c, 'N'], [-0.097, 0.03, 0xf4f4f4, 'PIT'], [-0.097, 0.004, 0xf2c200, 'RADIO'], [-0.097, -0.022, 0x9aa1ad, 'BB−'],
  [0.097, 0.056, 0xff7a00, 'OT'], [0.097, 0.03, 0x2f6fe0, 'AERO'], [0.097, 0.004, 0x1fb5c4, 'DRINK'], [0.097, -0.022, 0x9aa1ad, 'BB+'],
  [-0.093, -0.064, 0xd8202a, 'BOX'], [0.093, -0.064, 0x2bb24c, 'OK'],
];
export const BUTTON = { r: 0.0075, h: 0.0065 };
// the three numbered rotary dials below the screen: [sx, label, position (1..12), segment colours]
export const DIALS = [
  [-0.048, 'STRAT', 3, ['#e8452c', '#f2a516', '#f6dd2b', '#57c84d']],
  [0, 'MULTI', 7, ['#3a8dff', '#ffffff', '#9a5cff', '#2ec4c9']],
  [0.048, 'TORQ', 10, ['#57c84d', '#2ec4c9', '#f2a516', '#e8452c']],
];
export const DIAL = { y: -0.058, knob: 0.0105, h: 0.012, ring: [0.0128, 0.0158], nums: 0.0198 };
// two small thumb rotaries in the top corners: [sx, label, position (1..8), pointer colour]
export const THUMBS = [[-0.12, 'ENG', 5, 0xff7a00], [0.12, 'DIFF', 3, 0x3a8dff]];
export const THUMB = { y: 0.052, r: 0.0085, h: 0.01 };

/** A rotary's pointer angle (rad, anticlockwise from the driver's right): 1 at lower left round to n at lower right. */
export const dialAngle = (pos, n) => Math.PI * (1.25 - (1.5 * (pos - 1)) / (n - 1));

// The face's canvas: the outline's bounds at FACE_PX px/m (CW x FH px); the display's canvas
export const FACE_BOX = { x0: -0.158, y1: 0.09, w: 0.316, h: 0.195 };
export const FACE_PX = 2025;
export const CW = 640, FH = 395;
export const DISP = { w: 512, h: 296 };

// The driver's arms (wheel frame): the shoulders (fixed; the left one, mirrored), and where the
// elbows bend towards (the left one, mirrored): the model's arms are posed with them, and
// wheel.js steer keeps the elbows bent the way the model's are
export const SHOULDER = [0.2, -0.2, -0.4];
export const ELBOW_POLE = [0.5, -1, 0];
