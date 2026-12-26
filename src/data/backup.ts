import JSZip from 'jszip';
import {
  DEFAULT_PORTABLE_SETTINGS,
  isSortOrder,
  newId,
  type Annotation,
  type Draft,
  type ImageMeta,
  type LocalDateTime,
  type Note,
  type PortableSettings,
  type StoredBlob
} from '../domain/types';
import { backupFileDate, backupTimeText, localDateTimeNow, parseLocalDateTime } from '../domain/time';
import { normalizePortableSettings } from './preferences';

const MAX_ZIP_BYTES = 250 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const MAX_JSON_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 750 * 1024 * 1024;
const MAX_ID_LENGTH = 500;

export class InvalidBackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidBackupError';
  }
}

export interface ImportedBackup {
  notes: Note[];
  blobs: StoredBlob[];
  draft?: Draft;
  settings: PortableSettings;
  backupTime: string;
  warnings: string[];
  missingImages: number;
  imageCount: number;
}

interface ImageBackup {
  id?: unknown;
  uri?: unknown;
  filePath?: unknown;
  backupPath?: unknown;
  createdAt?: unknown;
  mimeType?: unknown;
  width?: unknown;
  height?: unknown;
  sizeBytes?: unknown;
  fileName?: unknown;
}

interface NoteBackup {
  id?: unknown;
  content?: unknown;
  rawContent?: unknown;
  tags?: unknown;
  images?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  annotations?: unknown;
  revision?: unknown;
  updatedBy?: unknown;
  conflictCopy?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function safeId(value: unknown, fallback: () => string): string {
  return typeof value === 'string' && value.trim() && value.length <= MAX_ID_LENGTH
    ? value
    : fallback();
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string'))]
    : [];
}

function finitePositive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function dateOr(value: unknown, fallback: LocalDateTime): LocalDateTime {
  return parseLocalDateTime(value) ?? fallback;
}

function dateOrNull(value: unknown): LocalDateTime | null {
  return parseLocalDateTime(value);
}

function mimeFromName(name: string): string {
  const extension = name.toLowerCase().split('.').pop();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  return 'image/jpeg';
}

function mimeForImage(value: unknown, name: string): string {
  return typeof value === 'string' && value.toLowerCase().startsWith('image/') ? value : mimeFromName(name);
}

function extensionForMime(mimeType: string): string {
  const clean = mimeType.toLowerCase();
  if (clean === 'image/png') return 'png';
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/gif') return 'gif';
  return 'jpg';
}

function safeImagePath(path: string): boolean {
  return (
    path.startsWith('images/') &&
    path.length < 1_000 &&
    !path.includes('\\') &&
    !path.includes('\0') &&
    !path.split('/').some((part) => part === '..' || part === '.' || part === '')
  );
}

function backupPathForImage(image: ImageBackup): string | null {
  for (const value of [image.backupPath, image.filePath, image.uri]) {
    if (typeof value === 'string' && safeImagePath(value)) return value;
  }
  return null;
}

function bytesToBlob(bytes: Uint8Array, mimeType: string): Blob {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Blob([buffer], { type: mimeType });
}

export async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('无法读取图片数据'));
    reader.readAsArrayBuffer(blob);
  });
}

function archiveTimestamp(now: Date): string {
  return backupTimeText(now);
}

/**
 * Read the ZIP written by Journey Android 1.1.0 (BackupManager, format 2.0).
 * No path is ever extracted to disk; only the three known entries and
 * images/<note>/<image> are referenced.
 */
