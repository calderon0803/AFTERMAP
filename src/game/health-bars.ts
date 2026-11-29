/**
 * Health bars floating over characters.
 *
 * One draw call for all of them: a single quad instanced per bar, with the
 * bar's anchor and health fraction as instance attributes. The vertex shader
 * turns each quad to face the camera, and the fragment shader draws the frame,
 * the empty track and the fill, so nothing is rebuilt when health changes.
 *
 * Bars keep a minimum size on screen: zoomed out, a zombie is a handful of
 * pixels tall, but its bar stays readable.
 */

import * as THREE from 'three';

import { HEALTH_BARS } from '../config/game.config.ts';

const vertexShader = /* glsl */ `
  attribute vec3 aAnchor;
  attribute float aHealth;
  uniform vec2 uSize;
  varying vec2 vUv;
  varying float vHealth;

  void main() {
    // Billboard: offset the corner in view space, so the bar always faces the camera.
    vec4 view = modelViewMatrix * vec4(aAnchor, 1.0);
    view.xy += position.xy * uSize;
    gl_Position = projectionMatrix * view;
    vUv = uv;
    vHealth = aHealth;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec2 uSize;
  uniform float uBorder;
  uniform vec3 uFrame;
  uniform vec3 uTrack;
  uniform vec3 uHigh;
  uniform vec3 uMid;
  uniform vec3 uLow;
  varying vec2 vUv;
  varying float vHealth;

  void main() {
    vec2 border = uBorder / uSize;
    if (vUv.x < border.x || vUv.x > 1.0 - border.x || vUv.y < border.y || vUv.y > 1.0 - border.y) {
      gl_FragColor = vec4(uFrame, 0.9);
      return;
    }
    float x = (vUv.x - border.x) / (1.0 - 2.0 * border.x);
    // Green while healthy, through yellow, to red when nearly dead.
    vec3 fill = vHealth > 0.5 ? mix(uMid, uHigh, (vHealth - 0.5) * 2.0) : mix(uLow, uMid, vHealth * 2.0);
    gl_FragColor = x <= vHealth ? vec4(fill, 1.0) : vec4(uTrack, 0.8);
  }
`;

/** Colours go to the shader as they are written: the bars are UI, not lit scenery. */
const rgb = (hex: number): THREE.Vector3 => {
  const color = new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);
  return new THREE.Vector3(color.r, color.g, color.b);
};

export const createHealthBars = (scene: THREE.Scene, capacity: number) => {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.setAttribute('uv', quad.getAttribute('uv'));

  const anchors = new Float32Array(capacity * 3);
  const health = new Float32Array(capacity);
  const anchorAttribute = new THREE.InstancedBufferAttribute(anchors, 3).setUsage(THREE.DynamicDrawUsage);
  const healthAttribute = new THREE.InstancedBufferAttribute(health, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aAnchor', anchorAttribute);
  geometry.setAttribute('aHealth', healthAttribute);
  geometry.instanceCount = 0;

  const uniforms = {
    uSize: { value: new THREE.Vector2(HEALTH_BARS.WIDTH, HEALTH_BARS.HEIGHT) },
    uBorder: { value: 0.02 },
    uFrame: { value: rgb(HEALTH_BARS.FRAME_COLOR) },
    uTrack: { value: rgb(HEALTH_BARS.TRACK_COLOR) },
    uHigh: { value: rgb(HEALTH_BARS.HIGH_COLOR) },
    uMid: { value: rgb(HEALTH_BARS.MID_COLOR) },
    uLow: { value: rgb(HEALTH_BARS.LOW_COLOR) },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  // Anchors are per instance, so the geometry's bounds mean nothing.
  mesh.frustumCulled = false;
  // After the characters, so a bar is never hidden behind its own head.
  mesh.renderOrder = 1;
  scene.add(mesh);

  let count = 0;

  return {
    /** Starts a frame's bars. */
    begin: () => {
      count = 0;
    },

    /**
     * Adds a bar centred on a point.
     * @param fraction health left, 0 to 1
     */
    add: (x: number, y: number, z: number, fraction: number) => {
      if (count >= capacity) return;
      anchors[count * 3] = x;
      anchors[count * 3 + 1] = y;
      anchors[count * 3 + 2] = z;
      health[count] = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
      count += 1;
    },

    /**
     * Uploads the frame's bars.
     * @param metersPerPixel world meters one screen pixel covers at the current zoom
     */
    end: (metersPerPixel: number) => {
      geometry.instanceCount = count;
      anchorAttribute.needsUpdate = true;
      healthAttribute.needsUpdate = true;
      uniforms.uSize.value.set(
        Math.max(HEALTH_BARS.WIDTH, HEALTH_BARS.MIN_WIDTH_PX * metersPerPixel),
        Math.max(HEALTH_BARS.HEIGHT, HEALTH_BARS.MIN_HEIGHT_PX * metersPerPixel),
      );
      uniforms.uBorder.value = Math.max(HEALTH_BARS.BORDER, metersPerPixel);
    },

    dispose: () => {
      scene.remove(mesh);
      geometry.dispose();
      quad.dispose();
      material.dispose();
    },
  };
};
