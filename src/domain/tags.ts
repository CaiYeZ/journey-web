import type { LocalDateTime, Note } from './types';

export interface TagSpan {
  start: number;
  end: number;
  name: string;
}

/**
 * This is the grammar used by the Android app: a hash, one or more characters
 * other than whitespace/hash, followed by whitespace or the end of the text.
 * Changing it during a port would silently change imported tags and content.
 */
export const TAG_SOURCE = '#([^\\s#]+)(?=\\s|$)';

export function tagSpans(text: string): TagSpan[] {
  const expression = new RegExp(TAG_SOURCE, 'g');
  const spans: TagSpan[] = [];
  let match: RegExpExecArray | null;
  while ((match = expression.exec(text)) !== null) {
    spans.push({ start: match.index, end: match.index + match[0].length, name: match[1] });
  }
  return spans;
}

export function extractTags(text: string): string[] {
  return [...new Set(tagSpans(text).map((span) => span.name).filter(Boolean))];
}

export function removeTags(text: string): string {
  return text.replace(new RegExp(TAG_SOURCE, 'g'), '').replace(/ +/g, ' ').trim();
}

export function isValidTagName(name: string): boolean {
  return name.length > 0 && !/[\s#]/.test(name);
}

/** Returns the prefix being typed at the caret, or null when the caret is not in a tag. */
export function typingTagAt(text: string, caret: number): string | null {
  if (caret <= 0) return null;
  const hash = text.lastIndexOf('#', caret - 1);
  if (hash < 0) return null;
  const prefix = text.slice(hash + 1, caret);
  return /\s/.test(prefix) ? null : prefix;
}

export function insertTagAtCaret(
  text: string,
  caret: number,
  tag: string
): { text: string; caret: number } {
  const safeCaret = Math.max(0, Math.min(caret, text.length));
  const hash = text.lastIndexOf('#', safeCaret - 1);
  if (hash < 0) return { text, caret: safeCaret };
  const suffix = text.slice(safeCaret);
  const next = `${text.slice(0, hash)}#${tag} ${suffix.replace(/^[ \t]/, '')}`;
  return { text: next, caret: hash + tag.length + 2 };
}

export function insertHashAtSelection(text: string, start: number, end: number): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, end, text.length));
  const to = Math.max(0, Math.min(Math.max(start, end), text.length));
  return { text: `${text.slice(0, from)}#${text.slice(to)}`, caret: from + 1 };
}

export function orderedTags(allTags: string[], order: string[]): string[] {
  const unique = [...new Set(allTags)];
  const known = order.filter((tag) => unique.includes(tag));
  const knownSet = new Set(known);
  return [...known, ...unique.filter((tag) => !knownSet.has(tag)).sort()];
}

export function renameTagInText(text: string, oldName: string, newName: string): string {
  let cursor = 0;
  let result = '';
  for (const span of tagSpans(text)) {
    if (span.name !== oldName) continue;
    result += text.slice(cursor, span.start) + `#${newName}`;
    cursor = span.end;
  }
  return result + text.slice(cursor);
}

export function removeTagFromText(text: string, name: string): string {
  let cursor = 0;
  let result = '';
  for (const span of tagSpans(text)) {
    if (span.name !== name) continue;
    result += text.slice(cursor, span.start);
    cursor = span.end;
  }
  return (result + text.slice(cursor))
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .trim();
}

export function renameTagOnNote(
  note: Note,
  oldName: string,
  newName: string,
  updatedAt: LocalDateTime
): Note {
  if (oldName === newName || !note.tags.includes(oldName)) return note;
  const mapped = note.tags.map((tag) => (tag === oldName ? newName : tag));
  return {
    ...note,
    tags: [...new Set(mapped)],
    rawContent: note.rawContent === null ? null : renameTagInText(note.rawContent, oldName, newName),
    updatedAt
  };
}

export function removeTagFromNote(note: Note, name: string, updatedAt: LocalDateTime): Note {
  if (!note.tags.includes(name)) return note;
  return {
    ...note,
    tags: note.tags.filter((tag) => tag !== name),
    rawContent: note.rawContent === null ? null : removeTagFromText(note.rawContent, name),
    updatedAt
  };
}
