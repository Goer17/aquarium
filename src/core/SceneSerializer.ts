import * as THREE from 'three';
import { formatCoreMessage } from '../ui/i18n';
import {
  TANK_PRESETS,
  type AppMode,
  type AquascapeSaveData,
  type BackdropMode,
  type GlueAnchor,
  type IEnvironmentModule,
  type IFaunaModule,
  type IHardscapeModule,
  type IPlantModule,
  type ITankModule,
  type LanguageId,
  type SerializedCustomModelAsset,
  type SerializedFaunaItem,
  type SerializedGlueAnchor,
  type SerializedHardscapeItem,
  type SerializedPlantItem,
  type SerializedVec3,
  type ShowcasePresetId,
  type SubstrateTypeId,
  type TankPresetId,
} from '../types/aquarium';

const VALID_SHOWCASE_PRESETS: ReadonlySet<ShowcasePresetId> = new Set([
  'nature_valley',
  'iwagumi_peaks',
  'dragon_canyon',
  'volcanic_arch',
  'bonsai_forest',
  'amazon_biotope',
  'dutch_garden',
  'nano_zen_cube',
]);

const VALID_SUBSTRATES: ReadonlySet<SubstrateTypeId> = new Set([
  'aqua_soil',
  'stream_sand',
  'pebbles',
  'cosmetic_sand',
  'lava_grit',
]);

const VALID_BACKDROPS: ReadonlySet<BackdropMode> = new Set([
  'transparent',
  'black',
  'custom',
]);

function round5(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100000) / 100000;
}

export function vec3ToTuple(v: THREE.Vector3 | { x: number; y: number; z: number }): SerializedVec3 {
  return [round5(v.x), round5(v.y), round5(v.z)];
}

export function tupleToVec3(t: SerializedVec3): THREE.Vector3 {
  return new THREE.Vector3(
    Number.isFinite(t[0]) ? t[0] : 0,
    Number.isFinite(t[1]) ? t[1] : 0,
    Number.isFinite(t[2]) ? t[2] : 0
  );
}

export function serializeGlueAnchor(anchor?: GlueAnchor): SerializedGlueAnchor | undefined {
  if (!anchor) return undefined;
  return {
    parentHardscapeId: anchor.parentHardscapeId,
    localPosition: vec3ToTuple(anchor.localPosition),
    localNormal: vec3ToTuple(anchor.localNormal),
  };
}

export function deserializeGlueAnchor(
  raw?: SerializedGlueAnchor,
  uidRemap?: Map<string, string>
): GlueAnchor | undefined {
  if (!raw || !raw.parentHardscapeId) return undefined;
  const parentId = uidRemap?.get(raw.parentHardscapeId) ?? raw.parentHardscapeId;
  return {
    parentHardscapeId: parentId,
    localPosition: tupleToVec3(raw.localPosition),
    localNormal: tupleToVec3(raw.localNormal).normalize(),
  };
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('无法读取文件 DataURL'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

export async function fileToBase64Payload(file: File): Promise<SerializedCustomModelAsset> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return {
    fileName: file.name || 'custom_model.glb',
    mimeType: file.type || 'model/gltf-binary',
    base64: btoa(binary),
  };
}

export function base64PayloadToFile(payload: SerializedCustomModelAsset): File {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], payload.fileName || 'custom_model.glb', {
    type: payload.mimeType || 'model/gltf-binary',
  });
}

export interface SerializeSceneParams {
  tank: ITankModule;
  environment: IEnvironmentModule;
  hardscape: IHardscapeModule;
  plants: IPlantModule;
  fauna: IFaunaModule;
  appMode: AppMode;
  growthDays: number;
  cameraPosition: THREE.Vector3;
  cameraTarget: THREE.Vector3;
  customBackdropDataUrl: string | null;
  customModelCache: ReadonlyMap<string, SerializedCustomModelAsset>;
  activeShowcasePresetId?: ShowcasePresetId | null;
}

