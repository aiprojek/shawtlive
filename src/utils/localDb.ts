import Dexie, { type EntityTable } from 'dexie';
import { buildWavBlob } from '../audio/wavEncoder';
import {
  createDefaultConfig,
  type BroadcastSessionRecord,
  type RecCodec,
  type SavedRecording,
  type ShawtConfig,
} from '../types/broadcast';
import {
  clearLegacyConfig,
  loadLegacyConfigRaw,
  normalizeConfig,
  recCodecExtension,
  recCodecMime,
  saveLegacyConfigFallback,
} from './config';

const DB_NAME = 'shawtlive_db';
const CONFIG_KEY = 'main';
const LEGACY_RECORDINGS_STORE = 'recordings';
const SAVE_DEBOUNCE_MS = 150;

interface LegacyRecordingRecord extends SavedRecording {
  blob: Blob;
}

interface BlobRecord {
  id: string;
  blob: Blob;
}

interface ConfigRecord {
  key: string;
  value: ShawtConfig | string;
  updatedAt: number;
}

export interface LoadConfigResult {
  config: ShawtConfig;
  migratedFromLegacy: boolean;
  storageBlocked: boolean;
}

export interface RecordingDraft {
  id: string;
  codec: RecCodec;
  channels: 1 | 2;
  sampleRate: number;
  startedAt: number;
  updatedAt: number;
  bytes: number;
  chunkCount: number;
}

interface RecordingDraftChunk {
  id: string;
  draftId: string;
  index: number;
  blob: Blob;
}

export interface SoundboardPadMeta {
  id: string;
  label: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt: number;
}

interface SoundboardPadRecord extends SoundboardPadMeta {
  blob: Blob;
}

export const SOUNDBOARD_PAD_IDS = ['pad-1', 'pad-2', 'pad-3', 'pad-4', 'pad-5', 'pad-6'] as const;

export interface LocalStorageInfo {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
  recordingsBytes: number;
  otherUsageBytes: number;
  usedPercent: number;
  recordingsPercent: number;
  otherPercent: number;
  persisted: boolean | null;
  canRequestPersist: boolean;
}

class ShawtLiveDB extends Dexie {
  recordings_meta!: EntityTable<SavedRecording, 'id'>;
  recordings_blobs!: EntityTable<BlobRecord, 'id'>;
  app_config!: EntityTable<ConfigRecord, 'key'>;
  recording_drafts!: EntityTable<RecordingDraft, 'id'>;
  recording_draft_chunks!: EntityTable<RecordingDraftChunk, 'id'>;
  soundboard_pads!: EntityTable<SoundboardPadRecord, 'id'>;
  broadcast_sessions!: EntityTable<BroadcastSessionRecord, 'id'>;

  constructor() {
    super(DB_NAME);

    // Dexie multiplies schema version numbers by 10 for the native IndexedDB version
    // (version(1) -> native IDB v10). Previous non-Dexie versions were raw IDB v1 (0.1)
    // with a single `recordings` store, and raw IDB v2 (0.2) with split `recordings_meta`
    // and `recordings_blobs` stores. Using a single version(1) upgrade keeps existing v2
    // stores intact while migrating any legacy v1 `recordings` store before Dexie drops it.
    this.version(1)
      .stores({
        recordings_meta: 'id, createdAt',
        recordings_blobs: 'id',
        app_config: 'key',
      })
      .upgrade(async (tx) => {
        if (!tx.idbtrans.db.objectStoreNames.contains(LEGACY_RECORDINGS_STORE)) return;
        const legacyTable = tx.table<LegacyRecordingRecord, string>(LEGACY_RECORDINGS_STORE);
        const metaTable = tx.table<SavedRecording, string>('recordings_meta');
        const blobTable = tx.table<BlobRecord, string>('recordings_blobs');
        const rows = await legacyTable.toArray();
        for (const val of rows) {
          if (!val || typeof val.id !== 'string') continue;
          const { blob, ...meta } = val;
          await metaTable.put(meta);
          if (blob instanceof Blob) {
            await blobTable.put({ id: val.id, blob });
          }
        }
      });

    this.version(2).stores({
      recordings_meta: 'id, createdAt',
      recordings_blobs: 'id',
      app_config: 'key',
      recording_drafts: 'id, updatedAt',
      recording_draft_chunks: 'id, draftId, [draftId+index]',
      soundboard_pads: 'id',
    });

    this.version(3).stores({
      recordings_meta: 'id, createdAt',
      recordings_blobs: 'id',
      app_config: 'key',
      recording_drafts: 'id, updatedAt',
      recording_draft_chunks: 'id, draftId, [draftId+index]',
      soundboard_pads: 'id',
      broadcast_sessions: 'id, startedAt',
    });

    this.on('versionchange', () => {
      this.close();
    });
  }
}

