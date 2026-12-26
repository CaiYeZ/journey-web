import { describe, expect, it } from 'vitest';
import { mergeSyncPayloads, noteRevision, syncFingerprint } from './syncMerge';
import type { Note, Tombstone } from './types';

function note(id: string, content: string, revision: number, updatedBy: string): Note {
  return {
    id,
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

function tomb(id: string, revision: number, updatedBy = 'a'): Tombstone {
  return { id, revision, updatedBy, deletedAt: 10 };
}

describe('Google Drive snapshot merging', () => {
  it('keeps the higher revision from another device', () => {
    const older = note('n', '旧版', 1, 'a');
    const newer = note('n', '新版', 2, 'b');
    const result = mergeSyncPayloads([
      { notes: [older], tombstones: [] },
      { notes: [newer], tombstones: [] }
    ]);
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0].content).toBe('新版');
    expect(result.notes[0].revision).toBe(2);
    expect(result.conflictCopies).toBe(0);
    expect(result.changedLocal).toBe(true);
  });

  it('preserves both sides of an equal-revision edit as a deterministic conflict copy', () => {
    const left = note('n', '左边写的', 2, 'device-a');
    const right = note('n', '右边写的', 2, 'device-b');
    const first = mergeSyncPayloads([
      { notes: [left], tombstones: [] },
      { notes: [right], tombstones: [] }
    ]);
    const second = mergeSyncPayloads([
      { notes: [right], tombstones: [] },
      { notes: [left], tombstones: [] }
    ]);
    expect(first.notes).toHaveLength(2);
    expect(first.notes.find((item) => !item.conflictCopy)?.content).toBe('右边写的');
    const copy = first.notes.find((item) => item.conflictCopy);
    expect(copy?.content).toBe('左边写的');
    expect(copy?.conflictCopy).toBe(true);
    expect(copy?.revision).toBe(1);
    expect(copy?.id).toBe(second.notes.find((item) => item.conflictCopy)?.id);
    expect(first.conflictCopies).toBe(1);
    expect(syncFingerprint(first)).toBe(syncFingerprint(second));
  });

  it('does not multiply conflict copies on later merges', () => {
    const left = note('n', '左边写的', 2, 'device-a');
    const right = note('n', '右边写的', 2, 'device-b');
    const first = mergeSyncPayloads([
      { notes: [left], tombstones: [] },
      { notes: [right], tombstones: [] }
    ]);
    const again = mergeSyncPayloads([
      { notes: first.notes, tombstones: [] },
      { notes: [left, right], tombstones: [] }
    ]);
    expect(again.notes).toHaveLength(2);
    expect(again.notes.filter((item) => item.conflictCopy)).toHaveLength(1);
  });

  it('propagates a deletion over an older edit and lets an equal-revision edit survive', () => {
    const deleted = mergeSyncPayloads([
      { notes: [note('n', '旧版', 2, 'a')], tombstones: [tomb('n', 3)] },
      { notes: [note('n', '旧版', 2, 'b')], tombstones: [] }
    ]);
    expect(deleted.notes).toEqual([]);
    expect(deleted.tombstones[0].revision).toBe(3);
    expect(deleted.changedLocal).toBe(true);

    const edited = mergeSyncPayloads([
      { notes: [note('n', '同版本编辑', 3, 'a')], tombstones: [] },
      { notes: [], tombstones: [tomb('n', 3)] }
    ]);
    expect(edited.notes[0].content).toBe('同版本编辑');
    expect(edited.tombstones).toEqual([]);
  });

  it('ignores missing sync fields as revision zero and treats the local snapshot as unchanged alone', () => {
    const { revision: _revision, updatedBy: _updatedBy, ...legacy } = note('legacy', '旧记录', 0, '');
    expect(noteRevision(legacy)).toBe(0);
    const base = { notes: [legacy], tombstones: [] };
    const result = mergeSyncPayloads([base]);
    expect(result.notes).toEqual([legacy]);
    expect(result.changedLocal).toBe(false);
  });
});
