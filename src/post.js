// Post-processing for the main view, on Graphics: High only (#9). Auto, Low and the light
// (MOBILE) profile draw the scene straight to the screen, as before.
//  - The scene is drawn into a half-float target (linear, before tone mapping), then the
//    passes run on it and the last one tone maps to the screen (RenderPipeline's output
//    transform, with the renderer's exposure).
//  - Only the main view goes through it. The mirrors, the incident monitor and the director
//    feeds render their own targets with plain renderer.render calls, as before.
// ?post=0 turns it off on High, to compare the two on one build.
import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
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
    this.scenePass = pass(scene, camera);
    this.pipeline = new THREE.RenderPipeline(renderer, this.scenePass);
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