export const db = new ShawtLiveDB();

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; inner?: unknown };
  if (e.name === 'QuotaExceededError') return true;
  if (e.inner && typeof e.inner === 'object') {
    return (e.inner as { name?: unknown }).name === 'QuotaExceededError';
  }
  return false;
}

let inflightLoad: Promise<LoadConfigResult> | null = null;

export function loadConfigFromDb(): Promise<LoadConfigResult> {
  if (inflightLoad) return inflightLoad;
  inflightLoad = runLoadConfigFromDb().finally(() => {
    inflightLoad = null;
  });
  return inflightLoad;
}

async function runLoadConfigFromDb(): Promise<LoadConfigResult> {
  try {
    const existing = await db.app_config.get(CONFIG_KEY);
    if (existing && typeof existing.value === 'object' && existing.value !== null) {
      clearLegacyConfig();
      return {
        config: normalizeConfig(existing.value, { applyRememberGain: true }),
        migratedFromLegacy: false,
        storageBlocked: false,
      };
    }

    const legacyRaw = loadLegacyConfigRaw();
    if (legacyRaw !== null) {
      const normalizedForStore = normalizeConfig(legacyRaw, { applyRememberGain: false });
      await db.app_config.put({
        key: CONFIG_KEY,
        value: normalizedForStore,
        updatedAt: Date.now(),
      });
      clearLegacyConfig();
      return {
        config: normalizeConfig(normalizedForStore, { applyRememberGain: true }),
        migratedFromLegacy: true,
        storageBlocked: false,
      };
    }

    return {
      config: createDefaultConfig(),
      migratedFromLegacy: false,
      storageBlocked: false,
    };
  } catch {
    const legacyRaw = loadLegacyConfigRaw();
    return {
      config:
        legacyRaw !== null
          ? normalizeConfig(legacyRaw, { applyRememberGain: true })
          : createDefaultConfig(),
      migratedFromLegacy: false,
      storageBlocked: true,
    };
  }
}

let pendingConfig: ShawtConfig | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let activeWrite: Promise<void> | null = null;
let saveErrorHandler: ((err: unknown) => void) | null = null;

async function writeConfigNow(config: ShawtConfig): Promise<void> {
  try {
    await db.app_config.put({
      key: CONFIG_KEY,
      value: config,
      updatedAt: Date.now(),
    });
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      saveLegacyConfigFallback(config);
    }
    saveErrorHandler?.(err);
  }
}

function drainConfigQueue(): Promise<void> {
  if (activeWrite) return activeWrite;
  activeWrite = (async () => {
    while (pendingConfig !== null) {
      const next = pendingConfig;
      pendingConfig = null;
      await writeConfigNow(next);
    }
  })().finally(() => {
    activeWrite = null;
    if (pendingConfig !== null && saveTimer === null) {
      void drainConfigQueue();
    }
  });
  return activeWrite;
}

export function scheduleSaveConfig(
  config: ShawtConfig,
  onError?: (err: unknown) => void,
): void {
  pendingConfig = config;
  if (onError) saveErrorHandler = onError;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void drainConfigQueue();
  }, SAVE_DEBOUNCE_MS);
}

export async function flushPendingConfigSave(config?: ShawtConfig): Promise<void> {
  if (config !== undefined) {
    pendingConfig = config;
  }
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (pendingConfig === null && activeWrite === null) return;
  await drainConfigQueue();
}

export async function saveRecordingBlob(meta: SavedRecording, blob: Blob): Promise<void> {
  await db.transaction('rw', db.recordings_meta, db.recordings_blobs, async () => {
    await db.recordings_meta.put(meta);
    await db.recordings_blobs.put({ id: meta.id, blob });
  });
}

