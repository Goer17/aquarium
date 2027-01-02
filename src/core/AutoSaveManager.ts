import type { AquascapeSaveData, LanguageId } from '../types/aquarium';
import { parseAndValidateAquascapeJson } from './SceneSerializer';

export const AUTOSAVE_LS_KEY = 'cyber_aquarium_autosave_v1';
export const AUTOSAVE_META_KEY = 'cyber_aquarium_autosave_meta_v1';
const AUTOSAVE_IDB_NAME = 'cyber_aquarium_db';
const AUTOSAVE_IDB_STORE = 'autosave';
const AUTOSAVE_IDB_KEY = 'latest';
/** Keep localStorage payloads under ~2.4 MB; larger scenes (e.g. custom backdrop / GLB) spill to IndexedDB. */
const LS_SOFT_BYTE_LIMIT = 2_400_000;
const DEFAULT_DEBOUNCE_MS = 700;

interface AutoSaveMeta {
  storage: 'ls' | 'idb';
  savedAt: number;
  version: 1;
}

function openAutoSaveDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(AUTOSAVE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(AUTOSAVE_IDB_STORE)) {
          db.createObjectStore(AUTOSAVE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutString(payload: string): Promise<boolean> {
  const db = await openAutoSaveDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_IDB_STORE, 'readwrite');
      tx.objectStore(AUTOSAVE_IDB_STORE).put(payload, AUTOSAVE_IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(false);
    }
  });
}

async function idbGetString(): Promise<string | null> {
  const db = await openAutoSaveDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_IDB_STORE, 'readonly');
      const req = tx.objectStore(AUTOSAVE_IDB_STORE).get(AUTOSAVE_IDB_KEY);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        db.close();
        resolve(val);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(null);
    }
  });
}

async function idbClear(): Promise<void> {
  const db = await openAutoSaveDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_IDB_STORE, 'readwrite');
      tx.objectStore(AUTOSAVE_IDB_STORE).delete(AUTOSAVE_IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

function readMeta(): AutoSaveMeta | null {
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutoSaveMeta>;
    if ((parsed.storage === 'ls' || parsed.storage === 'idb') && typeof parsed.savedAt === 'number') {
      return { storage: parsed.storage, savedAt: parsed.savedAt, version: 1 };
    }
  } catch {
    // ignore storage restrictions
  }
  return null;
}

