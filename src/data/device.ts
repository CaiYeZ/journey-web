import { newId } from '../domain/types';

const DEVICE_KEY = 'journey-web.device-id';
let memoryDeviceId: string | null = null;

/** A stable random id for this browser/origin. Never synced or included in backups. */
export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY);
    if (existing && existing.length <= 100) return existing;
    const next = newId();
    localStorage.setItem(DEVICE_KEY, next);
    return next;
  } catch {
    memoryDeviceId ??= newId();
    return memoryDeviceId;
  }
}
