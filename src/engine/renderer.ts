/**
 * Renderer and scene setup (layer 1).
 *
 * Deliberately small: no post-processing, one directional light with a shadow
 * box that follows the player, and fog tied to the streaming radius so chunks
 * fade in instead of popping at the edge of the loaded area.
 */

import * as THREE from 'three';

import { RENDER, STREAMING } from '../config/game.config.ts';
import { FOG_COLOR, SKY_COLOR } from '../world/palette.ts';

/** Renderer strings of WebGL implementations that run on the CPU. */
const SOFTWARE_RENDERERS = /swiftshader|llvmpipe|softpipe|software|basic render driver|microsoft basic|warp/i;

/**
 * Which GPU the browser renders with. Probed on a throwaway canvas because the
 * answer decides how the real context is created (MSAA cannot change later).
 */
export const detectGpu = (): { name: string, software: boolean } => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return { name: 'sin WebGL2', software: true };
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const raw = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  // "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002488) Direct3D11 ...)" -> the model.
  const angle = /^ANGLE \([^,]*,\s*([^,]+?)(?:\s*\(0x[0-9a-f]+\))?(?:\s+Direct3D.*|\s+OpenGL.*|\s+Vulkan.*)?,/i.exec(raw);
  return { name: (angle ? angle[1] : raw).trim(), software: SOFTWARE_RENDERERS.test(raw) };
};

export const createRenderer = (canvas: HTMLCanvasElement, chunkSize: number) => {
  const gpu = detectGpu();
  const quality = gpu.software
    ? { maxPixelRatio: RENDER.SOFTWARE.PIXEL_RATIO, antialias: RENDER.SOFTWARE.ANTIALIAS, shadows: RENDER.SOFTWARE.SHADOWS }
    : { maxPixelRatio: RENDER.MAX_PIXEL_RATIO, antialias: true, shadows: RENDER.SHADOWS };
  const pixelRatio = () =>
    gpu.software ? quality.maxPixelRatio : Math.min(window.devicePixelRatio, quality.maxPixelRatio);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: quality.antialias,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = quality.shadows;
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
  // Always a caster: whether shadows are drawn is shadowMap.enabled, which the
  // player can toggle at runtime.
  sun.castShadow = true;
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

  // The shadow camera's axes, as three builds them when it looks from the sun
  // at its target: z towards the sun, x and y across the shadow map.
  const lightZ = sunOffset.clone().normalize();
  const lightX = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), lightZ).normalize();
  const lightY = new THREE.Vector3().crossVectors(lightZ, lightX);
  const snapped = new THREE.Vector3();

  /**
   * Keeps the shadow box around the player: shadow cost stays constant.
   *
   * The box moves only in whole texels of the shadow map. Sliding it smoothly
   * re-samples every shadow edge each frame, and their stair steps shimmer
   * while the player walks.
   */
  const followSun = (target: THREE.Vector3) => {
    const texel = (2 * RENDER.SHADOW_EXTENT) / sun.shadow.mapSize.x;
    const snap = (value: number): number => Math.round(value / texel) * texel;
    snapped
      .copy(lightX)
      .multiplyScalar(snap(target.dot(lightX)))
      .addScaledVector(lightY, snap(target.dot(lightY)))
      .addScaledVector(lightZ, target.dot(lightZ));
    sun.target.position.copy(snapped);
    sun.target.updateMatrixWorld();
    sun.position.copy(snapped).add(sunOffset);
  };

  const resize = (camera: { resize: (aspectRatio: number) => void }): void => {
    // Ignore the zero-sized resize a hidden canvas reports.
    if (window.innerWidth === 0 || window.innerHeight === 0) return;
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setPixelRatio(pixelRatio());
    camera.resize(window.innerWidth / window.innerHeight);
  };

  return { renderer, scene, sun, followSun, resize, gpu };
};
