import { describe, expect, it } from 'vitest';
import { synchronizeJourney, type LocalSyncState } from './sync';
import type { RemoteFile, SyncRemote } from './drive';
import { encodeSyncArchive } from '../data/syncArchive';
import type { Note, StoredBlob } from '../domain/types';

class MemoryRemote implements SyncRemote {
  private next = 1;
  entries = new Map<string, { file: RemoteFile; bytes: Uint8Array }>();

  async listSnapshots(): Promise<RemoteFile[]> {
    return [...this.entries.values()].map((item) => item.file);
  }

  async download(id: string): Promise<Uint8Array> {
    const entry = [...this.entries.values()].find((item) => item.file.id === id);
    if (!entry) throw new Error('missing remote file');
    return entry.bytes.slice();
  }

  async upload(name: string, content: Uint8Array, existingId?: string): Promise<RemoteFile> {
    const id = existingId ?? `file-${this.next++}`;
    const file: RemoteFile = { id, name, modifiedTime: String(Date.now()) };
    this.entries.set(id, { file, bytes: content.slice() });
    return file;
  }
}

function note(content: string, revision: number, updatedBy: string): Note {
  return {
    id: 'note-1',
    content,
    rawContent: content,
    tags: [],
    images: [],
    createdAt: '2026-01-01T10:00:00.000',
    updatedAt: '2026-01-01T10:00:00.000',
    annotations: [],
    revision,
    updatedBy
  };
}

function blob(id: string): StoredBlob {
  return { id, mimeType: 'image/jpeg', blob: new Blob(['journey-photo-' + id], { type: 'image/jpeg' }) };
}

async function run(remote: MemoryRemote, local: LocalSyncState, deviceId: string, now = 100) {
  let applied: LocalSyncState | null = null;
  const result = await synchronizeJourney({
    readLocal: async () => local,
    applyLocal: async (state) => { applied = state; },
    deviceId,
    deviceName: deviceId,
    remote,
    now
  });
  return { result, applied: applied as LocalSyncState | null };
}

describe('device snapshot synchronization', () => {
  it('uploads a device snapshot and lets a second device receive notes and image bytes', async () => {
    const remote = new MemoryRemote();
    const image = { ...note('带图', 1, 'a') };
    image.images = [{ id: 'image-1', createdAt: '2026-01-01T10:00:00.000', mimeType: 'image/jpeg' }];
    const first = await run(remote, { notes: [image], tombstones: [], blobs: [blob('image-1')] }, 'device-a');
    expect(first.result.uploaded).toBe(true);
    expect(first.result.notes[0].images[0].missing).toBeUndefined();
    expect(remote.entries.size).toBe(1);

    const second = await run(remote, { notes: [], tombstones: [], blobs: [] }, 'device-b');
    expect(second.result.uploaded).toBe(true);
    expect(second.result.notes).toHaveLength(1);
    expect(second.result.notes[0].content).toBe('带图');
    expect(second.applied?.blobs).toHaveLength(1);
    expect(second.applied?.blobs[0].blob.size).toBeGreaterThan(0);
    expect(second.result.devices.find((device) => device.isCurrent)?.deviceId).toBe('device-b');
  });

  it('rejects a corrupt snapshot from another device but still completes with the remaining files', async () => {
    const remote = new MemoryRemote();
    const good = await encodeSyncArchive({ deviceId: 'device-a', deviceName: '电脑', generatedAt: 1, notes: [note('保留', 1, 'a')], tombstones: [], blobs: [] });
    await remote.upload('journey-device-device-a.zip', good);
    await remote.upload('journey-device-broken.zip', new Uint8Array([1, 2, 3]));
    const result = await run(remote, { notes: [], tombstones: [], blobs: [] }, 'device-b');
    expect(result.result.uploaded).toBe(true);
    expect(result.result.notes[0].content).toBe('保留');
    expect(result.result.warnings.join('')).toContain('journey-device-broken.zip');
  });

  it('propagates deletions by revision and resurrects on a newer edit', async () => {
    const remote = new MemoryRemote();
    const deletedArchive = await encodeSyncArchive({
      deviceId: 'device-a', deviceName: '电脑', generatedAt: 2, notes: [],
      tombstones: [{ id: 'note-1', revision: 3, updatedBy: 'device-a', deletedAt: 20 }], blobs: []
    });
    await remote.upload('journey-device-device-a.zip', deletedArchive);
    const deleted = await run(remote, { notes: [note('旧的', 2, 'b')], tombstones: [], blobs: [] }, 'device-b');
    expect(deleted.result.notes).toEqual([]);
    expect(deleted.result.tombstones).toHaveLength(1);

    const edited = await run(remote, { notes: [note('同版本编辑', 3, 'b')], tombstones: [], blobs: [] }, 'device-b');
    expect(edited.result.notes[0].content).toBe('同版本编辑');
    expect(edited.result.tombstones).toEqual([]);
    expect(remote.entries.size).toBe(2);
  });

  it('keeps both concurrent edits as the winner plus one marked conflict copy', async () => {
    const remote = new MemoryRemote();
    const a = await encodeSyncArchive({
      deviceId: 'device-a', deviceName: '电脑', generatedAt: 2,
      notes: [note('电脑写的', 2, 'device-a')], tombstones: [], blobs: []
    });
    await remote.upload('journey-device-device-a.zip', a);
    const result = await run(remote, { notes: [note('手机写的', 2, 'device-b')], tombstones: [], blobs: [] }, 'device-b');
    expect(result.result.notes).toHaveLength(2);
    expect(result.result.conflicts).toBe(1);
    expect(result.result.notes.some((item) => item.content === '手机写的' && !item.conflictCopy)).toBe(true);
    expect(result.result.notes.find((item) => item.conflictCopy)?.conflictCopy).toBe(true);
    expect(remote.entries.size).toBe(2);
  });
});
