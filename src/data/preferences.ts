import {
  DEFAULT_PREFERENCES,
  isSortOrder,
  type PortableSettings,
  type Preferences
} from '../domain/types';

export const PREFERENCES_KEY = 'journey-web.preferences';

function cleanTagOrder(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0))]
    : [];
}

export function normalizePortableSettings(value: unknown): PortableSettings {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    showAnnotations: typeof record.showAnnotations === 'boolean' ? record.showAnnotations : true,
    soundEnabled: typeof record.soundEnabled === 'boolean' ? record.soundEnabled : true,
    tagOrder: cleanTagOrder(record.tagOrder),
    sort: isSortOrder(record.sort) ? record.sort : DEFAULT_PREFERENCES.sort
  };
}

export function normalizePreferences(value: unknown): Preferences {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const devices = Array.isArray(record.lastSyncDevices)
    ? record.lastSyncDevices
        .filter(
          (item): item is { deviceId: string; deviceName: string | null; generatedAt: number; isCurrent: boolean } =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as { deviceId?: unknown }).deviceId === 'string'
        )
        .map((item) => ({
          deviceId: item.deviceId,
          deviceName: typeof item.deviceName === 'string' ? item.deviceName : null,
          generatedAt: typeof item.generatedAt === 'number' ? item.generatedAt : 0,
          isCurrent: item.isCurrent === true
        }))
    : [];
  return {
    ...normalizePortableSettings(record),
    developerMode: record.developerMode === true,
    lastBackupAt: typeof record.lastBackupAt === 'number' ? record.lastBackupAt : null,
    googleClientId: typeof record.googleClientId === 'string' ? record.googleClientId : '',
    driveFolderName:
      typeof record.driveFolderName === 'string' && record.driveFolderName.trim()
        ? record.driveFolderName
        : 'Journey 同步',
    deviceName:
      typeof record.deviceName === 'string' && record.deviceName.trim()
        ? record.deviceName
        : '我的设备',
    lastSyncAt: typeof record.lastSyncAt === 'number' ? record.lastSyncAt : null,
    lastSyncDevices: devices,
    lastSyncSummary: typeof record.lastSyncSummary === 'string' ? record.lastSyncSummary : null
  };
}

export function readPreferences(storage: Pick<Storage, 'getItem'> = localStorage): Preferences {
  try {
    const raw = storage.getItem(PREFERENCES_KEY);
    return raw ? normalizePreferences(JSON.parse(raw)) : { ...DEFAULT_PREFERENCES };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function writePreferences(
  preferences: Preferences,
  storage: Pick<Storage, 'setItem'> = localStorage
): void {
  storage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
}
