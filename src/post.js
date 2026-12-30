// Post-processing for the main view, on Graphics: High only (#9). Auto, Low and the light
// (MOBILE) profile draw the scene straight to the screen, as before.
//  - The scene is drawn into a half-float target (linear, before tone mapping), then the
//    passes run on it and the last one tone maps to the screen (RenderPipeline's output
//    transform, with the renderer's exposure).
//  - Anti-aliasing: TRAA (temporal reprojection). The camera is jittered by a sub-pixel
//    each frame and the frames are blended, reprojected by a velocity buffer the scene pass
//    writes alongside the colour, so moving cars and the moving camera don't smear. It
//    smooths what MSAA can't: shader detail (kerb stripes, painted lines, the fence wire)
//    and thin distant geometry (poles, fence posts, tree edges). MSAA is off in its pass.
//  - Bloom: what's brighter than BLOOM.threshold (linear, before tone mapping) in its
//    brightest channel glows. That's the lamps (floodlight banks, start lights), the LED
//    strips, tail lights and head lights, the sun's disc and the brightest glints; daylit
//    paint and asphalt stay under it. The brightest channel, not luminance: a purple LED
//    strip or a red tail light is bright but saturated, and three's luminance high pass
//    passes over it. It runs on the anti-aliased image, so the glow doesn't shimmer with
//    the jitter.
//  - Only the main view goes through it. The mirrors, the incident monitor and the director
//    feeds render their own targets with plain renderer.render calls, as before.
// ?post=0 turns it off on High; ?aa=smaa or ?aa=msaa swaps the anti-aliasing and ?bloom=0
// leaves the glow out (to compare).
import * as THREE from 'three/webgpu';
import { pass, mrt, output, velocity, renderOutput, Fn, max, mix, smoothstep, vec4 } from 'three/tsl';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { godrays } from 'three/addons/tsl/display/GodraysNode.js';
import { bilateralBlur } from 'three/addons/tsl/display/BilateralBlurNode.js';
import { depthAwareBlend } from 'three/addons/tsl/display/depthAwareBlend.js';
import { GRAPHICS, MOBILE } from './quality.js';
import { starSize, bloomBoost } from './materials.js';

const params = new URLSearchParams(location.search);

// strength: how much glow is added; radius: 0 tight .. 1 wide; threshold: linear peak channel.
// Threshold sits above floodlit white lines, grid boxes and kerbs so only light sources bloom.
const BLOOM = { strength: 0.25, radius: 0.3, threshold: 1.45 };

/** BloomNode's high pass, on the brightest channel instead of luminance (see above). */
const brightestChannelHighPass = Fn(({ input, threshold, smoothWidth }) => {
  const v = max(input.r, max(input.g, input.b));
  return mix(vec4(0), input, smoothstep(threshold, threshold.add(smoothWidth), v));
});

/** The post-processing pipeline for the main view, or null where it's off (anything but High). */
export function createPost(renderer, scene, camera, sun) {
  if (GRAPHICS !== 'high' || MOBILE || params.get('post') === '0') return null;
  return new Post(renderer, scene, camera, sun);
}

class Post {
  constructor(renderer, scene, camera, sun) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    const aa = ['smaa', 'msaa'].includes(params.get('aa')) ? params.get('aa') : 'traa';
    this.aa = aa;
    // MSAA only for ?aa=msaa (the renderer's own 4x); TRAA must have it off
    this.scenePass = pass(scene, camera, aa === 'msaa' ? {} : { samples: 0 });
    // reversed-Z: a float depth buffer. PassNode sets this in setup(), but compile() can run
    // first and create the texture with the default format (TRAA's depth copy then fails).
    if (renderer.reversedDepthBuffer) this.scenePass.renderTarget.depthTexture.type = THREE.FloatType;
    this.pipeline = new THREE.RenderPipeline(renderer);
    const color = this.scenePass.getTextureNode('output');
    let shafted = color; // (the scene colour, with the sun shafts added when they're on)
    // sun shafts (#362): GodraysNode raymarches the sun's shadow map (the box that follows the car), blurred and blended by depth,
    // on the scene colour, before the anti-aliasing. ?rays=0 leaves it out.
    if (sun && params.get('rays') !== '0') {
      const depth = this.scenePass.getTextureNode('depth');
      this.rays = godrays(depth, camera, sun);
      this.rays.raymarchSteps.value = 40;
      if (params.get('raysd')) { this.rays.density.value = +params.get('raysd'); this.rays.maxDensity.value = 1; }
      const blurred = bilateralBlur(this.rays.getTextureNode()).getTextureNode();
      shafted = depthAwareBlend(color, blurred, depth, camera, { blendColor: new THREE.Color(0xfff2dd), edgeRadius: 2, edgeStrength: 2 });
    }
    let image = shafted;
    if (aa === 'traa') {
      this.scenePass.setMRT(mrt({ output, velocity }));
      const depth = this.scenePass.getTextureNode('depth');
      image = traa(shafted, depth, this.scenePass.getTextureNode('velocity'), camera);
      starSize.value = 1.5; // stars under a pixel fade out of the blended frames (materials.js)
    }
    if (params.get('bloom') !== '0') {
      this.bloom = bloom(image, BLOOM.strength, BLOOM.radius, BLOOM.threshold);
      this.bloom.highPassFn = brightestChannelHighPass;
      this.bloom.smoothWidth.value = 0.25;
      image = image.add(this.bloom);
      bloomBoost.value = 1;
    }
    if (aa === 'smaa') {
      // SMAA finds edges in the displayed image: tone map first
      this.pipeline.outputColorTransform = false;
      image = smaa(renderOutput(image));
    }
    this.pipeline.outputNode = image;
  }

  /** Scale bloom strength (Settings > Display > Glow: 1 = default, 0 = off). */
  setGlow(k = 1) {
    if (this.bloom) this.bloom.strength.value = BLOOM.strength * Math.max(0, Number.isFinite(k) ? k : 1);
  }

  /** Draw the main view (in place of renderer.render(scene, camera)). */
  render() {
    if (this.dead) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    try {
      this.pipeline.render();
    } catch (e) {
      // a backend that can't run the chain (some WebGL2 devices): draw straight, as on Auto, and let the lights drop back
      this.fail(e);
      this.renderer.render(this.scene, this.camera);
    }
  }

  fail(e) {
    console.warn('post-processing failed, drawing without it:', e);
    this.dead = true;
    bloomBoost.value = 0;
  }

  /** Build the scene pass's shaders ahead of the first frame (behind the loading screen). */
  async compile() {
    if (this.dead) return;
    try {
      await this.scenePass.compileAsync(this.renderer);
    } catch (e) {
      this.fail(e);
    }
  }
}
