/** Wall-clock time, stored without a timezone: YYYY-MM-DDTHH:mm:ss.SSS */
export type LocalDateTime = string;

export type SortOrder =
  | 'created-desc'
  | 'created-asc'
  | 'updated-desc'
  | 'updated-asc';

export interface Annotation {
  id: string;
  content: string;
  createdAt: LocalDateTime;
  updatedAt: LocalDateTime | null;
}

export interface ImageMeta {
  id: string;
  createdAt: LocalDateTime;
  mimeType: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  /** An image referenced by an old backup whose bytes were not in the archive. */
  missing?: boolean;
}

export interface Note {
  id: string;
  content: string;
  rawContent: string | null;
  tags: string[];
  images: ImageMeta[];
  createdAt: LocalDateTime | null;
  updatedAt: LocalDateTime | null;
  annotations: Annotation[];
  /** Monotonic local edit counter used when merging device snapshots. */
  revision?: number;
  /** Device that produced the latest revision. */
  updatedBy?: string;
  /** A preserved losing side of a concurrent edit, created deterministically by sync. */
  conflictCopy?: boolean;
}

/** A deleted note's sync tombstone; kept even after its content and images are gone. */
export interface Tombstone {
  id: string;
  revision: number;
  updatedBy: string;
  deletedAt: number;
}

export interface SyncDeviceInfo {
  deviceId: string;
  deviceName: string | null;
  generatedAt: number;
  isCurrent: boolean;
}

export interface Draft {
  content: string;
  tags: string[];
  images: ImageMeta[];
  updatedAt: LocalDateTime;
}

export interface StoredBlob {
  id: string;
  mimeType: string;
  blob: Blob;
}

export interface PortableSettings {
  showAnnotations: boolean;
  soundEnabled: boolean;
  tagOrder: string[];
  sort: SortOrder;
}

export interface Preferences extends PortableSettings {
  developerMode: boolean;
  lastBackupAt: number | null;
  googleClientId: string;
  driveFolderName: string;
  deviceName: string;
  lastSyncAt: number | null;
  lastSyncDevices: SyncDeviceInfo[];
  lastSyncSummary: string | null;
}

export interface DateFilter {
  from: string;
  to: string;
}

export interface NoteQuery {
  search: string;
  tag: string | null;
  sort: SortOrder;
  date: DateFilter | null;
}

export const DEFAULT_PREFERENCES: Preferences = {
  showAnnotations: true,
  soundEnabled: true,
  tagOrder: [],
  sort: 'created-desc',
  developerMode: false,
  lastBackupAt: null,
  googleClientId: '',
  driveFolderName: 'Journey 同步',
  deviceName: '我的设备',
  lastSyncAt: null,
  lastSyncDevices: [],
  lastSyncSummary: null
};

export const DEFAULT_PORTABLE_SETTINGS: PortableSettings = {
  showAnnotations: true,
  soundEnabled: true,
  tagOrder: [],
  sort: 'created-desc'
};

export const SORT_LABELS: Record<SortOrder, string> = {
  'created-desc': '创建时间，从新到旧',
  'created-asc': '创建时间，从旧到新',
  'updated-desc': '更新时间，从新到旧',
  'updated-asc': '更新时间，从旧到新'
};

export function isSortOrder(value: unknown): value is SortOrder {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SORT_LABELS, value);
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
