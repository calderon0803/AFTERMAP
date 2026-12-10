/**
 * Isometric camera.
 *
 * Orthographic projection with a fixed pitch (the true isometric angle,
 * atan(1/sqrt(2)) = 35.264°) and a yaw that snaps to 45° + 90° steps.
 * Zoom changes the size of the ortho frustum, in meters, which keeps the
 * isometric look at every zoom level, unlike moving a perspective camera.
 *
 * There is no character to follow: the camera's focus is a point on the
 * ground the player pans around (keys or dragging), kept within the bounds of
 * the municipality they govern.
 */

import * as THREE from 'three';

import { CAMERA } from '../config/game.config.ts';
import type { WorldBounds } from '../shared/types.ts';

/**
 * Frame-rate independent exponential smoothing.
 */
const damp = (current: number, target: number, lambda: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));

export const createIsoCamera = (aspect: number) => {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, CAMERA.DISTANCE * 3);

  let viewSize = CAMERA.VIEW_SIZE;
  let targetViewSize = CAMERA.VIEW_SIZE;
  let yaw = CAMERA.YAW;
  let targetYaw = CAMERA.YAW;
  let currentAspect = aspect;
  let bounds: WorldBounds | null = null;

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

  const clampTarget = () => {
    if (!bounds) return;
    const margin = CAMERA.BOUNDS_MARGIN;
    target.x = THREE.MathUtils.clamp(target.x, bounds.minX - margin, bounds.maxX + margin);
    target.z = THREE.MathUtils.clamp(target.z, bounds.minZ - margin, bounds.maxZ + margin);
  };

  /**
   * Moves the focus along the ground, in the camera's own axes.
   * @param right meters towards the right of the screen
   * @param forward meters towards the top of the screen
   */
  const moveFocus = (right: number, forward: number) => {
    // Facing away from the camera's offset: forward is (-sin, -cos), right (cos, -sin).
    const sin = Math.sin(targetYaw);
    const cos = Math.cos(targetYaw);
    target.x += right * cos - forward * sin;
    target.z += -right * sin - forward * cos;
    clampTarget();
  };

  applyFrustum();
  place();

  return {
    camera,

    /** Keeps the focus around this area (the municipality); null frees it. */
    setBounds: (area: WorldBounds | null) => {
      bounds = area;
      clampTarget();
    },

    /** Height of the ground at the focus: the camera orbits a point on it, not at sea level. */
    setGroundHeight: (height: number) => {
      target.y = height;
    },

    snapTo: (position: { x: number; y?: number; z: number }) => {
      target.set(position.x, position.y ?? target.y, position.z);
      clampTarget();
      smoothedTarget.copy(target);
      place();
    },

    /** Glides to a point (a click on the minimap). */
    lookAt: (x: number, z: number) => {
      target.x = x;
      target.z = z;
      clampTarget();
    },

    /**
     * Pans with the keys.
     * @param strafe -1..1, right is positive
     * @param forward -1..1, up the screen is positive
     */
    pan: (strafe: number, forward: number, dt: number, fast: boolean) => {
      const speed = CAMERA.PAN_SPEED * viewSize * (fast ? CAMERA.PAN_FAST : 1) * dt;
      moveFocus(strafe * speed, forward * speed);
    },

    /**
     * Drags the ground along with the pointer.
     * @param dx pointer movement in CSS pixels, right positive
     * @param dy pointer movement in CSS pixels, down positive
     * @param height of the canvas in CSS pixels
     */
    drag: (dx: number, dy: number, height: number) => {
      const metersPerPixel = viewSize / Math.max(1, height);
      // The ground is foreshortened vertically: a pixel up the screen covers more of it.
      moveFocus(-dx * metersPerPixel, (dy * metersPerPixel) / Math.sin(CAMERA.PITCH));
    },

    /** @param steps -1 or 1 */
    rotate: (steps: number) => {
      targetYaw += (steps * Math.PI) / 2;
    },

    /** @param direction -1 zoom out, 1 zoom in */
    zoom: (direction: number) => {
      targetViewSize = THREE.MathUtils.clamp(
        targetViewSize * (direction > 0 ? 1 / CAMERA.ZOOM_STEP : CAMERA.ZOOM_STEP),
        CAMERA.MIN_VIEW_SIZE,
        CAMERA.MAX_VIEW_SIZE,
      );
    },

    /** @param size frustum height in meters, clamped to the zoom range */
    setZoom: (size: number) => {
      targetViewSize = THREE.MathUtils.clamp(size, CAMERA.MIN_VIEW_SIZE, CAMERA.MAX_VIEW_SIZE);
    },

    resize: (aspectRatio: number) => {
      if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return;
      currentAspect = aspectRatio;
      applyFrustum();
    },

    update: (dt: number) => {
      smoothedTarget.x = damp(smoothedTarget.x, target.x, CAMERA.FOLLOW_LAMBDA, dt);
      smoothedTarget.y = damp(smoothedTarget.y, target.y, CAMERA.FOLLOW_LAMBDA, dt);
      smoothedTarget.z = damp(smoothedTarget.z, target.z, CAMERA.FOLLOW_LAMBDA, dt);

      const previousViewSize = viewSize;
      viewSize = damp(viewSize, targetViewSize, CAMERA.ZOOM_LAMBDA, dt);
      if (Math.abs(viewSize - previousViewSize) > 1e-4) applyFrustum();

      yaw = damp(yaw, targetYaw, CAMERA.ROTATE_LAMBDA, dt);
      place();
    },

    /** Where the camera looks, smoothed: what is drawn around and streamed. */
    focus: (): THREE.Vector3 => smoothedTarget,
    /** Where the camera is heading: what is saved. */
    destination: (): THREE.Vector3 => target,
    getYaw: () => yaw,
    getViewSize: () => viewSize,
    getAspect: () => currentAspect,
  };
};

export type IsoCamera = ReturnType<typeof createIsoCamera>;
