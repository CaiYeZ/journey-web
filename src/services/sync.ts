import { mergeSyncPayloads, type SyncPayload } from '../domain/syncMerge';
import type { ImageMeta, Note, StoredBlob, SyncDeviceInfo, Tombstone } from '../domain/types';
import { decodeSyncArchive, encodeSyncArchive } from '../data/syncArchive';
import type { RemoteFile, SyncRemote } from './drive';

export interface LocalSyncState extends SyncPayload {
  blobs: StoredBlob[];
}

export interface SyncResult {
  notes: Note[];
  tombstones: Tombstone[];
  changedLocal: boolean;
  conflicts: number;
  uploaded: boolean;
  uploadError?: string;
  fileCount: number;
  warnings: string[];
  devices: SyncDeviceInfo[];
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function missingFlag(image: ImageMeta, exists: boolean): ImageMeta {
  if (exists) {
    if (!image.missing) return image;
    const { missing: _missing, ...rest } = image;
    return rest;
  }
  return image.missing ? image : { ...image, missing: true };
}

export function syncFileName(deviceId: string): string {
  return `journey-device-${deviceId}.zip`;
}

/**
 * Fetch every device's snapshot (including this device's previous file), merge
 * revisions and tombstones, apply atomically through the caller, then replace
 * only this device's snapshot. Other snapshots are never modified.
 */
export async function synchronizeJourney(options: {
  readLocal: () => Promise<LocalSyncState>;
  applyLocal: (state: LocalSyncState) => Promise<void>;
  deviceId: string;
  deviceName: string;
  remote: SyncRemote;
  now?: number;
}): Promise<SyncResult> {
  const files = await options.remote.listSnapshots();
  if (files.length > 100) throw new Error('同步目录里的设备快照超过 100 份，已停止以免误读');
  const ownName = syncFileName(options.deviceId);
  const ownFile = files.find((file) => file.name === ownName);
  const warnings: string[] = [];
  const successful: { deviceId: string; deviceName: string; generatedAt: number; payload: SyncPayload }[] = [];
  const blobs = new Map<string, StoredBlob>();

  for (const file of files) {
    let bytes: Uint8Array;
    try {
      bytes = await options.remote.download(file.id);
    } catch (error) {
      if (file.name === ownName) throw error;
      warnings.push(`${file.name} 读取失败，已跳过：${errorText(error)}`);
      continue;
    }
    try {
      const archive = await decodeSyncArchive(bytes);
      successful.push({
        deviceId: archive.deviceId,
        deviceName: archive.deviceName,
        generatedAt: archive.generatedAt,
        payload: { notes: archive.notes, tombstones: archive.tombstones }
      });
      for (const blob of archive.blobs) blobs.set(blob.id, blob);
    } catch (error) {
      if (file.name === ownName) {
        throw new Error(`本机的云端快照无法读取，已停止以免覆盖：${errorText(error)}`);
      }
      warnings.push(`${file.name} 格式无法识别，已跳过`);
    }
  }

  // Read after all downloads so edits made while the network was busy are included.
  const local = await options.readLocal();
  for (const blob of local.blobs) blobs.set(blob.id, blob);
  const merged = mergeSyncPayloads([
    { notes: local.notes, tombstones: local.tombstones },
    ...successful.map((item) => item.payload)
  ]);

  const normalizedNotes: Note[] = merged.notes.map((note) => ({
    ...note,
    images: note.images.map((image) => missingFlag(image, blobs.has(image.id)))
  }));
  const referenced = new Set<string>();
  let missingImages = 0;
  for (const note of normalizedNotes) {
    for (const image of note.images) {
      if (blobs.has(image.id)) referenced.add(image.id);
      else missingImages += 1;
    }
  }
  if (missingImages) warnings.push(`${missingImages} 张图片没有找到可同步的原始字节，已保留不可用占位`);
  const neededBlobs = [...blobs.values()].filter((blob) => referenced.has(blob.id));
  await options.applyLocal({
    notes: normalizedNotes,
    tombstones: merged.tombstones,
    blobs: neededBlobs
  });

  const syncTime = options.now ?? Date.now();
  const archive = await encodeSyncArchive({
    deviceId: options.deviceId,
    deviceName: options.deviceName,
    generatedAt: syncTime,
    notes: normalizedNotes,
    tombstones: merged.tombstones,
    blobs: neededBlobs
  });
  const deviceMap = new Map<string, SyncDeviceInfo>();
  for (const item of successful) {
    deviceMap.set(item.deviceId, {
      deviceId: item.deviceId,
      deviceName: item.deviceName,
      generatedAt: item.generatedAt,
      isCurrent: item.deviceId === options.deviceId
    });
  }
  deviceMap.set(options.deviceId, {
    deviceId: options.deviceId,
    deviceName: options.deviceName,
    generatedAt: syncTime,
    isCurrent: true
  });
  const devices = [...deviceMap.values()].sort(
    (a, b) => Number(b.isCurrent) - Number(a.isCurrent) || b.generatedAt - a.generatedAt
  );
  try {
    await options.remote.upload(ownName, archive, ownFile?.id);
    return {
      notes: normalizedNotes,
      tombstones: merged.tombstones,
      changedLocal: merged.changedLocal,
      conflicts: merged.conflictCopies,
      uploaded: true,
      fileCount: files.length,
      warnings,
      devices
    };
  } catch (error) {
    return {
      notes: normalizedNotes,
      tombstones: merged.tombstones,
      changedLocal: merged.changedLocal,
      conflicts: merged.conflictCopies,
      uploaded: false,
      uploadError: errorText(error),
      fileCount: files.length,
      warnings,
      devices
    };
  }
}

export type { RemoteFile };
