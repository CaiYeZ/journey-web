import type { Note, Tombstone } from './types';

export interface SyncPayload {
  notes: Note[];
  tombstones: Tombstone[];
}

export interface SyncMergeResult extends SyncPayload {
  changedLocal: boolean;
  conflictCopies: number;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])])
    );
  }
  return value;
}

export function stableSyncString(value: unknown): string {
  return JSON.stringify(canonical(value));
}

export function noteRevision(note: Note): number {
  return Number.isInteger(note.revision) && (note.revision ?? 0) >= 0 ? note.revision ?? 0 : 0;
}

function contentOf(note: Note): string {
  return stableSyncString({
    id: note.id,
    content: note.content,
    rawContent: note.rawContent,
    tags: note.tags,
    // Whether a blob happens to be cached on this device is not note content.
    images: note.images.map(({ missing: _missing, ...image }) => image),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    annotations: note.annotations,
    conflictCopy: note.conflictCopy === true
  });
}

function compareTie(a: Note, b: Note): number {
  const deviceA = a.updatedBy ?? '';
  const deviceB = b.updatedBy ?? '';
  if (deviceA !== deviceB) return deviceA < deviceB ? -1 : 1;
  const ca = contentOf(a);
  const cb = contentOf(b);
  return ca === cb ? 0 : ca < cb ? -1 : 1;
}

function hash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function conflictCopyOf(loser: Note): Note {
  const id = `conflict-${loser.id.slice(0, 90)}-${noteRevision(loser)}-${hash(stableSyncString(loser))}`;
  return {
    ...structuredClone(loser),
    id,
    revision: 1,
    updatedBy: 'conflict-copy',
    conflictCopy: true
  };
}

function newerTombstone(a: Tombstone, b: Tombstone): Tombstone {
  if (a.revision !== b.revision) return a.revision > b.revision ? a : b;
  if (a.updatedBy !== b.updatedBy) return a.updatedBy > b.updatedBy ? a : b;
  return a.deletedAt >= b.deletedAt ? a : b;
}

/**
 * Merge all device snapshots. Higher local revisions win. Equal revisions with
 * different content preserve both: deterministic winner plus a visible conflict copy.
 * Tombstones beat older edits; an equal-revision edit beats a deletion.
 */
export function mergeSyncPayloads(payloads: SyncPayload[]): SyncMergeResult {
  const local = payloads[0] ?? { notes: [], tombstones: [] };
  const notes = new Map<string, Note>();
  const tombstones = new Map<string, Tombstone>();
  const conflictCopies = new Map<string, Note>();

  for (const payload of payloads) {
    for (const candidate of payload.notes) {
      const existing = notes.get(candidate.id);
      if (!existing) {
        notes.set(candidate.id, candidate);
        continue;
      }
      const aRev = noteRevision(existing);
      const bRev = noteRevision(candidate);
      if (aRev !== bRev) {
        if (bRev > aRev) notes.set(candidate.id, candidate);
        continue;
      }
      if (contentOf(existing) === contentOf(candidate)) {
        if (compareTie(candidate, existing) > 0) notes.set(candidate.id, candidate);
        continue;
      }
      const winner = compareTie(candidate, existing) > 0 ? candidate : existing;
      const loser = winner === candidate ? existing : candidate;
      const copy = conflictCopyOf(loser);
      conflictCopies.set(copy.id, copy);
      notes.set(candidate.id, winner);
    }
    for (const tombstone of payload.tombstones) {
      const existing = tombstones.get(tombstone.id);
      tombstones.set(tombstone.id, existing ? newerTombstone(existing, tombstone) : tombstone);
    }
  }

  for (const [id, copy] of conflictCopies) {
    if (!notes.has(id)) notes.set(id, copy);
  }
  for (const [id, tombstone] of tombstones) {
    const note = notes.get(id);
    if (!note) continue;
    if (tombstone.revision > noteRevision(note)) {
      notes.delete(id);
      continue;
    }
    tombstones.delete(id);
  }

  const merged: SyncPayload = {
    notes: [...notes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    tombstones: [...tombstones.values()].sort((a, b) => a.id.localeCompare(b.id))
  };
  return {
    ...merged,
    changedLocal: syncFingerprint(merged) !== syncFingerprint(local),
    conflictCopies: conflictCopies.size
  };
}

export function syncFingerprint(payload: SyncPayload): string {
  return stableSyncString({
    notes: [...payload.notes].sort((a, b) => a.id.localeCompare(b.id)),
    tombstones: [...payload.tombstones].sort((a, b) => a.id.localeCompare(b.id))
  });
}