export function serializeAquascapeScene(params: SerializeSceneParams): AquascapeSaveData {
  const spec = params.tank.getSpec();
  const backdropMode = params.tank.getBackdropMode();
  const rawHeights = params.hardscape.exportHeightSnapshot
    ? params.hardscape.exportHeightSnapshot()
    : new Float32Array(0);
  const heightSnapshot = new Array<number>(rawHeights.length);
  for (let i = 0; i < rawHeights.length; i++) {
    heightSnapshot[i] = round5(rawHeights[i]);
  }

  const hardscapeItems: SerializedHardscapeItem[] = params.hardscape
    .getPlacedHardscape()
    .map((h) => {
      const pos = h.mesh ? h.mesh.position : h.position;
      const rot = h.mesh ? h.mesh.rotation : h.rotation;
      const scl = h.mesh ? h.mesh.scale : h.scale;
      const customPayload = h.isCustomModel
        ? params.customModelCache.get(h.uid)
        : undefined;
      return {
        uid: h.uid,
        assetId: h.assetId,
        name: h.name,
        category: h.category,
        position: vec3ToTuple(pos),
        rotation: [round5(rot.x), round5(rot.y), round5(rot.z)],
        scale: vec3ToTuple(scl),
        glueAnchor: serializeGlueAnchor(h.glueAnchor),
        isCustomModel: Boolean(h.isCustomModel),
        customModelPayload: customPayload,
      };
    });

  const plantItems: SerializedPlantItem[] = params.plants
    .getPlacedPlants()
    .map((p) => ({
      uid: p.uid,
      speciesId: p.speciesId,
      category: p.category,
      position: vec3ToTuple(p.position),
      normal: p.normal ? vec3ToTuple(p.normal) : undefined,
      rotationY: round5(p.rotationY),
      scale: round5(p.scale),
      maturity: round5(p.maturity),
      colorFactor: typeof p.colorFactor === 'number' ? round5(p.colorFactor) : undefined,
      trimHeightFactor:
        typeof p.trimHeightFactor === 'number' ? round5(p.trimHeightFactor) : undefined,
      glueAnchor: serializeGlueAnchor(p.glueAnchor),
      isRunnerChild: Boolean(p.isRunnerChild),
    }));

  const faunaItems: SerializedFaunaItem[] = params.fauna
    .getSpawnedFauna()
    .map((f) => ({
      speciesId: f.speciesId,
      category: f.category,
      position: vec3ToTuple(f.position),
    }));

  const waterState = params.environment.getWaterState();

  return {
    format: 'fish-tank-aquascape',
    version: 1,
    exportedAt: new Date().toISOString(),
    tank: {
      presetId: spec.id,
      backdropMode,
      customBackdropDataUrl:
        backdropMode === 'custom' ? params.customBackdropDataUrl : null,
    },
    substrate: {
      type: params.hardscape.getSubstrateType(),
      heightSnapshot,
    },
    hardscape: hardscapeItems,
    plants: {
      growthDays: Math.round(params.growthDays * 100) / 100,
      items: plantItems,
    },
    fauna: faunaItems,
    water: {
      filled: waterState.filled,
      flowStrength: round5(waterState.flowStrength ?? 1.0),
      causticsIntensity: round5(waterState.causticsIntensity ?? 1.0),
      tyndallIntensity: round5(waterState.tyndallIntensity ?? 1.0),
    },
    lighting: {
      mainLight: { ...params.environment.getMainLightConfig() },
      spotlights: params.environment.getSpotlights().map((sp) => ({ ...sp })),
    },
    view: {
      appMode: params.appMode,
      cameraPosition: vec3ToTuple(params.cameraPosition),
      cameraTarget: vec3ToTuple(params.cameraTarget),
    },
    ...(params.activeShowcasePresetId !== undefined
      ? { activeShowcasePresetId: params.activeShowcasePresetId }
      : {}),
  };
}

function isVec3Tuple(v: unknown): v is SerializedVec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    typeof v[0] === 'number' &&
    Number.isFinite(v[0]) &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[1]) &&
    typeof v[2] === 'number' &&
    Number.isFinite(v[2])
  );
}

