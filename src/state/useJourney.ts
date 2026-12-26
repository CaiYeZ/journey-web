import { useEffect, useRef, useState } from 'react';
import { JourneyRepository } from '../data/repository';
import { readPreferences, writePreferences } from '../data/preferences';
import { createJourneyBackup, backupFileName, type ImportedBackup } from '../data/backup';
import { getOrCreateDeviceId } from '../data/device';
import { DriveRequestError, GoogleDriveRemote, fetchDriveAccessToken } from '../services/drive';
import { synchronizeJourney } from '../services/sync';
import { localDateTimeNow } from '../domain/time';
import { removeTags, extractTags, renameTagOnNote, removeTagFromNote, isValidTagName } from '../domain/tags';
import { createNoteFromRaw, welcomeNote } from '../domain/notes';
import {
  DEFAULT_PREFERENCES,
  newId,
  type Draft,
  type ImageMeta,
  type Note,
  type Preferences,
  type StoredBlob,
  type Tombstone
} from '../domain/types';

export interface StorageInfo {
  usage: number | null;
  quota: number | null;
  persisted: boolean;
}

export interface DraftInput {
  content: string;
  tags: string[];
  images: ImageMeta[];
}

export interface JourneyApi {
  ready: boolean;
  fatalError: string | null;
  notes: Note[];
  draft: Draft | null;
  preferences: Preferences;
  storage: StorageInfo;
  getBlob: (id: string) => Promise<StoredBlob | undefined>;
  refreshStorage: () => Promise<void>;
  saveDraft: (input: DraftInput, newBlobs?: StoredBlob[]) => Promise<Draft>;
  discardDraft: () => Promise<void>;
  finishDraft: () => Promise<Note>;
  saveExisting: (note: Note, newBlobs?: StoredBlob[]) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  deleteNotes: (ids: string[]) => Promise<number>;
  addAnnotation: (noteId: string, content: string) => Promise<void>;
  updateAnnotation: (noteId: string, annotationId: string, content: string) => Promise<void>;
  deleteAnnotation: (noteId: string, annotationId: string) => Promise<void>;
  renameTag: (oldName: string, newName: string) => Promise<void>;
  deleteTag: (name: string) => Promise<void>;
  deleteTagAndNotes: (name: string) => Promise<number>;
  setPreferences: (patch: Partial<Preferences>) => void;
  clearAll: () => Promise<void>;
  clearUnusedImages: () => Promise<{ count: number; bytes: number }>;
  exportBackup: () => Promise<{ bytes: Uint8Array; filename: string; notes: number; images: number }>;
  importBackup: (backup: ImportedBackup) => Promise<void>;
  deviceId: string;
  driveConnected: boolean;
  syncing: boolean;
  syncError: string | null;
  syncWarnings: string[];
  syncWithDrive: () => Promise<void>;
  disconnectDrive: () => void;
}

const INITIAL_STORAGE: StorageInfo = { usage: null, quota: null, persisted: false };
const DRIVE_TOKEN_KEY = 'journey-web.drive-token';

