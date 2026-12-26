import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  backupFileName,
  createJourneyBackup,
  InvalidBackupError,
  readBlobBytes,
  readJourneyBackup
} from './backup';
import type { Draft, Note, StoredBlob } from '../domain/types';

const bytes = new Uint8Array([255, 216, 255, 224, 1, 2, 3, 4, 5]);

function sampleNote(): Note {
  return {
    id: 'note-1',
    content: '一条用于迁移的笔记',
    rawContent: '一条用于 #迁移 的笔记 #旧标签',
    tags: ['迁移', '旧标签'],
    images: [
      {
        id: 'image-1',
        createdAt: '2025-09-14T09:31:00.000',
        mimeType: 'image/jpeg',
        width: 12,
        height: 8,
        sizeBytes: bytes.byteLength
      }
    ],
    createdAt: '2025-09-14T09:30:00.000',
    updatedAt: '2025-10-01T18:20:00.000',
    annotations: [
      {
        id: 'annotation-1',
        content: '后来补充的批注',
        createdAt: '2025-10-01T18:20:00.000',
        updatedAt: null
      }
    ]
  };
}

const stored: StoredBlob = { id: 'image-1', mimeType: 'image/jpeg', blob: new Blob([bytes], { type: 'image/jpeg' }) };
const draft: Draft = {
  content: '没有写完的草稿',
  tags: [],
  images: [
    { id: 'draft-image', createdAt: '2025-09-15T08:00:00.000', mimeType: 'image/jpeg' }
  ],
  updatedAt: '2025-09-15T08:00:00.000'
};
const draftStored: StoredBlob = { id: 'draft-image', mimeType: 'image/jpeg', blob: new Blob([bytes], { type: 'image/jpeg' }) };

