/**
 * Renderer and scene setup (layer 1).
 *
 * Deliberately small: no post-processing, one directional light with a shadow
 * box that follows the camera's focus and grows with the zoom, and a light fog
 * past the far edge of the view.
 */

import * as THREE from 'three';

import { CAMERA, RENDER } from '../config/game.config.ts';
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

export const createRenderer = (canvas: HTMLCanvasElement) => {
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

  const fog = new THREE.Fog(FOG_COLOR, CAMERA.DISTANCE, CAMERA.DISTANCE * 2);
  scene.fog = fog;

  const hemisphere = new THREE.HemisphereLight(0xb6c1c6, 0x45463d, 0.75);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight(0xffeeda, 2.3);
  // Always a caster: whether shadows are drawn is shadowMap.enabled, which the
  // player can toggle at runtime (F4).
  sun.castShadow = true;
  sun.shadow.mapSize.set(RENDER.SHADOW_MAP_SIZE, RENDER.SHADOW_MAP_SIZE);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 3000;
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
  // Far enough out that a mountain beside the focus still sits inside the
  // shadow camera's depth range.
  const sunOffset = new THREE.Vector3(-150, 110, -110).multiplyScalar(8);

  // The shadow camera's axes, as three builds them when it looks from the sun
  // at its target: z towards the sun, x and y across the shadow map.
  const lightZ = sunOffset.clone().normalize();
  const lightX = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), lightZ).normalize();
  const lightY = new THREE.Vector3().crossVectors(lightZ, lightX);
  const snapped = new THREE.Vector3();

  let shadowExtent = RENDER.SHADOW_EXTENT;

  /**
   * Sizes the shadow box to the view and the fog to its far edge.
   * The box grows in steps of a quarter, so a zoom does not resample every
   * shadow on every frame, up to MAX_SHADOW_EXTENT: zoomed all the way out the
   * edges of the view go without shadows rather than all of it going blurry.
   * (Turning the caster off instead would recompile every shader.)
   * @param viewSize camera frustum height, meters
   * @param aspect width / height
   */
  const fitView = (viewSize: number, aspect: number): void => {
    const wanted = Math.max(RENDER.SHADOW_EXTENT, viewSize * Math.max(1, aspect) * RENDER.SHADOW_EXTENT_PER_VIEW);
    const step = RENDER.SHADOW_EXTENT * 0.25;
    const extent = Math.min(RENDER.MAX_SHADOW_EXTENT, Math.ceil(wanted / step) * step);
    if (extent !== shadowExtent) {
      shadowExtent = extent;
      sun.shadow.camera.left = -extent;
      sun.shadow.camera.right = extent;
      sun.shadow.camera.top = extent;
      sun.shadow.camera.bottom = -extent;
      // Required: three only rebuilds the shadow frustum from these values here.
      sun.shadow.camera.updateProjectionMatrix();
    }
    // Ground at the top of the screen lies deeper than the focus by
    // half the view height times cot(pitch): the fog starts past it.
    const reach = (viewSize / 2) / Math.tan(CAMERA.PITCH);
    fog.near = CAMERA.DISTANCE + reach * RENDER.FOG_NEAR_FACTOR;
    fog.far = CAMERA.DISTANCE + reach * RENDER.FOG_FAR_FACTOR;
  };

  /**
   * Keeps the shadow box around the camera's focus: shadow cost stays constant.
   *
   * The box moves only in whole texels of the shadow map. Sliding it smoothly
   * re-samples every shadow edge each frame, and their stair steps shimmer
   * while the camera pans.
   */
  const followSun = (target: THREE.Vector3) => {
    const texel = (2 * shadowExtent) / sun.shadow.mapSize.x;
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

  return { renderer, scene, sun, followSun, fitView, resize, gpu };
};