function readStoredDriveToken(clientId: string): string | null {
  if (!clientId.trim()) return null;
  try {
    const raw = sessionStorage.getItem(DRIVE_TOKEN_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as {
      accessToken?: unknown;
      expiresAt?: unknown;
      clientId?: unknown;
    };
    if (
      typeof saved.accessToken !== 'string' ||
      typeof saved.expiresAt !== 'number' ||
      saved.expiresAt <= Date.now() + 30_000 ||
      saved.clientId !== clientId.trim()
    ) {
      sessionStorage.removeItem(DRIVE_TOKEN_KEY);
      return null;
    }
    return saved.accessToken;
  } catch {
    return null;
  }
}

function storeDriveToken(accessToken: string, expiresIn: number, clientId: string): void {
  try {
    sessionStorage.setItem(
      DRIVE_TOKEN_KEY,
      JSON.stringify({ accessToken, expiresAt: Date.now() + expiresIn * 1000, clientId: clientId.trim() })
    );
  } catch {
    // Session storage may be unavailable; the in-memory token still works for this page.
  }
}

function forgetDriveToken(): void {
  try {
    sessionStorage.removeItem(DRIVE_TOKEN_KEY);
  } catch {
    // Nothing to clear when session storage is unavailable.
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useJourney(): JourneyApi {
  const repository = useRef<JourneyRepository | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const deviceIdRef = useRef('');
  if (!deviceIdRef.current) deviceIdRef.current = getOrCreateDeviceId();
  const deviceId = deviceIdRef.current;
  const [ready, setReady] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preferences, setPreferencesState] = useState<Preferences>(() => readPreferences());
  const [storage, setStorage] = useState<StorageInfo>(INITIAL_STORAGE);
  const [localVersion, setLocalVersion] = useState(0);
  const [driveConnected, setDriveConnected] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncWarnings, setSyncWarnings] = useState<string[]>([]);
  const tokenRef = useRef<string | null>(null);
  const syncingRef = useRef(false);
  const localVersionRef = useRef(0);
  const latest = useRef({ notes, draft, preferences });
  latest.current = { notes, draft, preferences };
  const repo = (): JourneyRepository => {
    if (!repository.current) throw new Error('本地记录库尚未就绪');
    return repository.current;
  };
  const markLocalChange = (): void => {
    localVersionRef.current += 1;
    setLocalVersion(localVersionRef.current);
  };

  const updateStorage = async (): Promise<void> => {
    if (!navigator.storage) return;
    try {
      const estimate = await navigator.storage.estimate();
      const persisted = (await navigator.storage.persisted?.()) ?? false;
      setStorage({ usage: estimate.usage ?? null, quota: estimate.quota ?? null, persisted });
    } catch {
      // Storage estimates are informational; recording must keep working.
    }
  };

  const announce = (): void => {
    channel.current?.postMessage({ type: 'changed' });
  };

  const reload = async (): Promise<void> => {
    const [nextNotes, nextDraft] = await Promise.all([repo().listNotes(), repo().getDraft()]);
    setNotes(nextNotes);
    setDraft(nextDraft ?? null);
    setPreferencesState(readPreferences());
    latest.current = { notes: nextNotes, draft: nextDraft ?? null, preferences: readPreferences() };
  };

  useEffect(() => {
    let active = true;
    let bc: BroadcastChannel | null = null;
    (async () => {
      try {
        const opened = await JourneyRepository.open();
        if (!active) {
          opened.close();
          return;
        }
        repository.current = opened;
        const initialized = await opened.getMeta('initialized');
        if (initialized !== true) {
          const [existing, existingDraft] = await Promise.all([opened.listNotes(), opened.getDraft()]);
          if (existing.length === 0 && !existingDraft) {
            await opened.saveNote({
              ...welcomeNote(localDateTimeNow()),
              revision: 1,
              updatedBy: deviceIdRef.current
            });
          }
          await opened.setMeta('initialized', true);
        }
        if ('BroadcastChannel' in window) {
          bc = new BroadcastChannel('journey-web-change');
          channel.current = bc;
          bc.onmessage = () => {
            void reload().catch((error) => setFatalError(messageOf(error)));
          };
        }
        await reload();
        const initial = readPreferences();
        const savedToken = readStoredDriveToken(initial.googleClientId);
        if (savedToken) {
          tokenRef.current = savedToken;
          setDriveConnected(true);
        }
        if (active) setReady(true);
        if (navigator.storage?.persist && !(await navigator.storage.persisted?.())) {
          await navigator.storage.persist().catch(() => false);
        }
        await updateStorage();
      } catch (error) {
        if (active) setFatalError(messageOf(error));
      }
    })();
    const onStorage = (event: StorageEvent) => {
      if (event.key) setPreferencesState(readPreferences());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
      bc?.close();
      channel.current = null;
      repository.current?.close();
      repository.current = null;
    };
    // The repository is opened once for this hook instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveDraft = async (input: DraftInput, newBlobs: StoredBlob[] = []): Promise<Draft> => {
    const next: Draft = { ...input, updatedAt: localDateTimeNow() };
    await repo().saveDraft(next, newBlobs);
    setDraft(next);
    latest.current = { ...latest.current, draft: next };
    announce();
    return next;
  };

  const discardDraft = async (): Promise<void> => {
    await repo().deleteDraft();
    setDraft(null);
    latest.current = { ...latest.current, draft: null };
    announce();
  };

  const finishDraft = async (): Promise<Note> => {
    const current = await repo().getDraft();
    if (!current) throw new Error('没有可以保存的草稿');
    if (!current.content.trim() && current.images.length === 0) throw new Error('写一点内容，或添加一张图片');
    const note: Note = {
      ...createNoteFromRaw(current.content, current.images, localDateTimeNow()),
      revision: 1,
      updatedBy: deviceId
    };
    await repo().finalizeDraftAsNote(note);
    setDraft(null);
    await reload();
    announce();
    markLocalChange();
    return note;
  };

  const saveExisting = async (note: Note, newBlobs: StoredBlob[] = []): Promise<void> => {
    const current = await repo().getNote(note.id);
    if (!current) throw new Error('这条笔记已不存在，可能已在另一个页面中被删除');
    await repo().saveNote({
      ...note,
      revision: (current.revision ?? 0) + 1,
      updatedBy: deviceId
    }, newBlobs, true);
    await reload();
    announce();
    markLocalChange();
  };

  const deleteNote = async (id: string): Promise<void> => {
    await repo().deleteNote(id, deviceId);
    await reload();
    announce();
    markLocalChange();
  };

  const deleteNotes = async (ids: string[]): Promise<number> => {
    const count = await repo().deleteNotes(ids, deviceId);
    await reload();
    announce();
    markLocalChange();
    return count;
  };

  const mutateNote = async (noteId: string, transform: (note: Note, now: string) => Note): Promise<void> => {
    const current = await repo().getNote(noteId);
    if (!current) throw new Error('这条笔记已不存在');
    const updated: Note = {
      ...transform(current, localDateTimeNow()),
      revision: (current.revision ?? 0) + 1,
      updatedBy: deviceId
    };
    await repo().saveNote(updated, [], true);
    await reload();
    announce();
    markLocalChange();
  };

  const addAnnotation = async (noteId: string, content: string): Promise<void> => {
    const trimmed = content.trim();
    if (!trimmed) throw new Error('评论不能为空');
    await mutateNote(noteId, (note, now) => ({
      ...note,
      annotations: [
        ...note.annotations,
        { id: newId(), content: trimmed, createdAt: now, updatedAt: null }
      ],
      updatedAt: now
    }));
  };

  const updateAnnotation = async (
    noteId: string,
    annotationId: string,
    content: string
  ): Promise<void> => {
    const trimmed = content.trim();
    if (!trimmed) throw new Error('评论不能为空');
    await mutateNote(noteId, (note, now) => {
      if (!note.annotations.some((item) => item.id === annotationId)) throw new Error('评论已不存在');
      return {
        ...note,
        annotations: note.annotations.map((item) =>
          item.id === annotationId ? { ...item, content: trimmed, updatedAt: now } : item
        ),
        updatedAt: now
      };
    });
  };

  const deleteAnnotation = async (noteId: string, annotationId: string): Promise<void> => {
    await mutateNote(noteId, (note, now) => ({
      ...note,
      annotations: note.annotations.filter((item) => item.id !== annotationId),
      updatedAt: now
    }));
  };

  const renameTag = async (oldName: string, newName: string): Promise<void> => {
    if (oldName === newName) return;
    if (!isValidTagName(newName)) throw new Error('标签不能为空，也不能包含空格或 #');
    const now = localDateTimeNow();
    const current = await repo().listNotes();
    if (!current.some((note) => note.tags.includes(oldName))) throw new Error('这个标签已经不存在');
    const updated = current
      .map((note) => renameTagOnNote(note, oldName, newName, now))
      .filter((note, index) => note !== current[index]);
    await repo().putNotes(updated.map((note) => ({
      ...note,
      revision: (note.revision ?? 0) + 1,
      updatedBy: deviceId
    })));
    const order = [...new Set(latest.current.preferences.tagOrder.map((tag) => tag === oldName ? newName : tag))]
      .filter((tag) => tag !== oldName);
    setPreference({ tagOrder: order });
    await reload();
    announce();
    markLocalChange();
  };

  const deleteTag = async (name: string): Promise<void> => {
    const now = localDateTimeNow();
    const current = await repo().listNotes();
    const updated = current
      .filter((note) => note.tags.includes(name))
      .map((note) => removeTagFromNote(note, name, now));
    await repo().putNotes(updated.map((note) => ({
      ...note,
      revision: (note.revision ?? 0) + 1,
      updatedBy: deviceId
    })));
    setPreference({ tagOrder: latest.current.preferences.tagOrder.filter((tag) => tag !== name) });
    await reload();
    announce();
    markLocalChange();
  };

  const deleteTagAndNotes = async (name: string): Promise<number> => {
    const current = await repo().listNotes();
    const ids = current.filter((note) => note.tags.includes(name)).map((note) => note.id);
    const count = await repo().deleteNotes(ids, deviceId);
    setPreference({ tagOrder: latest.current.preferences.tagOrder.filter((tag) => tag !== name) });
    await reload();
    announce();
    markLocalChange();
    return count;
  };

  const setPreference = (patch: Partial<Preferences>): void => {
    const next = { ...latest.current.preferences, ...patch };
    latest.current = { ...latest.current, preferences: next };
    setPreferencesState(next);
    try {
      writePreferences(next);
    } catch (error) {
      setFatalError(`无法保存本机设置：${messageOf(error)}`);
    }
    channel.current?.postMessage({ type: 'changed' });
  };

  const clearAll = async (): Promise<void> => {
    await repo().clearAll(deviceId);
    const previous = latest.current.preferences;
    const next: Preferences = {
      ...DEFAULT_PREFERENCES,
      lastBackupAt: previous.lastBackupAt,
      googleClientId: previous.googleClientId,
      driveFolderName: previous.driveFolderName,
      deviceName: previous.deviceName
    };
    latest.current = { ...latest.current, preferences: next };
    setPreferencesState(next);
    writePreferences(next);
    await reload();
    announce();
    markLocalChange();
  };

  const clearUnusedImages = async (): Promise<{ count: number; bytes: number }> => {
    const result = await repo().clearUnusedImages();
    await updateStorage();
    return result;
  };

  const exportBackup = async () => {
    const [allNotes, allBlobs, storedDraft] = await Promise.all([
      repo().listNotes(),
      repo().getAllBlobs(),
      repo().getDraft()
    ]);
    const bytes = await createJourneyBackup({
      notes: allNotes,
      blobs: allBlobs,
      draft: storedDraft,
      settings: {
        showAnnotations: latest.current.preferences.showAnnotations,
        soundEnabled: latest.current.preferences.soundEnabled,
        tagOrder: latest.current.preferences.tagOrder,
        sort: latest.current.preferences.sort
      }
    });
    setPreference({ lastBackupAt: Date.now() });
    return {
      bytes,
      filename: backupFileName(),
      notes: allNotes.length,
      images: allBlobs.length
    };
  };

  const importBackup = async (backup: ImportedBackup): Promise<void> => {
    const [existingNotes, existingTombstones] = await Promise.all([
      repo().listNotes(),
      repo().listTombstones()
    ]);
    const latestRevision = new Map<string, number>();
    for (const note of existingNotes) latestRevision.set(note.id, Math.max(latestRevision.get(note.id) ?? 0, note.revision ?? 0));
    for (const tombstone of existingTombstones) latestRevision.set(tombstone.id, Math.max(latestRevision.get(tombstone.id) ?? 0, tombstone.revision));
    const incomingIds = new Set(backup.notes.map((note) => note.id));
    const importedNotes = backup.notes.map((note) => ({
      ...note,
      revision: Math.max(note.revision ?? 0, latestRevision.get(note.id) ?? 0) + 1,
      updatedBy: deviceId
    }));
    const tombstones: Tombstone[] = existingTombstones.filter((tombstone) => !incomingIds.has(tombstone.id));
    const deletedAt = Date.now();
    for (const note of existingNotes) {
      if (incomingIds.has(note.id)) continue;
      tombstones.push({
        id: note.id,
        revision: (note.revision ?? 0) + 1,
        updatedBy: deviceId,
        deletedAt
      });
    }
    await repo().replaceAll(importedNotes, backup.blobs, backup.draft, tombstones);
    const previous = latest.current.preferences;
    const next: Preferences = {
      ...DEFAULT_PREFERENCES,
      ...backup.settings,
      developerMode: latest.current.preferences.developerMode,
      lastBackupAt: null,
      googleClientId: previous.googleClientId,
      driveFolderName: previous.driveFolderName,
      deviceName: previous.deviceName
    };
    latest.current = { ...latest.current, preferences: next };
    setPreferencesState(next);
    writePreferences(next);
    await reload();
    announce();
    markLocalChange();
  };

  const disconnectDrive = (): void => {
    tokenRef.current = null;
    forgetDriveToken();
    setDriveConnected(false);
    setSyncError(null);
    setSyncWarnings([]);
  };

  const syncWithDrive = async (): Promise<void> => {
    if (syncingRef.current) throw new Error('正在同步，请稍候。');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('现在离线。记录仍保存在本机，联网后再同步。');
    }
    const preferencesNow = latest.current.preferences;
    const clientId = preferencesNow.googleClientId.trim();
    if (!clientId) throw new Error('请先在设置里填写 Google OAuth 客户端 ID。');
    syncingRef.current = true;
    setSyncing(true);
    setSyncError(null);
    setSyncWarnings([]);
    try {
      let token = tokenRef.current;
      if (!token) {
        const grant = await fetchDriveAccessToken(clientId);
        token = grant.accessToken;
        tokenRef.current = token;
        storeDriveToken(token, grant.expiresIn, clientId);
        setDriveConnected(true);
      }
      const remote = new GoogleDriveRemote(
        token,
        preferencesNow.driveFolderName.trim() || 'Journey 同步'
      );
      let result;
      try {
        result = await synchronizeJourney({
          readLocal: async () => {
            const [localNotes, tombstones, blobs] = await Promise.all([
              repo().listNotes(),
              repo().listTombstones(),
              repo().getAllBlobs()
            ]);
            return { notes: localNotes, tombstones, blobs };
          },
          applyLocal: async (state) => {
            await repo().applySyncedState(state.notes, state.tombstones, state.blobs);
            await reload();
            announce();
          },
          deviceId,
          deviceName: preferencesNow.deviceName.trim() || '我的设备',
          remote
        });
      } catch (error) {
        if (error instanceof DriveRequestError && error.status === 401) {
          disconnectDrive();
        }
        throw error;
      }
      setSyncWarnings(result.warnings);
      if (!result.uploaded) {
        const message = `已拉取其他设备的更改，但上传本机快照失败：${result.uploadError ?? '未知错误'}`;
        setSyncError(message);
        throw new Error(message);
      }
      const summary = `已同步 ${result.fileCount} 台设备的快照 · ${
        result.conflicts ? `保留 ${result.conflicts} 个并行修改副本` : '没有冲突'
      }`;
      setPreference({
        lastSyncAt: Date.now(),
        lastSyncDevices: result.devices,
        lastSyncSummary: summary
      });
      await updateStorage();
    } catch (error) {
      setSyncError(messageOf(error));
      throw error;
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (!ready || !driveConnected || syncing || localVersion === 0) return;
    const timer = window.setTimeout(() => {
      if (navigator.onLine === false) return;
      void syncWithDrive().catch(() => undefined);
    }, 1_200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, driveConnected, syncing, localVersion]);

  useEffect(() => {
    if (!ready || !driveConnected) return;
    let lastPull = 0;
    const pull = () => {
      if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
      if (syncingRef.current || Date.now() - lastPull < 10_000) return;
      lastPull = Date.now();
      void syncWithDrive().catch(() => undefined);
    };
    const timer = window.setTimeout(pull, 800);
    window.addEventListener('focus', pull);
    window.addEventListener('online', pull);
    document.addEventListener('visibilitychange', pull);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', pull);
      window.removeEventListener('online', pull);
      document.removeEventListener('visibilitychange', pull);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, driveConnected]);

  return {
    ready,
    fatalError,
    notes,
    draft,
    preferences,
    storage,
    getBlob: async (id) => repo().getBlob(id),
    refreshStorage: updateStorage,
    saveDraft,
    discardDraft,
    finishDraft,
    saveExisting,
    deleteNote,
    deleteNotes,
    addAnnotation,
    updateAnnotation,
    deleteAnnotation,
    renameTag,
    deleteTag,
    deleteTagAndNotes,
    setPreferences: setPreference,
    clearAll,
    clearUnusedImages,
    exportBackup,
    importBackup,
    deviceId,
    driveConnected,
    syncing,
    syncError,
    syncWarnings,
    syncWithDrive,
    disconnectDrive
  };
}

export function draftTagsFromContent(content: string): string[] {
  return extractTags(content);
}

export function displayContentFromRaw(content: string): string {
  return removeTags(content);
}