describe('Android-compatible Journey backup', () => {
  it('writes the v2.0 Android entries, image paths and optional web preferences', async () => {
    const archive = await createJourneyBackup({
      notes: [sampleNote()],
      blobs: [stored, draftStored],
      draft,
      settings: { showAnnotations: false, soundEnabled: false, tagOrder: ['迁移'], sort: 'updated-desc' },
      now: new Date(2026, 0, 2, 3, 4, 5)
    });
    const zip = await JSZip.loadAsync(archive);
    expect(Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort()).toEqual([
      'backup.json',
      'images/draft/draft-image.jpg',
      'images/note-1/image-1.jpg',
      'notes.json',
      'settings.json'
    ]);
    const backup = JSON.parse(await zip.file('backup.json')!.async('string'));
    expect(backup.version).toBe('2.0');
    expect(backup.backupTime).toBe('2026-01-02 03:04:05');
    expect(backup.notes[0].createdAt).toBe('2025-09-14T09:30:00.000');
    expect(backup.notes[0].images[0]).toMatchObject({
      backupPath: 'images/note-1/image-1.jpg',
      uri: null,
      filePath: null,
      mimeType: 'image/jpeg'
    });
    expect(backup.settings).toMatchObject({
      draftContent: '没有写完的草稿',
      draftTags: [],
      showAnnotations: false
    });
    expect(backup.settings.draftImages[0]).toMatchObject({
      uri: 'images/draft/draft-image.jpg',
      filePath: 'images/draft/draft-image.jpg'
    });
    expect(backup.webSettings).toMatchObject({ soundEnabled: false, tagOrder: ['迁移'], sort: 'updated-desc' });
    expect(JSON.parse(await zip.file('notes.json')!.async('string'))).toEqual(backup.notes);
    expect(backupFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe('journey_backup_20260102_030405.zip');
  });

  it('round-trips notes, local timestamps, annotations, images, draft and preferences', async () => {
    const archive = await createJourneyBackup({
      notes: [sampleNote()],
      blobs: [stored, draftStored],
      draft,
      settings: { showAnnotations: false, soundEnabled: false, tagOrder: ['迁移'], sort: 'updated-desc' }
    });
    const imported = await readJourneyBackup(archive, new Date(2030, 0, 1));
    expect(imported.notes).toHaveLength(1);
    expect(imported.notes[0]).toMatchObject({
      id: 'note-1',
      content: '一条用于迁移的笔记',
      rawContent: '一条用于 #迁移 的笔记 #旧标签',
      tags: ['迁移', '旧标签'],
      createdAt: '2025-09-14T09:30:00.000',
      updatedAt: '2025-10-01T18:20:00.000'
    });
    expect(imported.notes[0].annotations[0].content).toBe('后来补充的批注');
    expect(imported.notes[0].images[0]).not.toHaveProperty('missing');
    expect(imported.draft?.content).toBe('没有写完的草稿');
    expect(imported.settings).toEqual({
      showAnnotations: false,
      soundEnabled: false,
      tagOrder: ['迁移'],
      sort: 'updated-desc'
    });
    expect(imported.blobs).toHaveLength(2);
    expect(await readBlobBytes(imported.blobs[0].blob)).toEqual(bytes);
  });

  it('reads an older Android-shaped archive, including null collections and missing images', async () => {
    const zip = new JSZip();
    zip.file('backup.json', JSON.stringify({
      version: '2.0',
      backupTime: '2025-01-01 08:00:00',
      notes: [{
        id: 'legacy',
        content: '旧笔记',
        rawContent: null,
        tags: null,
        images: [
          { id: 'present', backupPath: 'images/legacy/present.png', createdAt: '2024-01-02T03:04:05', mimeType: 'image/png' },
          { id: 'absent', backupPath: 'images/legacy/absent.jpg', createdAt: null }
        ],
        createdAt: '2024-01-02T03:04:05',
        updatedAt: null,
        annotations: [{ id: 'a1', content: '保留', createdAt: '2024-02-01T00:00:00' }, { id: 'a2', content: '   ' }]
      }],
      settings: { draftContent: '', draftTags: null, draftImages: null, showAnnotations: false }
    }));
    zip.file('images/legacy/present.png', new Uint8Array([137, 80, 78, 71]));
    const imported = await readJourneyBackup(await zip.generateAsync({ type: 'uint8array' }), new Date(2025, 0, 1));
    expect(imported.notes[0].tags).toEqual([]);
    expect(imported.notes[0].createdAt).toBe('2024-01-02T03:04:05.000');
    expect(imported.notes[0].annotations).toHaveLength(1);
    expect(imported.notes[0].images[0].mimeType).toBe('image/png');
    expect(imported.notes[0].images[1].missing).toBe(true);
    expect(imported.missingImages).toBe(1);
    expect(imported.warnings.join('')).toContain('1 张图片');
    expect(imported.settings.showAnnotations).toBe(false);
  });

  it('never follows an image path outside images/ and rejects archives without backup data', async () => {
    const zip = new JSZip();
    zip.file('backup.json', JSON.stringify({
      notes: [{ id: 'x', content: 'x', createdAt: '2025-01-01T00:00:00', images: [{ id: 'bad', backupPath: '../../secret.txt' }] }]
    }));
    zip.file('secret.txt', 'must not be read');
    const imported = await readJourneyBackup(await zip.generateAsync({ type: 'uint8array' }));
    expect(imported.notes[0].images[0].missing).toBe(true);
    expect(imported.blobs).toHaveLength(0);

    const empty = new JSZip();
    empty.file('hello.txt', 'no');
    await expect(readJourneyBackup(await empty.generateAsync({ type: 'uint8array' }))).rejects.toBeInstanceOf(InvalidBackupError);
    await expect(readJourneyBackup(new TextEncoder().encode('not a zip'))).rejects.toBeInstanceOf(InvalidBackupError);
    const badJson = new JSZip();
    badJson.file('backup.json', '{broken');
    await expect(readJourneyBackup(await badJson.generateAsync({ type: 'uint8array' }))).rejects.toThrow('JSON');
  });

  it('gives colliding legacy ids fresh identities so they cannot overwrite each other', async () => {
    const zip = new JSZip();
    zip.file('backup.json', JSON.stringify({
      notes: [
        { id: 'same', content: 'one', createdAt: '2025-01-01T00:00:00' },
        { id: 'same', content: 'two', createdAt: '2025-01-01T00:00:00' }
      ]
    }));
    const imported = await readJourneyBackup(await zip.generateAsync({ type: 'uint8array' }));
    expect(new Set(imported.notes.map((note) => note.id)).size).toBe(2);
    expect(imported.notes.map((note) => note.content)).toEqual(['one', 'two']);
  });
});
