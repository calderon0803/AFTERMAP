/**
 * Shared world materials.
 *
 * One material per layer for the whole world: colour variety comes from vertex
 * colours baked in the worker, so adding chunks never adds materials or shader
 * programs.
 */

import * as THREE from 'three';

export const createWorldMaterials = (): { buildings: THREE.Material, roads: THREE.Material, areas: THREE.Material, dispose: () => void } => {
  const buildings = new THREE.MeshLambertMaterial({ vertexColors: true });
  const roads = new THREE.MeshLambertMaterial({ vertexColors: true });
  const areas = new THREE.MeshLambertMaterial({ vertexColors: true });

  return {
    buildings,
    roads,
    areas,
    dispose: () => {
      buildings.dispose();
      roads.dispose();
      areas.dispose();
    },
  };
};
