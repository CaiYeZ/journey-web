import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type { Draft, Note, StoredBlob, Tombstone } from '../domain/types';

interface JourneyDatabase extends DBSchema {
  notes: { key: string; value: Note };
  blobs: { key: string; value: StoredBlob };
  drafts: { key: string; value: Draft };
  meta: { key: string; value: unknown };
  tombstones: { key: string; value: Tombstone };
}

export const DRAFT_KEY = 'new-note';
export const DEFAULT_DATABASE_NAME = 'journey-web';

function referencedImageIds(notes: Note[], draft: Draft | undefined): Set<string> {
  const ids = new Set<string>();
  for (const note of notes) for (const image of note.images) ids.add(image.id);
  if (draft) for (const image of draft.images) ids.add(image.id);
  return ids;
}

export class JourneyRepository {
  private constructor(
    private readonly db: IDBPDatabase<JourneyDatabase>,
    readonly name: string
  ) {}

  static async open(name = DEFAULT_DATABASE_NAME): Promise<JourneyRepository> {
    const db = await openDB<JourneyDatabase>(name, 2, {
      upgrade(database) {
        if (!database.objectStoreNames.contains('notes')) {
          database.createObjectStore('notes', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('blobs')) {
          database.createObjectStore('blobs', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('drafts')) {
          database.createObjectStore('drafts');
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta');
        }
        if (!database.objectStoreNames.contains('tombstones')) {
          database.createObjectStore('tombstones', { keyPath: 'id' });
        }
      }
    });
    return new JourneyRepository(db, name);
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request(`${this.name}-write`, { mode: 'exclusive' }, operation) as Promise<T>;
    }
    return operation();
  }

  async listNotes(): Promise<Note[]> {
    return this.db.getAll('notes');
  }

  async getNote(id: string): Promise<Note | undefined> {
    return this.db.get('notes', id);
  }

  async getDraft(): Promise<Draft | undefined> {
    return this.db.get('drafts', DRAFT_KEY);
  }

  async getBlob(id: string): Promise<StoredBlob | undefined> {
    return this.db.get('blobs', id);
  }

  async getAllBlobs(): Promise<StoredBlob[]> {
    return this.db.getAll('blobs');
  }

  async getMeta(key: string): Promise<unknown> {
    return this.db.get('meta', key);
  }

  async listTombstones(): Promise<Tombstone[]> {
    return this.db.getAll('tombstones');
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.put('meta', value, key);
  }

  async saveNote(
    note: Note,
    newBlobs: StoredBlob[] = [],
    requireExisting = false
  ): Promise<void> {
    await this.exclusive(async () => {
      if (requireExisting && !(await this.db.get('notes', note.id))) {
        throw new Error('这条笔记已不存在，可能已在另一个页面中被删除');
      }
      const tx = this.db.transaction(['notes', 'blobs', 'drafts'], 'readwrite');
      await tx.objectStore('notes').put(structuredClone(note));
      for (const item of newBlobs) await tx.objectStore('blobs').put(item);
      await this.pruneInTransaction(tx);
      await tx.done;
    });
  }

  /** Saving a new note and clearing its draft is one transaction, never two half-finished writes. */
  async finalizeDraftAsNote(note: Note): Promise<void> {
    await this.exclusive(async () => {
      const tx = this.db.transaction(['notes', 'blobs', 'drafts'], 'readwrite');
      await tx.objectStore('notes').put(structuredClone(note));
      await tx.objectStore('drafts').delete(DRAFT_KEY);
      await this.pruneInTransaction(tx);
      await tx.done;
    });
  }

  async saveDraft(draft: Draft, newBlobs: StoredBlob[] = []): Promise<void> {
    await this.exclusive(async () => {
      const tx = this.db.transaction(['blobs', 'drafts', 'notes'], 'readwrite');
      await tx.objectStore('drafts').put(structuredClone(draft), DRAFT_KEY);
      for (const item of newBlobs) await tx.objectStore('blobs').put(item);
      await this.pruneInTransaction(tx);
      await tx.done;
    });
  }

  async deleteDraft(): Promise<void> {
    await this.exclusive(async () => {
      const tx = this.db.transaction(['blobs', 'drafts', 'notes'], 'readwrite');
      await tx.objectStore('drafts').delete(DRAFT_KEY);
      await this.pruneInTransaction(tx);
      await tx.done;
    });
  }

  async deleteNote(id: string, deviceId = 'local'): Promise<void> {
    await this.deleteNotes([id], deviceId);
  }

  async deleteNotes(ids: string[], deviceId = 'local'): Promise<number> {
    return this.exclusive(async () => {
      const tx = this.db.transaction(['notes', 'tombstones', 'blobs', 'drafts'], 'readwrite');
      const store = tx.objectStore('notes');
      const tombstoneStore = tx.objectStore('tombstones');
      const deletedAt = Date.now();
      let count = 0;
      for (const id of ids) {
        const note = await store.get(id);
        if (note) {
          count += 1;
          await tombstoneStore.put({
            id: note.id,
            revision: (note.revision ?? 0) + 1,
            updatedBy: deviceId,
            deletedAt
          });
        }
        await store.delete(id);
      }
      await this.pruneInTransaction(tx);
      await tx.done;
      return count;
    });
  }

  async putNotes(notes: Note[]): Promise<void> {
    await this.exclusive(async () => {
      const tx = this.db.transaction(['notes', 'blobs', 'drafts'], 'readwrite');
      for (const note of notes) await tx.objectStore('notes').put(structuredClone(note));
      await this.pruneInTransaction(tx);
      await tx.done;
    });
  }

  async replaceAll(
    notes: Note[],
    blobs: StoredBlob[],
    draft?: Draft,
    tombstones: Tombstone[] = []
  ): Promise<void> {
    await this.exclusive(async () => {
      const tx = this.db.transaction(['notes', 'tombstones', 'blobs', 'drafts', 'meta'], 'readwrite');
      await Promise.all([
        tx.objectStore('notes').clear(),
        tx.objectStore('tombstones').clear(),
        tx.objectStore('blobs').clear(),
        tx.objectStore('drafts').clear()
      ]);
      for (const note of notes) await tx.objectStore('notes').put(structuredClone(note));
      for (const tombstone of tombstones) await tx.objectStore('tombstones').put(structuredClone(tombstone));
      for (const item of blobs) await tx.objectStore('blobs').put(item);
      if (draft) await tx.objectStore('drafts').put(structuredClone(draft), DRAFT_KEY);
      await tx.objectStore('meta').put(true, 'initialized');
      await tx.done;
    });
  }

  async clearAll(deviceId = 'local'): Promise<void> {
    await this.exclusive(async () => {
      const tx = this.db.transaction(['notes', 'tombstones', 'blobs', 'drafts', 'meta'], 'readwrite');
      const existing = await tx.objectStore('notes').getAll();
      const deletedAt = Date.now();
      for (const note of existing) {
        await tx.objectStore('tombstones').put({
          id: note.id,
          revision: (note.revision ?? 0) + 1,
          updatedBy: deviceId,
          deletedAt
        });
      }
      await Promise.all([
        tx.objectStore('notes').clear(),
        tx.objectStore('blobs').clear(),
        tx.objectStore('drafts').clear()
      ]);
      await tx.objectStore('meta').put(true, 'initialized');
      await tx.done;
    });
  }

  async applySyncedState(
    notes: Note[],
    tombstones: Tombstone[],
    blobs: StoredBlob[]
  ): Promise<void> {
    await this.exclusive(async () => {
      const tx = this.db.transaction(['notes', 'tombstones', 'blobs', 'drafts'], 'readwrite');
      await Promise.all([
        tx.objectStore('notes').clear(),
        tx.objectStore('tombstones').clear()
      ]);
      for (const note of notes) await tx.objectStore('notes').put(structuredClone(note));
      for (const tombstone of tombstones) await tx.objectStore('tombstones').put(structuredClone(tombstone));
      for (const item of blobs) await tx.objectStore('blobs').put(item);
      await this.pruneInTransaction(tx);
      await tx.done;
    });
  }

  async clearUnusedImages(): Promise<{ count: number; bytes: number }> {
    return this.exclusive(async () => {
      const tx = this.db.transaction(['notes', 'blobs', 'drafts'], 'readwrite');
      const notes = await tx.objectStore('notes').getAll();
      const draft = await tx.objectStore('drafts').get(DRAFT_KEY);
      const referenced = referencedImageIds(notes, draft);
      const blobStore = tx.objectStore('blobs');
      let count = 0;
      let bytes = 0;
      for (const id of await blobStore.getAllKeys()) {
        if (referenced.has(id)) continue;
        const item = await blobStore.get(id);
        bytes += item?.blob.size ?? 0;
        await blobStore.delete(id);
        count += 1;
      }
      await tx.done;
      return { count, bytes };
    });
  }

  private async pruneInTransaction(
    tx: IDBPTransaction<JourneyDatabase, any, 'readwrite'>
  ): Promise<void> {
    const notes = (await tx.objectStore('notes').getAll()) as Note[];
    const draft = (await tx.objectStore('drafts').get(DRAFT_KEY)) as Draft | undefined;
    const referenced = referencedImageIds(notes, draft);
    const blobStore = tx.objectStore('blobs');
    for (const id of (await blobStore.getAllKeys()) as string[]) {
      if (!referenced.has(id)) await blobStore.delete(id);
    }
  }

  close(): void {
    this.db.close();
  }

  async destroy(): Promise<void> {
    this.db.close();
    await indexedDB.deleteDatabase(this.name);
  }
}
