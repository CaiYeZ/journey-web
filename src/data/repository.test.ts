import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JourneyRepository } from './repository';
import { newId, type Draft, type Note, type StoredBlob } from '../domain/types';

let repository: JourneyRepository;

function makeNote(id: string, imageIds: string[] = []): Note {
  return {
    id,
    content: '正文',
    rawContent: '正文',
    tags: [],
    images: imageIds.map((imageId) => ({
      id: imageId,
      createdAt: '2026-01-01T00:00:00.000',
      mimeType: 'image/jpeg'
    })),
    createdAt: '2026-01-01T00:00:00.000',
    updatedAt: null,
    annotations: []
  };
}

function makeBlob(id: string): StoredBlob {
  return { id, mimeType: 'image/jpeg', blob: new Blob(['image-' + id], { type: 'image/jpeg' }) };
}

beforeEach(async () => {
  repository = await JourneyRepository.open(`journey-test-${newId()}`);
});

afterEach(async () => {
  await repository.destroy();
});

describe('local IndexedDB repository', () => {
  it('saves a note with its image atomically and removes only newly unreferenced blobs', async () => {
    await repository.saveNote(makeNote('n1', ['i1']), [makeBlob('i1')]);
    expect(await repository.getBlob('i1')).toBeTruthy();
    await repository.saveNote(makeNote('n1', []));
    expect(await repository.getBlob('i1')).toBeUndefined();
    expect((await repository.getNote('n1'))?.images).toEqual([]);
  });

  it('keeps a draft image until the draft is saved as a note', async () => {
    const draft: Draft = {
      content: '草稿',
      tags: [],
      images: [{ id: 'draft-image', createdAt: '2026-01-01T00:00:00.000', mimeType: 'image/jpeg' }],
      updatedAt: '2026-01-01T00:00:00.000'
    };
    await repository.saveDraft(draft, [makeBlob('draft-image')]);
    expect(await repository.getBlob('draft-image')).toBeTruthy();
    await repository.finalizeDraftAsNote(makeNote('n1', ['draft-image']));
    expect(await repository.getDraft()).toBeUndefined();
    expect(await repository.getNote('n1')).toBeTruthy();
    expect(await repository.getBlob('draft-image')).toBeTruthy();
    await repository.deleteNote('n1');
    expect(await repository.getBlob('draft-image')).toBeUndefined();
  });

  it('does not resurrect a deleted note or store its new blob', async () => {
    await expect(
      repository.saveNote(makeNote('gone', ['i1']), [makeBlob('i1')], true)
    ).rejects.toThrow('已不存在');
    expect(await repository.getNote('gone')).toBeUndefined();
    expect(await repository.getBlob('i1')).toBeUndefined();
  });

  it('serializes two repository handles without overwriting the other note', async () => {
    const second = await JourneyRepository.open(repository.name);
    await repository.saveNote(makeNote('a'));
    await second.saveNote(makeNote('b'));
    expect((await repository.listNotes()).map((note) => note.id).sort()).toEqual(['a', 'b']);
    second.close();
  });

  it('replaceAll commits the archive and clears old data; clearAll stays initialized and empty', async () => {
    await repository.saveNote(makeNote('old', ['old-image']), [makeBlob('old-image')]);
    await repository.saveDraft({ content: 'old', tags: [], images: [], updatedAt: '2026-01-01T00:00:00.000' });
    const importedDraft: Draft = { content: 'imported', tags: ['x'], images: [], updatedAt: '2026-01-01T00:00:00.000' };
    await repository.replaceAll([makeNote('new')], [makeBlob('unused-but-in-archive')], importedDraft);
    expect((await repository.listNotes()).map((note) => note.id)).toEqual(['new']);
    expect(await repository.getNote('old')).toBeUndefined();
    expect(await repository.getDraft()).toEqual(importedDraft);
    expect(await repository.getMeta('initialized')).toBe(true);
    await repository.clearAll();
    expect(await repository.listNotes()).toEqual([]);
    expect(await repository.getDraft()).toBeUndefined();
    expect(await repository.getAllBlobs()).toEqual([]);
    expect(await repository.getMeta('initialized')).toBe(true);
  });

  it('removes tags from all notes in one batch without touching other notes', async () => {
    const first = makeNote('a');
    first.tags = ['old'];
    const second = makeNote('b');
    second.tags = ['old', 'keep'];
    const third = makeNote('c');
    third.tags = ['keep'];
    await repository.putNotes([first, second, third]);
    await repository.putNotes([{ ...first, tags: [] }, { ...second, tags: ['keep'] }]);
    expect((await repository.getNote('a'))?.tags).toEqual([]);
    expect((await repository.getNote('b'))?.tags).toEqual(['keep']);
    expect((await repository.getNote('c'))?.tags).toEqual(['keep']);
  });

  it('records a deletion tombstone with the next revision and keeps it through clear-all', async () => {
    const current = { ...makeNote('n1', ['i1']), revision: 4, updatedBy: 'device-a' };
    await repository.saveNote(current, [makeBlob('i1')]);
    await repository.deleteNote('n1', 'device-b');
    const tombstones = await repository.listTombstones();
    expect(tombstones).toHaveLength(1);
    expect(tombstones[0]).toMatchObject({ id: 'n1', revision: 5, updatedBy: 'device-b' });
    expect(await repository.getBlob('i1')).toBeUndefined();

    await repository.saveNote({ ...makeNote('n2'), revision: 2 });
    await repository.clearAll('device-c');
    expect(await repository.listTombstones()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'n1', revision: 5 }),
        expect.objectContaining({ id: 'n2', revision: 3, updatedBy: 'device-c' })
      ])
    );
  });

  it('applies merged sync state atomically while retaining the unsynced draft image', async () => {
    await repository.saveNote({ ...makeNote('old', ['old-image']), revision: 2 }, [makeBlob('old-image')]);
    const draft: Draft = {
      content: '尚未保存',
      tags: [],
      images: [{ id: 'draft-image', createdAt: '2026-01-01T00:00:00.000', mimeType: 'image/jpeg' }],
      updatedAt: '2026-01-01T00:00:00.000'
    };
    await repository.saveDraft(draft, [makeBlob('draft-image')]);
    const merged = { ...makeNote('new', ['new-image']), revision: 1, updatedBy: 'device-b' };
    await repository.applySyncedState(
      [merged],
      [{ id: 'old', revision: 3, updatedBy: 'device-a', deletedAt: 5 }],
      [makeBlob('new-image')]
    );
    expect((await repository.listNotes()).map((note) => note.id)).toEqual(['new']);
    expect(await repository.getBlob('new-image')).toBeTruthy();
    expect(await repository.getBlob('draft-image')).toBeTruthy();
    expect(await repository.getBlob('old-image')).toBeUndefined();
    expect(await repository.getDraft()).toEqual(draft);
    expect(await repository.listTombstones()).toHaveLength(1);
  });
});