export async function listRecordings(): Promise<SavedRecording[]> {
  try {
    return await db.recordings_meta.orderBy('createdAt').reverse().toArray();
  } catch {
    try {
      const rows = await db.recordings_meta.toArray();
      return rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch {
      return [];
    }
  }
}

export async function getRecordingBlob(id: string): Promise<Blob | null> {
  const rec = await db.recordings_blobs.get(id);
  return rec ? rec.blob : null;
}

export async function deleteRecording(id: string): Promise<void> {
  await db.transaction('rw', db.recordings_meta, db.recordings_blobs, async () => {
    await db.recordings_meta.delete(id);
    await db.recordings_blobs.delete(id);
  });
}

export async function clearAllRecordings(): Promise<void> {
  await db.transaction('rw', db.recordings_meta, db.recordings_blobs, async () => {
    await db.recordings_meta.clear();
    await db.recordings_blobs.clear();
  });
}

export async function renameRecording(id: string, rawName: string): Promise<SavedRecording | null> {
  const existing = await db.recordings_meta.get(id);
  if (!existing) return null;
  const cleaned = rawName
    .replace(/[\\/:*?"<>|\0\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 170);
  if (!cleaned) return null;
  const ext = recCodecExtension(existing.codec);
  const filename = cleaned.toLowerCase().endsWith(`.${ext}`) ? cleaned : `${cleaned}.${ext}`;
  const updated: SavedRecording = { ...existing, filename };
  await db.recordings_meta.put(updated);
  return updated;
}

export async function startRecordingDraft(
  draft: Omit<RecordingDraft, 'updatedAt' | 'bytes' | 'chunkCount'>,
): Promise<void> {
  await db.recording_drafts.put({
    ...draft,
    updatedAt: draft.startedAt,
    bytes: 0,
    chunkCount: 0,
  });
}

export async function appendRecordingDraftChunk(
  draftId: string,
  index: number,
  blob: Blob,
  totalBytes: number,
): Promise<void> {
  await db.transaction('rw', db.recording_drafts, db.recording_draft_chunks, async () => {
    await db.recording_draft_chunks.put({
      id: `${draftId}:${index}`,
      draftId,
      index,
      blob,
    });
    await db.recording_drafts.update(draftId, {
      bytes: totalBytes,
      chunkCount: index + 1,
      updatedAt: Date.now(),
    });
  });
}

export async function assembleRecordingDraftBlob(
  draftId: string,
  fallbackMeta?: { codec: RecCodec; sampleRate: number; channels: 1 | 2 },
  tailBlob?: Blob | null,
): Promise<Blob | null> {
  const draft = await db.recording_drafts.get(draftId);
  const rows = await db.recording_draft_chunks
    .where('[draftId+index]')
    .between([draftId, Dexie.minKey], [draftId, Dexie.maxKey])
    .toArray();
  const parts: Blob[] = rows.map((r) => r.blob);
  if (tailBlob && tailBlob.size > 0) parts.push(tailBlob);
  if (parts.length === 0) return null;
  const codec = draft?.codec ?? fallbackMeta?.codec ?? 'wav';
  const sampleRate = draft?.sampleRate ?? fallbackMeta?.sampleRate ?? 48000;
  const channels = draft?.channels ?? fallbackMeta?.channels ?? 2;
  if (codec === 'wav') {
    return buildWavBlob(parts, sampleRate, channels);
  }
  return new Blob(parts, { type: recCodecMime(codec) });
}

export async function commitRecordingDraft(
  draftId: string,
  meta: SavedRecording,
  blob: Blob,
): Promise<void> {
  await db.transaction(
    'rw',
    db.recordings_meta,
    db.recordings_blobs,
    db.recording_drafts,
    db.recording_draft_chunks,
    async () => {
      await db.recordings_meta.put(meta);
      await db.recordings_blobs.put({ id: meta.id, blob });
      await db.recording_draft_chunks.where('draftId').equals(draftId).delete();
      await db.recording_drafts.delete(draftId);
    },
  );
}

export async function discardRecordingDraft(draftId: string): Promise<void> {
  await db.transaction('rw', db.recording_drafts, db.recording_draft_chunks, async () => {
    await db.recording_draft_chunks.where('draftId').equals(draftId).delete();
    await db.recording_drafts.delete(draftId);
  });
}

export async function listRecoverableDrafts(
  excludeIds?: ReadonlySet<string>,
): Promise<RecordingDraft[]> {
  try {
    const all = await db.recording_drafts.orderBy('updatedAt').reverse().toArray();
    const now = Date.now();
    const valid: RecordingDraft[] = [];
    for (const d of all) {
      if (excludeIds?.has(d.id)) continue;
      if (d.bytes <= 0 || d.chunkCount <= 0) {
        if (now - d.updatedAt > 60_000) {
          void discardRecordingDraft(d.id).catch(() => {});
        }
        continue;
      }
      valid.push(d);
    }
    return valid;
  } catch {
    return [];
  }
}

export async function listSoundboardPads(): Promise<SoundboardPadMeta[]> {
  try {
    const rows = await db.soundboard_pads.toArray();
    return rows.map(({ blob: _blob, ...meta }) => meta);
  } catch {
    return [];
  }
}

export async function getSoundboardPadBlob(id: string): Promise<Blob | null> {
  try {
    const row = await db.soundboard_pads.get(id);
    return row ? row.blob : null;
  } catch {
    return null;
  }
}

export async function saveSoundboardPad(meta: SoundboardPadMeta, blob: Blob): Promise<void> {
  await db.soundboard_pads.put({ ...meta, blob });
}

export async function renameSoundboardPad(id: string, label: string): Promise<void> {
  const clean = label.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 32);
  if (!clean) return;
  await db.soundboard_pads.update(id, { label: clean, updatedAt: Date.now() });
}

export async function deleteSoundboardPad(id: string): Promise<void> {
  await db.soundboard_pads.delete(id);
}

export async function saveBroadcastSession(session: BroadcastSessionRecord): Promise<void> {
  try {
    await db.broadcast_sessions.put(session);
  } catch {
    // ignore storage errors so stopping broadcast never fails
  }
}

export async function listBroadcastSessions(limit = 200): Promise<BroadcastSessionRecord[]> {
  try {
    return await db.broadcast_sessions.orderBy('startedAt').reverse().limit(limit).toArray();
  } catch {
    try {
      const rows = await db.broadcast_sessions.toArray();
      return rows.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)).slice(0, limit);
    } catch {
      return [];
    }
  }
}