export function parseAndValidateAquascapeJson(
  jsonText: string,
  lang: LanguageId = 'en'
): AquascapeSaveData {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error(formatCoreMessage(lang, 'errInvalidJson'));
  }

  if (!raw || typeof raw !== 'object') {
    throw new Error(formatCoreMessage(lang, 'errSaveEmpty'));
  }

  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'fish-tank-aquascape') {
    throw new Error(formatCoreMessage(lang, 'errBadFormat'));
  }

  const tankObj = obj.tank as Record<string, unknown> | undefined;
  if (!tankObj || typeof tankObj !== 'object') {
    throw new Error(formatCoreMessage(lang, 'errMissingTank'));
  }
  const presetId = String(tankObj.presetId) as TankPresetId;
  if (!(presetId in TANK_PRESETS)) {
    throw new Error(
      formatCoreMessage(lang, 'errUnsupportedTank', { preset: String(tankObj.presetId) })
    );
  }
  const backdropMode = VALID_BACKDROPS.has(tankObj.backdropMode as BackdropMode)
    ? (tankObj.backdropMode as BackdropMode)
    : 'transparent';

  const subObj = obj.substrate as Record<string, unknown> | undefined;
  const subType =
    subObj && VALID_SUBSTRATES.has(subObj.type as SubstrateTypeId)
      ? (subObj.type as SubstrateTypeId)
      : 'aqua_soil';
  const rawSnap = subObj && Array.isArray(subObj.heightSnapshot) ? subObj.heightSnapshot : [];
  const heightSnapshot: number[] = [];
  for (let i = 0; i < rawSnap.length; i++) {
    const n = Number(rawSnap[i]);
    if (!Number.isFinite(n)) {
      throw new Error(formatCoreMessage(lang, 'errInvalidHeightfield'));
    }
    heightSnapshot.push(n);
  }

  if (!Array.isArray(obj.hardscape)) {
    throw new Error(formatCoreMessage(lang, 'errMissingHardscape'));
  }
  const plantsWrap = obj.plants as Record<string, unknown> | undefined;
  if (!plantsWrap || !Array.isArray(plantsWrap.items)) {
    throw new Error(formatCoreMessage(lang, 'errMissingPlants'));
  }
  if (!Array.isArray(obj.fauna)) {
    throw new Error(formatCoreMessage(lang, 'errMissingFauna'));
  }

  for (const h of obj.hardscape as Array<Record<string, unknown>>) {
    if (!h || typeof h.assetId !== 'string' || !isVec3Tuple(h.position)) {
      throw new Error(formatCoreMessage(lang, 'errCorruptHardscape'));
    }
  }
  for (const p of plantsWrap.items as Array<Record<string, unknown>>) {
    if (!p || typeof p.speciesId !== 'string' || !isVec3Tuple(p.position)) {
      throw new Error(formatCoreMessage(lang, 'errCorruptPlant'));
    }
  }
  for (const f of obj.fauna as Array<Record<string, unknown>>) {
    if (!f || typeof f.speciesId !== 'string' || !isVec3Tuple(f.position)) {
      throw new Error(formatCoreMessage(lang, 'errCorruptFauna'));
    }
  }

  const waterObj = (obj.water ?? {}) as Record<string, unknown>;
  const lightObj = (obj.lighting ?? {}) as Record<string, unknown>;
  const viewObj = (obj.view ?? {}) as Record<string, unknown>;

  return {
    format: 'fish-tank-aquascape',
    version: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    tank: {
      presetId,
      backdropMode,
      customBackdropDataUrl:
        typeof tankObj.customBackdropDataUrl === 'string'
          ? tankObj.customBackdropDataUrl
          : null,
    },
    substrate: {
      type: subType,
      heightSnapshot,
    },
    hardscape: obj.hardscape as SerializedHardscapeItem[],
    plants: {
      growthDays:
        typeof plantsWrap.growthDays === 'number' && Number.isFinite(plantsWrap.growthDays)
          ? Math.max(0, plantsWrap.growthDays)
          : 0,
      items: plantsWrap.items as SerializedPlantItem[],
    },
    fauna: obj.fauna as SerializedFaunaItem[],
    water: {
      filled: typeof waterObj.filled === 'boolean' ? waterObj.filled : true,
      flowStrength:
        typeof waterObj.flowStrength === 'number' && Number.isFinite(waterObj.flowStrength)
          ? waterObj.flowStrength
          : 1.0,
      causticsIntensity:
        typeof waterObj.causticsIntensity === 'number' &&
        Number.isFinite(waterObj.causticsIntensity)
          ? waterObj.causticsIntensity
          : 1.0,
      tyndallIntensity:
        typeof waterObj.tyndallIntensity === 'number' &&
        Number.isFinite(waterObj.tyndallIntensity)
          ? waterObj.tyndallIntensity
          : 1.0,
    },
    lighting: {
      mainLight: (lightObj.mainLight as AquascapeSaveData['lighting']['mainLight']) ?? {
        enabled: true,
        intensity: 1.45,
        colorTempK: 6800,
        colorHex: '#f6fbff',
        fixtureHeight: 0.8,
      },
      spotlights: Array.isArray(lightObj.spotlights)
        ? (lightObj.spotlights as AquascapeSaveData['lighting']['spotlights'])
        : [],
    },
    view: {
      appMode: viewObj.appMode === 'view' ? 'view' : 'scape',
      cameraPosition: isVec3Tuple(viewObj.cameraPosition)
        ? viewObj.cameraPosition
        : [4.5, 4.0, 8.5],
      cameraTarget: isVec3Tuple(viewObj.cameraTarget)
        ? viewObj.cameraTarget
        : [0, 1.76, 0],
    },
    activeShowcasePresetId: VALID_SHOWCASE_PRESETS.has(
      obj.activeShowcasePresetId as ShowcasePresetId
    )
      ? (obj.activeShowcasePresetId as ShowcasePresetId)
      : null,
  };
}

export function formatExportFilename(
  presetId: TankPresetId,
  lang: LanguageId = 'en'
): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const prefix = formatCoreMessage(lang, 'saveFilePrefix');
  return `${prefix}-${presetId}cm-${stamp}.aquascape.json`;
}

export function triggerAquascapeDownload(
  data: AquascapeSaveData,
  customName?: string,
  lang: LanguageId = 'en'
): string {
  const filename = customName || formatExportFilename(data.tank.presetId, lang);
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);

  return filename;
}
