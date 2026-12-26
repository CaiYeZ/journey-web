import { describe, expect, it } from 'vitest';
import { filterAndSortNotes, sortNotes, welcomeNote } from './notes';
import { notesOnThisDay } from './onThisDay';
import { extractTags, removeTags } from './tags';
import type { Note, NoteQuery } from './types';

function note(
  id: string,
  content: string,
  createdAt: string,
  extras: Partial<Note> = {}
): Note {
  return {
    id,
    content,
    rawContent: content,
    tags: [],
    images: [],
    createdAt,
    updatedAt: null,
    annotations: [],
    ...extras
  };
}

const notes = [
  note('a', '学习 TypeScript', '2025-09-14T09:30:00.000', { tags: ['学习'], updatedAt: '2025-12-01T10:00:00.000' }),
  note('b', '散步', '2026-09-14T18:45:00.000', { tags: ['生活'] }),
  note('c', '旧笔记', '2026-01-10T08:00:00.000', { updatedAt: '2026-02-01T12:00:00.000' }),
  note('d', '缺日期', '2025-01-01T00:00:00.000', { createdAt: null })
];
const base: NoteQuery = { search: '', tag: null, sort: 'created-desc', date: null };

describe('combined note filtering', () => {
  it('searches display content and tags, not raw markup or annotations', () => {
    expect(filterAndSortNotes(notes, { ...base, search: 'typescript' }).map((item) => item.id)).toEqual(['a']);
    expect(filterAndSortNotes(notes, { ...base, search: '生活' }).map((item) => item.id)).toEqual(['b']);
    expect(filterAndSortNotes(notes, { ...base, search: '#学习' })).toEqual([]);
  });

  it('combines tag and inclusive creation-date bounds', () => {
    expect(
      filterAndSortNotes(notes, { ...base, tag: '学习', date: { from: '2025-09-01', to: '2025-09-30' } })
        .map((item) => item.id)
    ).toEqual(['a']);
    expect(filterAndSortNotes(notes, { ...base, date: { from: '2026-01-01', to: '2026-01-31' } }).map((item) => item.id)).toEqual(['c']);
    expect(filterAndSortNotes(notes, { ...base, date: { from: '2025-01-01', to: '2025-01-01' } })).toEqual([]);
  });

  it('sorts both directions with missing creation dates always last', () => {
    const createdDesc = filterAndSortNotes(notes, base).map((item) => item.id);
    expect(createdDesc).toEqual(['b', 'c', 'a', 'd']);
    expect(sortNotes(notes, 'created-asc').map((item) => item.id)).toEqual(['a', 'c', 'b', 'd']);
    expect(sortNotes(notes, 'updated-desc').map((item) => item.id)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('uses creation time when an updated time is missing', () => {
    const sample = [note('x', 'x', '2025-01-01T00:00:00.000'), note('y', 'y', '2026-01-01T00:00:00.000')];
    expect(sortNotes(sample, 'updated-desc').map((item) => item.id)).toEqual(['y', 'x']);
  });
});

describe('on this day', () => {
  const history = [
    note('old1', '去年较早', '2025-09-14T08:00:00.000'),
    note('old2', '去年较晚', '2025-09-14T21:00:00.000'),
    note('older', '前年', '2024-09-14T12:00:00.000'),
    note('today', '今年不出现', '2026-09-14T12:00:00.000'),
    note('other', '不是同一天', '2025-09-15T12:00:00.000')
  ];
  it('groups earlier years newest-first and each year by time descending', () => {
    const groups = notesOnThisDay(history, '2026-09-14');
    expect(groups.map((group) => group.year)).toEqual([2025, 2024]);
    expect(groups[0].notes.map((item) => item.id)).toEqual(['old2', 'old1']);
  });
  it('matches February 29 only in leap years and never substitutes another day', () => {
    expect(notesOnThisDay([...history, note('leap', '闰日', '2024-02-29T10:00:00.000')], '2025-02-28')).toEqual([]);
    expect(notesOnThisDay([...history, note('leap', '闰日', '2024-02-29T10:00:00.000')], '2025-03-01')).toEqual([]);
    expect(notesOnThisDay([note('leap', '闰日', '2024-02-29T10:00:00.000')], '2028-02-29')[0].year).toBe(2024);
  });
});

describe('new notes', () => {
  it('creates display text and tags while retaining raw editing text', () => {
    const created = welcomeNote('2026-01-01T00:00:00.000');
    expect(created.rawContent).toContain('#指南');
    expect(created.tags).toEqual(extractTags(created.rawContent!));
    expect(created.content).toBe(removeTags(created.rawContent!));
    expect(created.updatedAt).toBeNull();
  });
});
