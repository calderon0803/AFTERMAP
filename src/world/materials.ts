/**
 * Shared world materials.
 *
 * One material per layer for the whole world: colour variety comes from vertex
 * colours baked in the worker, so adding chunks never adds materials or shader
 * programs.
 *
 * Every layer also knows the municipality the player governs (the territory):
 * outside it, colours are washed out and darkened, and its edge is drawn as a
 * thin line of constant screen width. The territory is a mask texture laid on
 * the ground plane (src/world/territory-mask.ts) sampled by world position, so
 * it costs one texture fetch per pixel and nothing per chunk.
 *
 * A second texture over the same ground can tint the municipality with a map
 * layer (src/world/coverage-layer.ts): the coverage of its services.
 */

import * as THREE from 'three';

import { TERRITORY } from '../config/game.config.ts';

/** Where the territory mask lies on the ground. */
export type TerritoryMask = {
  texture: THREE.Texture;
  /** World x, z of the texture's corner (u = 0, v = 0). */
  min: { x: number; z: number };
  /** World meters the texture spans. */
  size: { x: number; z: number };
};

const VERTEX_DECLARATIONS = 'varying vec2 vTerritoryXZ;\n';

const FRAGMENT_DECLARATIONS = `
varying vec2 vTerritoryXZ;
uniform sampler2D uTerritory;
uniform vec2 uTerritoryMin;
uniform vec2 uTerritorySize;
uniform float uTerritoryOn;
uniform vec3 uTerritoryEdge;
uniform float uTerritoryDim;
uniform sampler2D uLayer;
uniform float uLayerOn;
`;

// After the lit colour is known, before fog: fog then covers both sides alike.
const FRAGMENT_TERRITORY = `
#include <opaque_fragment>
{
  vec2 territoryUv = (vTerritoryXZ - uTerritoryMin) / uTerritorySize;
  float inBox = step(0.0, territoryUv.x) * step(0.0, territoryUv.y) * step(territoryUv.x, 1.0) * step(territoryUv.y, 1.0);
  float inside = mix(1.0, texture2D(uTerritory, clamp(territoryUv, 0.0, 1.0)).r * inBox, uTerritoryOn);
  // The map layer: its colour, lit like the surface it lands on.
  vec4 layer = texture2D(uLayer, clamp(territoryUv, 0.0, 1.0));
  float shade = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, layer.rgb * (0.35 + 1.1 * shade), uLayerOn * layer.a * inBox * 0.6);
  float grey = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
  vec3 outsideColor = mix(vec3(grey), gl_FragColor.rgb, 0.3) * uTerritoryDim;
  gl_FragColor.rgb = mix(outsideColor, gl_FragColor.rgb, smoothstep(0.25, 0.75, inside));
  // The mask goes from 0 to 1 across one texel: fwidth keeps the line a couple
  // of pixels wide at every zoom.
  float edge = 1.0 - smoothstep(0.0, 1.5 * fwidth(inside) + 1e-4, abs(inside - 0.5));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uTerritoryEdge, edge * uTerritoryOn * 0.9);
}
`;

export const createWorldMaterials = () => {
  // A white pixel: everything counts as inside until a territory is set.
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.needsUpdate = true;

  const uniforms = {
    uTerritory: { value: blank as THREE.Texture },
    uTerritoryMin: { value: new THREE.Vector2() },
    uTerritorySize: { value: new THREE.Vector2(1, 1) },
    uTerritoryOn: { value: 0 },
    uTerritoryEdge: { value: new THREE.Color(TERRITORY.EDGE_COLOR) },
    uTerritoryDim: { value: TERRITORY.OUTSIDE_DIM },
    uLayer: { value: blank as THREE.Texture },
    uLayerOn: { value: 0 },
  };

  const withTerritory = (material: THREE.MeshLambertMaterial): THREE.MeshLambertMaterial => {
    material.onBeforeCompile = (shader) => {
      // Shared uniform objects: setting the territory once updates every layer.
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = VERTEX_DECLARATIONS + shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvTerritoryXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
      );
      shader.fragmentShader = FRAGMENT_DECLARATIONS + shader.fragmentShader.replace('#include <opaque_fragment>', FRAGMENT_TERRITORY);
    };
    material.customProgramCacheKey = () => 'territory';
    return material;
  };

  const buildings = withTerritory(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const roads = withTerritory(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const areas = withTerritory(new THREE.MeshLambertMaterial({ vertexColors: true }));

  return {
    buildings,
    roads,
    areas,

    /** Lays the governed municipality on every layer; null shows the whole world alike. */
    setTerritory: (mask: TerritoryMask | null): void => {
      uniforms.uTerritoryOn.value = mask ? 1 : 0;
      uniforms.uTerritory.value = mask ? mask.texture : blank;
      if (mask) {
        uniforms.uTerritoryMin.value.set(mask.min.x, mask.min.z);
        uniforms.uTerritorySize.value.set(mask.size.x, mask.size.z);
      }
    },

    /**
     * Tints the ground with a map layer laid over the territory's box; null
     * takes it away. Needs the territory set: the layer shares its placement.
     */
    setLayer: (texture: THREE.Texture | null): void => {
      uniforms.uLayerOn.value = texture ? 1 : 0;
      uniforms.uLayer.value = texture ?? blank;
    },

    dispose: () => {
      buildings.dispose();
      roads.dispose();
      areas.dispose();
      blank.dispose();
    },
  };
};

export type WorldMaterials = ReturnType<typeof createWorldMaterials>;
