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
//  - Only the main view goes through it. The mirrors, the incident monitor and the director
//    feeds render their own targets with plain renderer.render calls, as before.
// ?post=0 turns it off on High; ?aa=smaa or ?aa=msaa swaps the anti-aliasing (to compare).
import * as THREE from 'three/webgpu';
import { pass, mrt, output, velocity, renderOutput } from 'three/tsl';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { GRAPHICS, MOBILE } from './quality.js';

const params = new URLSearchParams(location.search);

/** The post-processing pipeline for the main view, or null where it's off (anything but High). */
export function createPost(renderer, scene, camera) {
  if (GRAPHICS !== 'high' || MOBILE || params.get('post') === '0') return null;
  return new Post(renderer, scene, camera);
}

class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    const aa = ['smaa', 'msaa'].includes(params.get('aa')) ? params.get('aa') : 'traa';
    this.aa = aa;
    // MSAA only for ?aa=msaa (the renderer's own 4x); TRAA must have it off
    this.scenePass = pass(scene, camera, aa === 'msaa' ? {} : { samples: 0 });
    // reversed-Z: a float depth buffer. PassNode sets this in setup(), but compile() can run
    // first and create the texture with the default format (TRAA's depth copy then fails).
    if (renderer.reversedDepthBuffer) this.scenePass.renderTarget.depthTexture.type = THREE.FloatType;
    this.pipeline = new THREE.RenderPipeline(renderer);
    const color = this.scenePass.getTextureNode('output');
    if (aa === 'traa') {
      this.scenePass.setMRT(mrt({ output, velocity }));
      const depth = this.scenePass.getTextureNode('depth');
      this.pipeline.outputNode = traa(color, depth, this.scenePass.getTextureNode('velocity'), camera);
    } else if (aa === 'smaa') {
      // SMAA finds edges in the displayed image: tone map first
      this.pipeline.outputColorTransform = false;
      this.pipeline.outputNode = smaa(renderOutput(color));
    } else {
      this.pipeline.outputNode = color;
    }
  }

  /** Draw the main view (in place of renderer.render(scene, camera)). */
  render() {
    this.pipeline.render();
  }

  /** Build the scene pass's shaders ahead of the first frame (behind the loading screen). */
  async compile() {
    await this.scenePass.compileAsync(this.renderer);
  }
}