export async function readJourneyBackup(
  input: Blob | ArrayBuffer | Uint8Array,
  nowDate = new Date()
): Promise<ImportedBackup> {
  if (input instanceof Blob && input.size > MAX_ZIP_BYTES) {
    throw new InvalidBackupError('备份文件超过 250 MB，无法在网页中安全打开');
  }
  if (input instanceof ArrayBuffer && input.byteLength > MAX_ZIP_BYTES) {
    throw new InvalidBackupError('备份文件超过 250 MB，无法在网页中安全打开');
  }
  if (input instanceof Uint8Array && input.byteLength > MAX_ZIP_BYTES) {
    throw new InvalidBackupError('备份文件超过 250 MB，无法在网页中安全打开');
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(input);
  } catch {
    throw new InvalidBackupError('这不是有效的 ZIP 备份文件');
  }
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ENTRIES) throw new InvalidBackupError('压缩包内文件过多，已停止读取');
  const backupEntry = zip.file('backup.json');
  if (!backupEntry) throw new InvalidBackupError('备份中缺少 backup.json');
  let backupBytes: Uint8Array;
  try {
    backupBytes = await backupEntry.async('uint8array');
  } catch {
    throw new InvalidBackupError('无法解压备份数据');
  }
  if (backupBytes.byteLength > MAX_JSON_BYTES) throw new InvalidBackupError('备份数据过大');
  let root: unknown;
  try {
    root = JSON.parse(new TextDecoder().decode(backupBytes));
  } catch {
    throw new InvalidBackupError('backup.json 不是有效的 JSON');
  }
  if (!isRecord(root) || !Array.isArray(root.notes ?? [])) {
    throw new InvalidBackupError('备份中的 notes 格式不正确');
  }

  const importTime = localDateTimeNow(nowDate);
  const warnings: string[] = [];
  let missingImages = 0;
  let imageCount = 0;
  let totalImageBytes = 0;
  const blobs: StoredBlob[] = [];
  const usedNoteIds = new Set<string>();
  const usedBlobIds = new Set<string>();
  const imageCache = new Map<string, StoredBlob | null>();

  const makeBlob = async (image: ImageBackup): Promise<ImageMeta | null> => {
    const path = backupPathForImage(image);
    const mimeType = mimeForImage(image.mimeType, path ?? '');
    let id = safeId(image.id, newId);
    if (usedBlobIds.has(id)) id = newId();
    usedBlobIds.add(id);
    imageCount += 1;
    const createdAt = dateOr(image.createdAt, importTime);
    const metadata: ImageMeta = {
      id,
      createdAt,
      mimeType,
      ...(finitePositive(image.width) ? { width: Number(image.width) } : {}),
      ...(finitePositive(image.height) ? { height: Number(image.height) } : {}),
      ...(finitePositive(image.sizeBytes) ? { sizeBytes: Number(image.sizeBytes) } : {})
    };
    if (!path) {
      missingImages += 1;
      return { ...metadata, missing: true };
    }
    let cached = imageCache.get(path);
    if (cached === undefined) {
      const entry = zip.file(path);
      if (!entry) {
        cached = null;
      } else {
        try {
          const bytes = await entry.async('uint8array');
          if (
            bytes.byteLength > MAX_IMAGE_BYTES ||
            totalImageBytes + bytes.byteLength > MAX_TOTAL_IMAGE_BYTES
          ) {
            throw new InvalidBackupError('备份中的图片过大，已停止读取');
          }
          totalImageBytes += bytes.byteLength;
          cached = { id, mimeType, blob: bytesToBlob(bytes, mimeType) };
          metadata.sizeBytes = bytes.byteLength;
        } catch (error) {
          if (error instanceof InvalidBackupError) throw error;
          throw new InvalidBackupError(`无法解压图片 ${path}`);
        }
      }
      imageCache.set(path, cached);
    }
    if (!cached) {
      missingImages += 1;
      return { ...metadata, missing: true };
    }
    blobs.push({ ...cached, id, mimeType });
    return metadata;
  };

  const notes: Note[] = [];
  for (const raw of Array.isArray(root.notes) ? root.notes : []) {
    if (!isRecord(raw)) continue;
    const source = raw as NoteBackup;
    let id = safeId(source.id, newId);
    if (usedNoteIds.has(id)) id = newId();
    usedNoteIds.add(id);
    const images: ImageMeta[] = [];
    for (const candidate of Array.isArray(source.images) ? source.images : []) {
      if (!isRecord(candidate)) continue;
      const image = await makeBlob(candidate as ImageBackup);
      if (image) images.push(image);
    }
    const annotationIds = new Set<string>();
    const annotations: Annotation[] = [];
    for (const candidate of Array.isArray(source.annotations) ? source.annotations : []) {
      if (!isRecord(candidate)) continue;
      const content = text(candidate.content);
      if (!content.trim()) continue;
      let annotationId = safeId(candidate.id, newId);
      if (annotationIds.has(annotationId)) annotationId = newId();
      annotationIds.add(annotationId);
      annotations.push({
        id: annotationId,
        content,
        createdAt: dateOr(candidate.createdAt, importTime),
        updatedAt: dateOrNull(candidate.updatedAt)
      });
    }
    notes.push({
      id,
      content: text(source.content),
      rawContent: typeof source.rawContent === 'string' ? source.rawContent : null,
      tags: stringList(source.tags),
      images,
      createdAt: parseLocalDateTime(source.createdAt) ?? importTime,
      updatedAt: dateOrNull(source.updatedAt),
      annotations,
      ...(typeof source.revision === 'number' && Number.isInteger(source.revision) && source.revision >= 0
        ? { revision: source.revision }
        : {}),
      ...(typeof source.updatedBy === 'string' ? { updatedBy: source.updatedBy } : {}),
      ...(source.conflictCopy === true ? { conflictCopy: true } : {})
    });
  }

  let draft: Draft | undefined;
  const rawSettings = isRecord(root.settings) ? root.settings : {};
  const draftContent = text(rawSettings.draftContent);
  const draftTags = stringList(rawSettings.draftTags);
  const draftImages: ImageMeta[] = [];
  for (const candidate of Array.isArray(rawSettings.draftImages) ? rawSettings.draftImages : []) {
    if (!isRecord(candidate)) continue;
    const image = await makeBlob(candidate as ImageBackup);
    if (image) draftImages.push(image);
  }
  if (draftContent || draftTags.length || draftImages.length) {
    draft = {
      content: draftContent,
      tags: draftTags,
      images: draftImages,
      updatedAt: importTime
    };
  }

  const webSettings = isRecord(root.webSettings) ? root.webSettings : {};
  const settings = {
    ...normalizePortableSettings({
      ...webSettings,
      sort: isSortOrder(webSettings.sort) ? webSettings.sort : DEFAULT_PORTABLE_SETTINGS.sort
    }),
    showAnnotations:
      typeof rawSettings.showAnnotations === 'boolean' ? rawSettings.showAnnotations : true
  };
  const backupTime = text(root.backupTime) || archiveTimestamp(nowDate);
  if (missingImages > 0) warnings.push(`${missingImages} 张图片不在压缩包中，已保留为不可用占位`);
  return { notes, blobs, draft, settings, backupTime, warnings, missingImages, imageCount };
}

function collisionSafeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || newId();
}

function androidImage(
  image: ImageMeta,
  path: string,
  extra: { backupPath?: boolean; draft?: boolean; blob?: StoredBlob }
): Record<string, unknown> {
  const common = {
    id: image.id,
    uri: extra.draft ? path : null,
    filePath: extra.draft ? path : null,
    createdAt: image.createdAt,
    mimeType: image.mimeType,
    width: image.width ?? null,
    height: image.height ?? null,
    sizeBytes: extra.blob?.blob.size ?? image.sizeBytes ?? null
  };
  return extra.draft
    ? common
    : { ...common, fileName: `${image.id}.${extensionForMime(image.mimeType)}`, backupPath: path };
}

export interface BackupInput {
  notes: Note[];
  blobs: StoredBlob[];
  draft?: Draft;
  settings: PortableSettings;
  now?: Date;
}

/** Produce a ZIP that keeps the Android BackupManager 2.0 contract. */
export async function createJourneyBackup(input: BackupInput): Promise<Uint8Array> {
  const now = input.now ?? new Date();
  const zip = new JSZip();
  const byId = new Map(input.blobs.map((item) => [item.id, item]));
  let imageIndex = 0;
  const usedPaths = new Set<string>();
  const uniquePath = (prefix: string, mime: string, id: string): string => {
    let candidate = `${prefix}/${collisionSafeSegment(id)}.${extensionForMime(mime)}`;
    while (usedPaths.has(candidate)) {
      imageIndex += 1;
      candidate = `${prefix}/${collisionSafeSegment(id)}-${imageIndex}.${extensionForMime(mime)}`;
    }
    usedPaths.add(candidate);
    return candidate;
  };

  const draftImages: Array<{ image: ImageMeta; path: string }> = [];
  if (input.draft) {
    for (const image of input.draft.images) {
      const blob = byId.get(image.id);
      if (!blob || image.missing) continue;
      const path = uniquePath('images/draft', image.mimeType, image.id);
      zip.file(path, await readBlobBytes(blob.blob));
      draftImages.push({ image, path });
    }
  }

  const noteData: Record<string, unknown>[] = [];
  for (const note of input.notes) {
    const images: Record<string, unknown>[] = [];
    for (const image of note.images) {
      const blob = byId.get(image.id);
      if (!blob || image.missing) continue;
      const path = uniquePath(`images/${collisionSafeSegment(note.id)}`, image.mimeType, image.id);
      const bytes = await readBlobBytes(blob.blob);
      zip.file(path, bytes);
      images.push(androidImage(image, path, { backupPath: true, blob }));
    }
    noteData.push({
      id: note.id,
      content: note.content,
      rawContent: note.rawContent,
      tags: note.tags,
      images,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      ...(note.revision !== undefined ? { revision: note.revision } : {}),
      ...(note.updatedBy !== undefined ? { updatedBy: note.updatedBy } : {}),
      ...(note.conflictCopy ? { conflictCopy: true } : {}),
      annotations: note.annotations.map((annotation) => ({
        id: annotation.id,
        content: annotation.content,
        createdAt: annotation.createdAt,
        updatedAt: annotation.updatedAt
      }))
    });
  }
  const draftImageData = draftImages.map(({ image, path }) =>
    androidImage(image, path, { draft: true, blob: byId.get(image.id) })
  );
  const settings = {
    draftContent: input.draft?.content ?? '',
    draftTags: input.draft?.tags ?? [],
    draftImages: draftImageData,
    showAnnotations: input.settings.showAnnotations
  };
  const backup = {
    version: '2.0',
    backupTime: archiveTimestamp(now),
    notes: noteData,
    settings,
    webSettings: {
      schema: 1,
      showAnnotations: input.settings.showAnnotations,
      soundEnabled: input.settings.soundEnabled,
      tagOrder: input.settings.tagOrder,
      sort: input.settings.sort
    }
  };
  zip.file('backup.json', JSON.stringify(backup, null, 2));
  zip.file('notes.json', JSON.stringify(noteData, null, 2));
  zip.file('settings.json', JSON.stringify(settings, null, 2));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export function backupFileName(now = new Date()): string {
  return `journey_backup_${backupFileDate(now)}.zip`;
}