export async function deleteBroadcastSession(id: string): Promise<void> {
  await db.broadcast_sessions.delete(id);
}

export async function clearBroadcastSessions(): Promise<void> {
  await db.broadcast_sessions.clear();
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getMetaString(key: string): Promise<string | null> {
  try {
    const row = await db.app_config.get(key);
    return row && typeof row.value === 'string' ? row.value : null;
  } catch {
    return null;
  }
}

export async function setMetaString(key: string, value: string): Promise<boolean> {
  try {
    await db.app_config.put({ key, value, updatedAt: Date.now() });
    return true;
  } catch {
    return false;
  }
}

export async function getLocalStorageInfo(recordingsBytes: number): Promise<LocalStorageInfo> {
  const safeRecBytes = Number.isFinite(recordingsBytes) && recordingsBytes > 0 ? recordingsBytes : 0;
  const canRequestPersist =
    typeof navigator !== 'undefined' && typeof navigator.storage?.persist === 'function';
  let persisted: boolean | null = null;
  if (typeof navigator !== 'undefined' && typeof navigator.storage?.persisted === 'function') {
    try {
      persisted = await navigator.storage.persisted();
    } catch {
      persisted = null;
    }
  }
  const fallback: LocalStorageInfo = {
    supported: false,
    usageBytes: safeRecBytes,
    quotaBytes: 0,
    availableBytes: 0,
    recordingsBytes: safeRecBytes,
    otherUsageBytes: 0,
    usedPercent: 0,
    recordingsPercent: 0,
    otherPercent: 0,
    persisted,
    canRequestPersist,
  };

  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return fallback;
  }

  try {
    const est = await navigator.storage.estimate();
    const quotaBytes =
      typeof est.quota === 'number' && Number.isFinite(est.quota) && est.quota > 0 ? est.quota : 0;
    const rawUsage =
      typeof est.usage === 'number' && Number.isFinite(est.usage) && est.usage >= 0 ? est.usage : 0;

    if (quotaBytes <= 0) return fallback;

    const usageBytes = Math.max(rawUsage, safeRecBytes);
    const availableBytes = Math.max(0, quotaBytes - usageBytes);
    const otherUsageBytes = Math.max(0, usageBytes - safeRecBytes);
    const usedPercent = Math.min(100, (usageBytes / quotaBytes) * 100);
    const recordingsPercent = Math.min(100, (safeRecBytes / quotaBytes) * 100);
    const otherPercent = Math.max(0, usedPercent - recordingsPercent);

    return {
      supported: true,
      usageBytes,
      quotaBytes,
      availableBytes,
      recordingsBytes: safeRecBytes,
      otherUsageBytes,
      usedPercent,
      recordingsPercent,
      otherPercent,
      persisted,
      canRequestPersist,
    };
  } catch {
    return fallback;
  }
}
