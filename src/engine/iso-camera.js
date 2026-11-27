/**
 * Isometric camera.
 *
 * Orthographic projection with a fixed pitch (the true isometric angle,
 * atan(1/sqrt(2)) = 35.264°) and a yaw that snaps to 45° + 90° steps.
 * Zoom changes the size of the ortho frustum, in meters, which keeps the
 * isometric look at every zoom level, unlike moving a perspective camera.
 */

import * as THREE from 'three';

import { CAMERA } from '../config/game.config.js';

/**
 * Frame-rate independent exponential smoothing.
 * @param {number} current
 * @param {number} target
 * @param {number} lambda
 * @param {number} dt
 * @returns {number}
 */
const damp = (current, target, lambda, dt) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));

/**
 * @param {number} aspect
 */
export const createIsoCamera = (aspect) => {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, CAMERA.DISTANCE * 3);

  let viewSize = CAMERA.VIEW_SIZE;
  let targetViewSize = CAMERA.VIEW_SIZE;
  let yaw = CAMERA.YAW;
  let targetYaw = CAMERA.YAW;
  let currentAspect = aspect;

  const target = new THREE.Vector3();
  const smoothedTarget = new THREE.Vector3();
  const offset = new THREE.Vector3();

  const applyFrustum = () => {
    const halfHeight = viewSize / 2;
    // A resize while the canvas is hidden can report a height of 0, and an
    // aspect of NaN silently blanks the whole view: the projection matrix stops
    // producing finite coordinates and nothing is drawn.
    const halfWidth = halfHeight * (Number.isFinite(currentAspect) ? currentAspect : 1);
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
  };

  const place = () => {
    const cosPitch = Math.cos(CAMERA.PITCH);
    offset.set(
      Math.sin(yaw) * cosPitch,
      Math.sin(CAMERA.PITCH),
      Math.cos(yaw) * cosPitch,
    );
    camera.position.copy(smoothedTarget).addScaledVector(offset, CAMERA.DISTANCE);
    camera.lookAt(smoothedTarget);
  };

  applyFrustum();
  place();

  return {
    camera,

    /** @param {THREE.Vector3} position */
    setTarget: (position) => {
      target.copy(position);
    },

    /** @param {THREE.Vector3} position */
    snapTo: (position) => {
      target.copy(position);
      smoothedTarget.copy(position);
      place();
    },

    /** @param {number} steps -1 or 1 */
    rotate: (steps) => {
      targetYaw += (steps * Math.PI) / 2;
    },

    /** @param {number} direction -1 zoom out, 1 zoom in */
    zoom: (direction) => {
      targetViewSize = THREE.MathUtils.clamp(
        targetViewSize * (direction > 0 ? 1 / CAMERA.ZOOM_STEP : CAMERA.ZOOM_STEP),
        CAMERA.MIN_VIEW_SIZE,
        CAMERA.MAX_VIEW_SIZE,
      );
    },

    /** @param {number} aspectRatio */
    resize: (aspectRatio) => {
      if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return;
      currentAspect = aspectRatio;
      applyFrustum();
    },

    /** @param {number} dt */
    update: (dt) => {
      smoothedTarget.x = damp(smoothedTarget.x, target.x, CAMERA.FOLLOW_LAMBDA, dt);
      smoothedTarget.y = damp(smoothedTarget.y, target.y, CAMERA.FOLLOW_LAMBDA, dt);
      smoothedTarget.z = damp(smoothedTarget.z, target.z, CAMERA.FOLLOW_LAMBDA, dt);

      const previousViewSize = viewSize;
      viewSize = damp(viewSize, targetViewSize, CAMERA.ZOOM_LAMBDA, dt);
      if (Math.abs(viewSize - previousViewSize) > 1e-4) applyFrustum();

      yaw = damp(yaw, targetYaw, CAMERA.ROTATE_LAMBDA, dt);
      place();
    },

    /** Current yaw, needed to map input to world directions. */
    getYaw: () => yaw,
    getViewSize: () => viewSize,
  };
};
