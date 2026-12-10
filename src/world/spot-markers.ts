/**
 * Icons over the open-air leisure places of the municipality (playgrounds,
 * pitches, parks...): a sprite each, the same few pixels whatever the zoom,
 * that a click can pick. Too many to read from far away, so they hide when
 * the view is wide.
 */

import * as THREE from 'three';
import { GAME_ICONS } from '../ui/game-icons.ts';

export type SpotMarker = { x: number; z: number; icon: string; color: string };

/** Size of an icon on screen, pixels. */
const ICON_PIXELS = 26;
/** Above this view size (meters on screen), the icons hide. */
const MAX_VIEW = 1600;
/** Texture side, pixels. */
const TEXTURE = 64;

export const createSpotMarkers = (scene: THREE.Scene, heightAt: (x: number, z: number) => number | null) => {
  const group = new THREE.Group();
  group.name = 'spot-markers';
  scene.add(group);
  const materials = new Map<string, THREE.SpriteMaterial>();
  let sprites: THREE.Sprite[] = [];
  /** Sprites still waiting for their ground to load. */
  let floating: THREE.Sprite[] = [];

  /** A round badge in the kind's colour with the icon on it. */
  const materialOf = (name: string, color: string): THREE.SpriteMaterial => {
    const key = `${name}|${color}`;
    const known = materials.get(key);
    if (known) return known;
    const canvas = document.createElement('canvas');
    canvas.width = TEXTURE;
    canvas.height = TEXTURE;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    const middle = TEXTURE / 2;
    context.beginPath();
    context.arc(middle, middle, middle - 3, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
    context.lineWidth = 3;
    context.strokeStyle = 'rgba(20, 22, 20, 0.85)';
    context.stroke();
    const paths = (GAME_ICONS as Record<string, readonly string[]>)[name] ?? [];
    const scale = (TEXTURE * 0.56) / 512;
    context.translate(middle - 256 * scale, middle - 256 * scale);
    context.scale(scale, scale);
    context.fillStyle = '#1b1d1a';
    for (const path of paths) context.fill(new Path2D(path));
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({ map: texture, fog: false, depthWrite: false });
    materials.set(key, material);
    return material;
  };

  const ground = (sprite: THREE.Sprite): boolean => {
    const height = heightAt(sprite.position.x, sprite.position.z);
    if (height === null) return false;
    sprite.position.y = height + 1;
    return true;
  };

  return {
    /** Replaces the icons; each sprite remembers its index in `markers`. */
    set: (markers: SpotMarker[]): void => {
      for (const sprite of sprites) group.remove(sprite);
      sprites = markers.map((marker, index) => {
        const sprite = new THREE.Sprite(materialOf(marker.icon, marker.color));
        sprite.center.set(0.5, 0);
        sprite.position.set(marker.x, 0, marker.z);
        sprite.userData.spot = index;
        sprite.renderOrder = 2;
        group.add(sprite);
        return sprite;
      });
      floating = sprites.filter((sprite) => !ground(sprite));
    },

    /**
     * Keeps the icons the same size on screen and on the ground.
     * @param viewSize meters the view spans vertically
     * @param screenHeight canvas height, pixels
     */
    update: (viewSize: number, screenHeight: number): void => {
      group.visible = viewSize <= MAX_VIEW;
      if (!group.visible) return;
      const size = (ICON_PIXELS * viewSize) / Math.max(1, screenHeight);
      for (const sprite of sprites) sprite.scale.set(size, size, 1);
      if (floating.length > 0) floating = floating.filter((sprite) => !ground(sprite));
    },

    pickables: (): THREE.Object3D[] => (group.visible ? sprites : []),

    /** Index of the marker a raycast hit, or null. */
    spotAt: (hit: THREE.Intersection): number | null =>
      typeof hit.object.userData.spot === 'number' ? (hit.object.userData.spot as number) : null,

    dispose: (): void => {
      scene.remove(group);
      for (const material of materials.values()) {
        material.map?.dispose();
        material.dispose();
      }
      materials.clear();
      sprites = [];
      floating = [];
    },
  };
};