function writeMeta(storage: 'ls' | 'idb'): void {
  try {
    const meta: AutoSaveMeta = { storage, savedAt: Date.now(), version: 1 };
    window.localStorage.setItem(AUTOSAVE_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export interface AutoSaveManagerOptions {
  debounceMs?: number;
  serialize: () => AquascapeSaveData | null;
  getLanguage?: () => LanguageId;
}

/**
 * Persists user aquascape edits across page refreshes using `localStorage` with automatic
 * `IndexedDB` fallback for large scenes (e.g. uploaded backdrops or custom GLB models).
 * Both storage layers are cleared automatically when the user clears site cookies/data.
 */
export class AutoSaveManager {
  private readonly debounceMs: number;
  private readonly serialize: () => AquascapeSaveData | null;
  private readonly getLanguage: () => LanguageId;

  private debounceTimer: number | null = null;
  private dirty = false;
  private isRestoring = false;
  private enabled = false;
  private lastSavedAt = 0;

  constructor(options: AutoSaveManagerOptions) {
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.serialize = options.serialize;
    this.getLanguage = options.getLanguage ?? (() => 'en');

    window.addEventListener('beforeunload', this.handleBeforeUnload);
    window.addEventListener('pagehide', this.handleBeforeUnload);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public setRestoring(restoring: boolean): void {
    this.isRestoring = restoring;
    if (restoring) {
      this.cancelScheduled();
      this.dirty = false;
    }
  }

  public isBusyRestoring(): boolean {
    return this.isRestoring;
  }

  public getLastSavedAt(): number {
    return this.lastSavedAt;
  }

  public scheduleSave(delayMs = this.debounceMs): void {
    if (!this.enabled || this.isRestoring) return;
    this.dirty = true;
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      this.flushNow();
    }, delayMs);
  }

  /**
   * Throttled save helper for continuous simulations (e.g. plant growth speed > 0)
   * that guarantees zero per-frame serialization overhead.
   */
  public scheduleThrottledSave(minIntervalMs = 3000): void {
    if (!this.enabled || this.isRestoring) return;
    if (this.debounceTimer !== null) return;
    const elapsed = Date.now() - this.lastSavedAt;
    const wait = Math.max(400, minIntervalMs - elapsed);
    this.scheduleSave(wait);
  }

  public cancelScheduled(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  /**
   * Immediately writes the current serialized aquascape.
   * Uses synchronous `localStorage` for normal payloads (guaranteed safe inside `beforeunload`),
   * and transparently spills large payloads (>2.4 MB or QuotaExceededError) to IndexedDB.
   */
  public flushNow(force = false): boolean {
    if (!this.enabled || this.isRestoring) return false;
    if (!force && !this.dirty) return false;

    this.cancelScheduled();

    let data: AquascapeSaveData | null = null;
    try {
      data = this.serialize();
    } catch {
      return false;
    }
    if (!data) return false;

    let json: string;
    try {
      json = JSON.stringify(data);
    } catch {
      return false;
    }

    this.dirty = false;
    this.lastSavedAt = Date.now();

    // Approximate UTF-16 byte length in localStorage (2 bytes/char)
    const approxBytes = json.length * 2;
    if (approxBytes <= LS_SOFT_BYTE_LIMIT) {
      try {
        window.localStorage.setItem(AUTOSAVE_LS_KEY, json);
        writeMeta('ls');
        return true;
      } catch {
        // QuotaExceededError or private mode -> fall through to IndexedDB
      }
    }

    // Spill large payload cleanly to IndexedDB and clear stale localStorage blob
    try {
      window.localStorage.removeItem(AUTOSAVE_LS_KEY);
    } catch {
      // ignore
    }
    writeMeta('idb');
    void idbPutString(json);
    return true;
  }

  /**
   * Checks localStorage / IndexedDB on boot and returns a validated AquascapeSaveData,
   * or `null` if no auto-save exists or the stored snapshot is corrupted.
   */
  public async loadSavedScene(): Promise<AquascapeSaveData | null> {
    const lang = this.getLanguage();
    const meta = readMeta();
    let rawJson: string | null = null;

    if (meta?.storage === 'idb') {
      rawJson = await idbGetString();
      if (!rawJson) {
        try {
          rawJson = window.localStorage.getItem(AUTOSAVE_LS_KEY);
        } catch {
          rawJson = null;
        }
      }
    } else {
      try {
        rawJson = window.localStorage.getItem(AUTOSAVE_LS_KEY);
      } catch {
        rawJson = null;
      }
      if (!rawJson) {
        rawJson = await idbGetString();
      }
    }

    if (!rawJson) return null;

    try {
      return parseAndValidateAquascapeJson(rawJson, lang);
    } catch {
      // Corrupted auto-save: clear silently and allow clean fallback to default showcase
      await this.clearSavedScene();
      return null;
    }
  }

  public async clearSavedScene(): Promise<void> {
    this.cancelScheduled();
    this.dirty = false;
    try {
      window.localStorage.removeItem(AUTOSAVE_LS_KEY);
      window.localStorage.removeItem(AUTOSAVE_META_KEY);
    } catch {
      // ignore
    }
    await idbClear();
  }

  private handleBeforeUnload = (): void => {
    this.flushNow(false);
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      this.flushNow(false);
    }
  };

  public dispose(): void {
    this.flushNow(false);
    this.cancelScheduled();
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.removeEventListener('pagehide', this.handleBeforeUnload);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }
}
