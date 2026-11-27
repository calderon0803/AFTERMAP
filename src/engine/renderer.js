/**
 * Renderer and scene setup (layer 1).
 *
 * Deliberately small: no post-processing, one directional light with a shadow
 * box that follows the player, and fog tied to the streaming radius so chunks
 * fade in instead of popping at the edge of the loaded area.
 */

import * as THREE from 'three';

import { RENDER, STREAMING } from '../config/game.config.js';
import { FOG_COLOR, SKY_COLOR } from '../world/palette.js';

/**
 * @param {HTMLCanvasElement} canvas
 * @param {number} chunkSize
 */
export const createRenderer = (canvas, chunkSize) => {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, RENDER.MAX_PIXEL_RATIO));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = RENDER.SHADOWS;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_COLOR);

  const viewDistance = STREAMING.LOAD_RADIUS * chunkSize;
  scene.fog = new THREE.Fog(
    FOG_COLOR,
    viewDistance * RENDER.FOG_NEAR_FACTOR,
    viewDistance * RENDER.FOG_FAR_FACTOR,
  );

  const hemisphere = new THREE.HemisphereLight(0xb6c1c6, 0x45463d, 0.75);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight(0xffeeda, 2.3);
  sun.castShadow = RENDER.SHADOWS;
  sun.shadow.mapSize.set(RENDER.SHADOW_MAP_SIZE, RENDER.SHADOW_MAP_SIZE);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 600;
  sun.shadow.camera.left = -RENDER.SHADOW_EXTENT;
  sun.shadow.camera.right = RENDER.SHADOW_EXTENT;
  sun.shadow.camera.top = RENDER.SHADOW_EXTENT;
  sun.shadow.camera.bottom = -RENDER.SHADOW_EXTENT;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  // Required: three only rebuilds the shadow frustum from these values here.
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  // Low sun, roughly 27 degrees. A high sun drops its shadows behind the
  // buildings, where an isometric camera never sees them.
  const sunOffset = new THREE.Vector3(-150, 110, -110);

  /**
   * Keeps the shadow box around the player: shadow cost stays constant.
   * @param {THREE.Vector3} target
   */
  const followSun = (target) => {
    sun.target.position.copy(target);
    sun.target.updateMatrixWorld();
    sun.position.copy(target).add(sunOffset);
  };

  const resize = (camera) => {
    // Ignore the zero-sized resize a hidden canvas reports.
    if (window.innerWidth === 0 || window.innerHeight === 0) return;
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, RENDER.MAX_PIXEL_RATIO));
    camera.resize(window.innerWidth / window.innerHeight);
  };

  return { renderer, scene, sun, followSun, resize };
};
