import JSZip from 'jszip';
import type { Annotation, ImageMeta, Note, StoredBlob, Tombstone } from '../domain/types';
import { parseLocalDateTime, localDateTimeNow } from '../domain/time';
import { readBlobBytes } from './backup';

const MAX_ARCHIVE = 500 * 1024 * 1024;

export interface SyncArchive {
  deviceId: string;
  deviceName: string;
  generatedAt: number;
  notes: Note[];
  tombstones: Tombstone[];
  blobs: StoredBlob[];
}

export interface SyncArchiveInput {
  deviceId: string;
  deviceName: string;
  generatedAt: number;
  notes: Note[];
  tombstones: Tombstone[];
  blobs: StoredBlob[];
}

export async function encodeSyncArchive(input: SyncArchiveInput): Promise<Uint8Array> {
  const zip = new JSZip();
  const blobs = new Map(input.blobs.map((item) => [item.id, item]));
  const files: { id: string; mimeType: string; path: string }[] = [];
  let imageIndex = 0;
  const included = new Set<string>();
  for (const note of input.notes) {
    for (const image of note.images) {
      if (included.has(image.id)) continue;
      const blob = blobs.get(image.id);
      if (!blob) continue;
      included.add(image.id);
      const path = `images/${imageIndex}.bin`;
      imageIndex += 1;
      zip.file(path, await readBlobBytes(blob.blob));
      files.push({ id: image.id, mimeType: image.mimeType ?? blob.mimeType, path });
    }
  }
  const snapshot = {
    app: 'journey-web-sync',
    schema: 1,
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    generatedAt: input.generatedAt,
    notes: input.notes,
    tombstones: input.tombstones,
    images: files
  };
  zip.file('snapshot.json', JSON.stringify(snapshot));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 3 } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function toImage(value: unknown): ImageMeta | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null;
  return {
    id: value.id,
    createdAt: parseLocalDateTime(value.createdAt) ?? localDateTimeNow(),
    mimeType: typeof value.mimeType === 'string' ? value.mimeType : 'image/jpeg',
    ...(typeof value.width === 'number' ? { width: value.width } : {}),
    ...(typeof value.height === 'number' ? { height: value.height } : {}),
    ...(typeof value.sizeBytes === 'number' ? { sizeBytes: value.sizeBytes } : {}),
    ...(value.missing === true ? { missing: true } : {})
  };
}

function toAnnotation(value: unknown): Annotation | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null;
  if (typeof value.content !== 'string' || !value.content.trim()) return null;
  return {
    id: value.id,
    content: value.content,
    createdAt: parseLocalDateTime(value.createdAt) ?? localDateTimeNow(),
    updatedAt: parseLocalDateTime(value.updatedAt)
  };
}

function toNote(value: unknown): Note | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null;
  return {
    id: value.id,
    content: asString(value.content),
    rawContent: typeof value.rawContent === 'string' ? value.rawContent : null,
    tags: Array.isArray(value.tags) ? value.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    images: Array.isArray(value.images)
      ? value.images.map(toImage).filter((image): image is ImageMeta => image !== null)
      : [],
    createdAt: parseLocalDateTime(value.createdAt),
    updatedAt: parseLocalDateTime(value.updatedAt),
    annotations: Array.isArray(value.annotations)
      ? value.annotations.map(toAnnotation).filter((item): item is Annotation => item !== null)
      : [],
    revision: typeof value.revision === 'number' && Number.isInteger(value.revision) && value.revision >= 0
      ? value.revision
      : 0,
    updatedBy: typeof value.updatedBy === 'string' ? value.updatedBy : '',
    ...(value.conflictCopy === true ? { conflictCopy: true } : {})
  };
}

export async function decodeSyncArchive(bytes: Uint8Array): Promise<SyncArchive> {
  if (bytes.byteLength > MAX_ARCHIVE) throw new Error('设备快照超过 500 MB，已跳过');
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('设备快照不是有效的 ZIP');
  }
  const snapshotEntry = zip.file('snapshot.json');
  if (!snapshotEntry) throw new Error('设备快照缺少 snapshot.json');
  let root: unknown;
  try {
    root = JSON.parse(await snapshotEntry.async('string'));
  } catch {
    throw new Error('设备快照的 snapshot.json 无法读取');
  }
  if (!isRecord(root) || root.app !== 'journey-web-sync' || root.schema !== 1) {
    throw new Error('设备快照格式不兼容');
  }
  if (typeof root.deviceId !== 'string' || !root.deviceId) throw new Error('设备快照缺少 deviceId');
  const notes = Array.isArray(root.notes)
    ? root.notes.map(toNote).filter((note): note is Note => note !== null)
    : [];
  const tombstones: Tombstone[] = Array.isArray(root.tombstones)
    ? root.tombstones.flatMap((raw): Tombstone[] => {
        if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) return [];
        return [{
          id: raw.id,
          revision: typeof raw.revision === 'number' && raw.revision >= 0 ? raw.revision : 0,
          updatedBy: asString(raw.updatedBy),
          deletedAt: typeof raw.deletedAt === 'number' ? raw.deletedAt : 0
        }];
      })
    : [];
  const blobs: StoredBlob[] = [];
  for (const raw of Array.isArray(root.images) ? root.images : []) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.path !== 'string') continue;
    if (!/^images\/\d+\.bin$/.test(raw.path)) continue;
    const entry = zip.file(raw.path);
    if (!entry) continue;
    const data = await entry.async('uint8array');
    if (data.byteLength > 100 * 1024 * 1024) throw new Error('设备快照包含过大的图片');
    const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType : 'image/jpeg';
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    blobs.push({ id: raw.id, mimeType, blob: new Blob([buffer], { type: mimeType }) });
  }
  return {
    deviceId: root.deviceId,
    deviceName: asString(root.deviceName) || '未命名设备',
    generatedAt: typeof root.generatedAt === 'number' ? root.generatedAt : 0,
    notes,
    tombstones,
    blobs
  };
}
