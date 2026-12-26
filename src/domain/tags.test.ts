import { describe, expect, it } from 'vitest';
import {
  extractTags,
  insertHashAtSelection,
  insertTagAtCaret,
  isValidTagName,
  orderedTags,
  removeTagFromNote,
  removeTagFromText,
  removeTags,
  renameTagInText,
  renameTagOnNote,
  tagSpans,
  typingTagAt
} from './tags';
import type { Note } from './types';

const note = (rawContent: string, tags: string[]): Note => ({
  id: 'n1',
  content: removeTags(rawContent),
  rawContent,
  tags,
  images: [],
  createdAt: '2025-01-01T08:00:00.000',
  updatedAt: null,
  annotations: []
});

describe('Journey hashtag grammar', () => {
  it('extracts distinct tags in first-seen order and supports Chinese', () => {
    expect(extractTags('今天 #学习 #生活 明天 #学习')).toEqual(['学习', '生活']);
    expect(extractTags('开头#英文标签 结尾')).toEqual(['英文标签']);
    expect(extractTags('#a#b tail')).toEqual(['b']);
    expect(extractTags('没有标签 #')).toEqual([]);
    expect(tagSpans('#一 #二').map((span) => span.name)).toEqual(['一', '二']);
  });

  it('removes tags for display but keeps the editing raw text intact', () => {
    expect(removeTags('今天 #学习 真不错 #生活')).toBe('今天 真不错');
    expect(removeTags('#a\n第二行 #b')).toBe('第二行');
    expect('今天 #学习 真不错').toBe('今天 #学习 真不错');
  });

  it('detects typing only while the caret is inside a tag', () => {
    expect(typingTagAt('写 #工', 4)).toBe('工');
    expect(typingTagAt('写 #工 后面', 4)).toBe('工');
    expect(typingTagAt('写 #工 后面', 7)).toBeNull();
    expect(typingTagAt('#', 1)).toBe('');
    expect(typingTagAt('abc', 0)).toBeNull();
  });

  it('replaces the unfinished fragment with the accepted tag and its trailing space', () => {
    expect(insertTagAtCaret('写 #工 后面', 4, '工作')).toEqual({ text: '写 #工作 后面', caret: 6 });
    expect(insertTagAtCaret('无标签', 3, '工作').text).toBe('无标签');
  });

  it('inserts a hash at the selection instead of splitting the selected word', () => {
    expect(insertHashAtSelection('hello world', 6, 11)).toEqual({ text: 'hello #', caret: 7 });
  });

  it('validates tag names with the same whitespace and hash restrictions', () => {
    expect(isValidTagName('学习')).toBe(true);
    expect(isValidTagName('a-b_c')).toBe(true);
    expect(isValidTagName('')).toBe(false);
    expect(isValidTagName('two words')).toBe(false);
    expect(isValidTagName('a#b')).toBe(false);
  });

  it('sorts known tags first and new tags alphabetically afterwards', () => {
    expect(orderedTags(['乙', '甲', 'a', 'b'], ['b', '旧', '乙'])).toEqual(['b', '乙', 'a', '甲']);
  });
});

describe('tag editing without substring corruption', () => {
  it('renames only exact tag tokens', () => {
    expect(renameTagInText('#work 和 #workshop 以及 #work。 #work', 'work', 'trip')).toBe(
      '#trip 和 #workshop 以及 #work。 #trip'
    );
  });

  it('removes exact tokens and keeps unrelated text and newlines', () => {
    expect(removeTagFromText('第一行 #旧的 保留\n第二行 #旧的 #其他', '旧的')).toBe(
      '第一行 保留\n第二行 #其他'
    );
  });

  it('updates the note tag list, raw text and updatedAt during a rename', () => {
    const now = '2026-01-01T12:00:00.000';
    const renamed = renameTagOnNote(note('#work #other 正文', ['work', 'other']), 'work', 'trip', now);
    expect(renamed.tags).toEqual(['trip', 'other']);
    expect(renamed.rawContent).toBe('#trip #other 正文');
    expect(renamed.updatedAt).toBe(now);
  });

  it('merges into an existing target without duplicate tags', () => {
    const now = '2026-01-01T12:00:00.000';
    const merged = renameTagOnNote(note('#old #new', ['old', 'new']), 'old', 'new', now);
    expect(merged.tags).toEqual(['new']);
  });

  it('only removes the requested tag from a note', () => {
    const now = '2026-01-01T12:00:00.000';
    const changed = removeTagFromNote(note('#a #b 文字', ['a', 'b']), 'a', now);
    expect(changed.tags).toEqual(['b']);
    expect(changed.content).toBe('文字');
    expect(changed.updatedAt).toBe(now);
  });
});
