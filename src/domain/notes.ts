import { removeTags, extractTags } from './tags';
import type { Annotation, LocalDateTime, Note, NoteQuery } from './types';
import { newId } from './types';

export function filterAndSortNotes(notes: Note[], query: NoteQuery): Note[] {
  const search = query.search.toLocaleLowerCase();
  const selected = notes.filter((note) => {
    if (query.date && note.createdAt) {
      const date = note.createdAt.slice(0, 10);
      if (date < query.date.from || date > query.date.to) return false;
    } else if (query.date && !note.createdAt) {
      return false;
    }
    if (query.tag !== null && !note.tags.includes(query.tag)) return false;
    if (!search.trim()) return true;
    return (
      note.content.toLocaleLowerCase().includes(search) ||
      note.tags.some((tag) => tag.toLocaleLowerCase().includes(search))
    );
  });
  return sortNotes(selected, query.sort);
}

function sortableDate(note: Note, byUpdate: boolean): string | null {
  return byUpdate ? note.updatedAt ?? note.createdAt : note.createdAt;
}

export function sortNotes(notes: Note[], order: NoteQuery['sort']): Note[] {
  const byUpdate = order.startsWith('updated');
  const descending = order.endsWith('desc');
  return [...notes].sort((left, right) => {
    const a = sortableDate(left, byUpdate);
    const b = sortableDate(right, byUpdate);
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return (a < b ? -1 : 1) * (descending ? -1 : 1);
  });
}

export function annotationsNewestFirst(note: Note): Annotation[] {
  return [...note.annotations].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createNoteFromRaw(
  rawContent: string,
  images: Note['images'],
  createdAt: LocalDateTime,
  id = newId()
): Note {
  return {
    id,
    content: removeTags(rawContent),
    rawContent,
    tags: extractTags(rawContent),
    images,
    createdAt,
    updatedAt: null,
    annotations: []
  };
}

export function welcomeNote(now: LocalDateTime): Note {
  return createNoteFromRaw(
    [
      '欢迎使用 Journey',
      '',
      '这里是只属于你的本地笔记本。写下此刻的想法，用 # 标签 把它们串起来；输入 # 时会出现已有标签。',
      '',
      '可以在设置里创建完整备份，也可以把 Android 版 Journey 的备份带到这里。记录保存在当前浏览器，换设备或清理站点数据前记得先备份。',
      '',
      '#指南 #Journey'
    ].join('\n'),
    [],
    now
  );
}

export function countWords(note: Note): number {
  return Array.from(note.content.replace(/\s/g, '')).length;
}
