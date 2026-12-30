// Colour grading (#356): the last stage of the post-processing chain (src/post.js), after the tone mapping,
// on the displayed (sRGB) picture: white balance, lift / gamma / gain, contrast, saturation, then an
// optional vignette and film grain. A preset is a look; a circuit names one (def.grade, or day / night by
// default); the Settings strength slider mixes the graded picture with the plain one (0 = off).
import * as THREE from 'three/webgpu';
import { Fn, vec2, vec3, vec4, float, uniform, mix, dot, pow, max, clamp, smoothstep, screenUV, fract, sin, time, length } from 'three/tsl';

// temp: + warm (red up, blue down) / - cool; tint: + magenta / - green; lift: added in the shadows;
// gain: multiplies the highlights; gamma: > 1 lifts the mids; contrast and sat: 1 = unchanged;
// vignette: how much the corners darken (0..1); grain: noise amplitude (0..0.05).
export const PRESETS = {
  neutral: { temp: 0, tint: 0, lift: [0, 0, 0], gain: [1, 1, 1], gamma: 1, contrast: 1, sat: 1, vignette: 0, grain: 0 },
  // a neutral day with a little warmth
  day: { temp: 0.12, tint: 0, lift: [0, 0, 0.004], gain: [1.02, 1, 0.97], gamma: 1, contrast: 1.04, sat: 1.04, vignette: 0.12, grain: 0.008 },
  // warm, hazy: lifted shadows, golden highlights, a little less colour
  desert: { temp: 0.35, tint: 0.04, lift: [0.02, 0.015, 0.008], gain: [1.05, 1, 0.9], gamma: 1.04, contrast: 0.98, sat: 0.96, vignette: 0.14, grain: 0.008 },
  // cool shadows, warm sodium highlights, deeper contrast
  night: { temp: 0, tint: 0, lift: [0, 0.006, 0.03], gain: [1.08, 1.0, 0.9], gamma: 1.05, contrast: 1.04, sat: 1.06, vignette: 0.2, grain: 0.012 },
  // cooler and softer: lower contrast, a little less colour
  overcast: { temp: -0.14, tint: 0, lift: [0, 0.004, 0.012], gain: [0.98, 1, 1.03], gamma: 1.03, contrast: 0.94, sat: 0.92, vignette: 0.1, grain: 0.008 },
  // rain (?rain=1, #139): cool and a little flat, like overcast, blacks barely lifted
  rain: { temp: -0.22, tint: 0, lift: [0, 0.003, 0.008], gain: [0.98, 1, 1.02], gamma: 1.02, contrast: 0.96, sat: 0.9, vignette: 0.14, grain: 0.008 },
  // close to how the TV coverage looks: punchy, a touch of saturation
  broadcast: { temp: 0.05, tint: 0, lift: [0, 0, 0.006], gain: [1.02, 1.01, 1], gamma: 0.98, contrast: 1.12, sat: 1.14, vignette: 0.16, grain: 0.006 },
};

/** A preset between two (names or preset objects), `t` of the way from `a` to `b` (weather: the day look fading to the rain look). */
export function mixPreset(a, b, t) {
  const p = typeof a === 'object' ? a : PRESETS[a] ?? PRESETS.day, q = typeof b === 'object' ? b : PRESETS[b] ?? PRESETS.day, m = (x, y) => x + (y - x) * t;
  return { temp: m(p.temp, q.temp), tint: m(p.tint, q.tint), lift: p.lift.map((v, i) => m(v, q.lift[i])), gain: p.gain.map((v, i) => m(v, q.gain[i])),
    gamma: m(p.gamma, q.gamma), contrast: m(p.contrast, q.contrast), sat: m(p.sat, q.sat), vignette: m(p.vignette, q.vignette), grain: m(p.grain, q.grain) };
}

export class Grade {
  constructor() {
    const u = (v) => uniform(v);
    this.u = {
      temp: u(0), tint: u(0), lift: u(new THREE.Vector3(0, 0, 0)), gain: u(new THREE.Vector3(1, 1, 1)),
      gamma: u(1), contrast: u(1), sat: u(1), vignette: u(0), grain: u(0), amount: u(1),
    };
  }

  /** Switch to preset `name` (a PRESETS key), mixed in `strength` (0..1: 0 off). */
  set(name, strength = 1) {
    const p = typeof name === 'object' ? name : PRESETS[name] ?? PRESETS.day, u = this.u;
    u.temp.value = p.temp; u.tint.value = p.tint; u.gamma.value = p.gamma; u.contrast.value = p.contrast; u.sat.value = p.sat;
    u.vignette.value = p.vignette; u.grain.value = p.grain;
    u.lift.value.set(...p.lift); u.gain.value.set(...p.gain);
    this.setStrength(strength);
  }

  /** A look between two presets, `t` of the way from `a` to `b` (a twilight race follows its dusk). */
  blend(a, b, t, strength = 1) {
    const p = typeof a === 'object' ? a : PRESETS[a] ?? PRESETS.day, q = typeof b === 'object' ? b : PRESETS[b] ?? PRESETS.day, u = this.u, m = (x, y) => x + (y - x) * t;
    u.temp.value = m(p.temp, q.temp); u.tint.value = m(p.tint, q.tint); u.gamma.value = m(p.gamma, q.gamma);
    u.contrast.value = m(p.contrast, q.contrast); u.sat.value = m(p.sat, q.sat);
    u.vignette.value = m(p.vignette, q.vignette); u.grain.value = m(p.grain, q.grain);
    u.lift.value.set(...p.lift.map((v, i) => m(v, q.lift[i]))); u.gain.value.set(...p.gain.map((v, i) => m(v, q.gain[i])));
    this.setStrength(strength);
  }

  setStrength(k) {
    this.u.amount.value = Math.max(0, Number.isFinite(k) ? k : 1);
  }

  /** The graded picture: `image` is the tone-mapped, sRGB-encoded colour (a vec4 node). */
  node(image) {
    const u = this.u;
    return Fn(() => {
      const src = image.rgb;
      // white balance: temperature trades red against blue, tint green against magenta
      let c = src.mul(vec3(float(1).add(u.temp.mul(0.25)), float(1).sub(u.tint.mul(0.2)), float(1).sub(u.temp.mul(0.25))));
      // lift (the shadows), gain (the highlights), gamma (the mids)
      c = c.mul(u.gain).add(u.lift.mul(float(1).sub(c)));
      c = pow(max(c, 0), vec3(float(1).div(u.gamma)));
      // contrast around mid grey, then saturation around the luma
      c = c.sub(0.5).mul(u.contrast).add(0.5);
      const luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(luma), c, u.sat);
      // vignette: the corners darken, the middle two thirds don't
      const d = length(screenUV.sub(0.5)).mul(1.4142);
      c = c.mul(float(1).sub(smoothstep(0.55, 1.05, d).mul(u.vignette)));
      // film grain: a fresh hash per pixel and frame, strongest in the mids
      const n = fract(sin(dot(screenUV.mul(1000), vec2(12.9898, 78.233)).add(fract(time.mul(0.1)).mul(370.0))).mul(43758.5453)).sub(0.5);
      c = c.add(n.mul(u.grain).mul(float(1).sub(luma.mul(0.6))));
      return vec4(mix(src, clamp(c, 0, 1), u.amount), image.a);
    })();
  }
}
