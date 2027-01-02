import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type ScultaPlantModelId =
  | 'rhizome_buce'
  | 'rhizome_anubias'
  | 'leaf_anubias'
  | 'leaf_buce'
  | 'leaf_sword'
  | 'leaf_fern'
  | 'leaf_lotus'
  | 'moss_cushion';

export interface ScultaMeshData {
  positions: Float32Array;
  normals: Float32Array;
  /** Per-vertex ambient occlusion factor in [0.55..1.0] baked by Sculta vcolor(ao) */
  ao: Float32Array;
  indices: Uint32Array;
  min: THREE.Vector3;
  max: THREE.Vector3;
}

const MODEL_PATHS: Record<ScultaPlantModelId, string> = {
  rhizome_buce: './models/plants/sculta_rhizome_buce.glb',
  rhizome_anubias: './models/plants/sculta_rhizome_anubias.glb',
  leaf_anubias: './models/plants/sculta_leaf_anubias.glb',
  leaf_buce: './models/plants/sculta_leaf_buce.glb',
  leaf_sword: './models/plants/sculta_leaf_sword.glb',
  leaf_fern: './models/plants/sculta_leaf_fern.glb',
  leaf_lotus: './models/plants/sculta_leaf_lotus.glb',
  moss_cushion: './models/plants/sculta_moss_cushion.glb',
};

const ALL_IDS = Object.keys(MODEL_PATHS) as ScultaPlantModelId[];
const MESH_CACHE = new Map<ScultaPlantModelId, ScultaMeshData>();

let loadPromise: Promise<void> | null = null;
let loadedComplete = false;
const readyListeners = new Set<() => void>();

/**
 * Extracts merged local-space positions, unit normals, baked AO, and triangle indices
 * from a loaded Sculta GLTF scene (handling identity or transformed child nodes cleanly).
 */
export function extractScultaMeshDataFromScene(root: THREE.Object3D): ScultaMeshData | null {
  root.updateMatrixWorld(true);

  const posOut: number[] = [];
  const nrmOut: number[] = [];
  const aoOut: number[] = [];
  const idxOut: number[] = [];

  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr || posAttr.count === 0) return;

    const nrmAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const colAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
    const idxAttr = geo.getIndex();

    const baseVert = posOut.length / 3;
    const worldMat = mesh.matrixWorld;
    normalMat.getNormalMatrix(worldMat);

    for (let i = 0; i < posAttr.count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(worldMat);
      posOut.push(tmpV.x, tmpV.y, tmpV.z);
      if (tmpV.x < min.x) min.x = tmpV.x;
      if (tmpV.y < min.y) min.y = tmpV.y;
      if (tmpV.z < min.z) min.z = tmpV.z;
      if (tmpV.x > max.x) max.x = tmpV.x;
      if (tmpV.y > max.y) max.y = tmpV.y;
      if (tmpV.z > max.z) max.z = tmpV.z;

      if (nrmAttr) {
        tmpN.fromBufferAttribute(nrmAttr, i).applyMatrix3(normalMat);
        if (tmpN.lengthSq() < 1e-10) tmpN.set(0, 1, 0);
        else tmpN.normalize();
        nrmOut.push(tmpN.x, tmpN.y, tmpN.z);
      } else {
        nrmOut.push(0, 1, 0);
      }

      if (colAttr) {
        // BufferAttribute.getX automatically normalizes Uint16/Uint8 normalized glTF COLOR_0 to [0..1]
        const lum = (colAttr.getX(i) + colAttr.getY(i) + colAttr.getZ(i)) / 3;
        aoOut.push(Math.max(0.55, Math.min(1.0, Number.isFinite(lum) ? lum : 1.0)));
      } else {
        aoOut.push(1.0);
      }
    }

    if (idxAttr) {
      for (let i = 0; i < idxAttr.count; i++) {
        idxOut.push(baseVert + idxAttr.getX(i));
      }
    } else {
      for (let i = 0; i < posAttr.count; i++) {
        idxOut.push(baseVert + i);
      }
    }
  });

  if (posOut.length === 0 || idxOut.length === 0) return null;

  return {
    positions: new Float32Array(posOut),
    normals: new Float32Array(nrmOut),
    ao: new Float32Array(aoOut),
    indices: new Uint32Array(idxOut),
    min,
    max,
  };
}

export function getScultaPlantMesh(id: ScultaPlantModelId): ScultaMeshData | null {
  return MESH_CACHE.get(id) ?? null;
}

export function hasAllScultaPlantModelsLoaded(): boolean {
  return loadedComplete && MESH_CACHE.size === ALL_IDS.length;
}

/**
 * Registers a pre-parsed Sculta mesh (used by headless Node verification tests).
 */
export function registerScultaPlantMesh(id: ScultaPlantModelId, data: ScultaMeshData): void {
  MESH_CACHE.set(id, data);
  if (MESH_CACHE.size === ALL_IDS.length) {
    loadedComplete = true;
  }
}

/**
 * Asynchronously preloads all 8 compact watertight Sculta botanical .glb archetypes
 * (total ~84 KB) via GLTFLoader. Safe in headless/offline environments (falls back gracefully).
 */
export function preloadScultaPlantModels(onReady?: () => void): Promise<void> {
  if (onReady) {
    if (loadedComplete) {
      onReady();
    } else {
      readyListeners.add(onReady);
    }
  }

  if (loadPromise) return loadPromise;

  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    loadedComplete = MESH_CACHE.size === ALL_IDS.length;
    loadPromise = Promise.resolve();
    return loadPromise;
  }

  const loader = new GLTFLoader();
  loadPromise = Promise.all(
    ALL_IDS.map(async (id) => {
      if (MESH_CACHE.has(id)) return;
      try {
        const gltf = await loader.loadAsync(MODEL_PATHS[id]);
        const parsed = extractScultaMeshDataFromScene(gltf.scene);
        if (parsed) {
          MESH_CACHE.set(id, parsed);
        }
      } catch {
        // Offline / test fallback: keep procedural geometry seamlessly
      }
    })
  ).then(() => {
    loadedComplete = true;
    const listeners = Array.from(readyListeners);
    readyListeners.clear();
    for (const cb of listeners) {
      try {
        cb();
      } catch {
        // Ignore listener errors
      }
    }
  });

  return loadPromise;
}
