import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Hash,
  ImagePlus,
  LoaderCircle,
  Trash2,
  X
} from 'lucide-react';
import type { ImageMeta, Note, StoredBlob } from '../domain/types';
import type { JourneyApi } from '../state/useJourney';
import {
  extractTags,
  insertHashAtSelection,
  insertTagAtCaret,
  orderedTags,
  removeTagFromText,
  removeTags,
  tagSpans,
  typingTagAt
} from '../domain/tags';
import {
  datetimeLocalValue,
  formatNoteDate,
  localDateTimeNow,
  withDatetimeLocalValue
} from '../domain/time';
import { prepareImage } from '../services/images';
import { playSavedSound } from '../services/sound';
import { Lightbox } from './Lightbox';
import { ImageUnavailable, useImageUrl } from './StoredImage';
import type { ToastTone } from './Toast';

interface NoteEditorProps {
  api: JourneyApi;
  noteId: string | null;
  onBack: () => void;
  onDone: (note: Note) => void;
  notify: (text: string, tone?: ToastTone) => void;
  onDirtyChange: (dirty: boolean) => void;
}

function startTextFor(note: Note): string {
  if (note.rawContent !== null) return note.rawContent;
  // Older records can have tags but no rawContent. Put them back into the editable
  // text instead of silently dropping them the first time this note is saved.
  if (!note.tags.length) return note.content;
  return `${note.content}${note.content.trim() ? '\n\n' : ''}${note.tags.map((tag) => `#${tag}`).join(' ')}`;
}

function EditorImage({
  image,
  api,
  localBlob,
  onPreview,
  onRemove
}: {
  image: ImageMeta;
  api: JourneyApi;
  localBlob?: StoredBlob;
  onPreview: () => void;
  onRemove: () => void;
}) {
  const local = useMemo(
    () => (localBlob ? new Map([[image.id, localBlob]]) : undefined),
    [image.id, localBlob]
  );
  const url = useImageUrl(api.getBlob, image, local);
  return (
    <div className="editor-thumb">
      <button type="button" onClick={onPreview} aria-label="查看这张图片">
        {url ? <img src={url} alt="" /> : <ImageUnavailable compact />}
      </button>
      <button type="button" className="thumb-remove" onClick={onRemove} aria-label="移除这张图片">
        <Trash2 size={14} />
      </button>
    </div>
  );
}

export function NoteEditor({ api, noteId, onBack, onDone, notify, onDirtyChange }: NoteEditorProps) {
  const isNew = noteId === null;
  const original = isNew ? undefined : api.notes.find((note) => note.id === noteId);
  const originalDraft = isNew ? api.draft : null;
  const initialText = isNew ? (originalDraft?.content ?? '') : startTextFor(original!);
  const initialImages = isNew ? (originalDraft?.images ?? []) : (original?.images ?? []);
  const [text, setText] = useState(initialText);
  const [images, setImages] = useState<ImageMeta[]>(initialImages);
  const [pendingBlobs, setPendingBlobs] = useState<Map<string, StoredBlob>>(() => new Map());
  const [caret, setCaret] = useState(initialText.length);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [suggestDismissed, setSuggestDismissed] = useState(true);
  const [imageBusy, setImageBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const [createdAt, setCreatedAt] = useState(original?.createdAt ?? null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const draftTimer = useRef<number | null>(null);
  const latestText = useRef(text);
  const latestImages = useRef(images);
  latestText.current = text;
  latestImages.current = images;

  const developerMode = api.preferences.developerMode;
  const tags = useMemo(() => extractTags(text), [text]);
  const tagPrefix = useMemo(() => typingTagAt(text, caret), [caret, text]);
  const suggestions = useMemo(() => {
    if (tagPrefix === null || suggestDismissed) return [];
    const ordered = orderedTags(
      api.notes.flatMap((note) => note.tags),
      api.preferences.tagOrder
    );
    return ordered.filter((tag) => tag.toLocaleLowerCase().startsWith(tagPrefix.toLocaleLowerCase())).slice(0, 8);
  }, [api.notes, api.preferences.tagOrder, suggestDismissed, tagPrefix]);
  useEffect(() => {
    setSuggestIndex(0);
  }, [tagPrefix]);
  const visibleTags = useMemo(() => {
    if (!suggestions.length || caret <= 0) return tags;
    const hash = text.lastIndexOf('#', Math.min(caret, text.length) - 1);
    const unfinished = tagSpans(text).find((span) => span.start === hash && span.end === text.length);
    return unfinished ? extractTags(text.slice(0, hash)) : tags;
  }, [caret, suggestions.length, tags, text]);

  const positionSuggestions = () => {
    const textarea = textareaRef.current;
    const popup = suggestionsRef.current;
    const mirror = mirrorRef.current;
    const container = textarea?.parentElement;
    if (!textarea || !popup || !mirror || !container) return;

    // Measure the real text caret with the same wrapping rules as the visible mirror.
    const measure = mirror.cloneNode(false) as HTMLDivElement;
    measure.setAttribute('aria-hidden', 'true');
    measure.textContent = textarea.value.slice(0, textarea.selectionStart);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    measure.appendChild(marker);
    Object.assign(measure.style, {
      position: 'absolute',
      inset: 'auto',
      top: '0',
      left: '0',
      width: `${textarea.clientWidth}px`,
      height: 'auto',
      zIndex: '-1',
      overflow: 'visible',
      visibility: 'hidden',
      pointerEvents: 'none'
    });
    container.appendChild(measure);
    const markerRect = marker.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    measure.remove();

    const caretX = markerRect.left - containerRect.left - textarea.scrollLeft + markerRect.width / 2;
    const caretTop = markerRect.top - containerRect.top - textarea.scrollTop;
    const caretBottom = caretTop + markerRect.height;
    const gutter = 8;
    const maxLeft = Math.max(gutter, container.clientWidth - popup.offsetWidth - gutter);
    const left = Math.min(Math.max(gutter, caretX - popup.offsetWidth / 2), maxLeft);
    let top = caretBottom + 8;
    let placement = 'below';
    if (top + popup.offsetHeight > container.clientHeight - gutter) {
      const above = caretTop - popup.offsetHeight - 8;
      if (above >= gutter) {
        top = above;
        placement = 'above';
      } else {
        top = Math.max(gutter, container.clientHeight - popup.offsetHeight - gutter);
      }
    }
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
    popup.dataset.placement = placement;
    popup.style.setProperty('--arrow-left', `${Math.min(popup.offsetWidth - 16, Math.max(16, caretX - left))}px`);
  };

  useLayoutEffect(() => {
    positionSuggestions();
  }, [suggestions, text, caret]);
  useEffect(() => {
    if (!suggestions.length) return;
    const reposition = () => positionSuggestions();
    window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
  }, [suggestions.length]);

  const initialImageIds = initialImages.map((image) => image.id).join('|');
  const currentImageIds = images.map((image) => image.id).join('|');
  const dirty =
    !isNew &&
    (text !== initialText ||
      currentImageIds !== initialImageIds ||
      (developerMode && createdAt !== original?.createdAt));

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const before = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [dirty]);

  useEffect(() => {
    if (!isNew) return;
    const timer = window.setTimeout(() => {
      const content = latestText.current;
      const currentImages = latestImages.current;
      void (async () => {
        try {
          if (!content && currentImages.length === 0) {
            if (api.draft) await api.discardDraft();
          } else {
            await api.saveDraft({ content, tags: extractTags(content), images: currentImages });
          }
        } catch (error) {
          notify(`草稿保存失败：${error instanceof Error ? error.message : String(error)}`, 'error');
        }
      })();
    }, 350);
    draftTimer.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (draftTimer.current === timer) draftTimer.current = null;
    };
    // api actions close over the repository and state setter; text/images are the data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, images, isNew]);

  const setSelection = (nextText: string, nextCaret: number) => {
    setText(nextText);
    setCaret(nextCaret);
    setSuggestDismissed(false);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const acceptSuggestion = (tag: string) => {
    const next = insertTagAtCaret(text, caret, tag);
    setSuggestDismissed(true);
    setSelection(next.text, next.caret);
  };

  const removeEditorTag = (tag: string) => {
    const nextText = removeTagFromText(text, tag);
    setSelection(nextText, Math.min(caret, nextText.length));
    setSuggestDismissed(true);
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setImageBusy(true);
    const addedMeta: ImageMeta[] = [];
    const addedBlobs: StoredBlob[] = [];
    const errors: string[] = [];
    try {
      for (const file of files) {
        try {
          const prepared = await prepareImage(file, localDateTimeNow());
          addedMeta.push(prepared.meta);
          addedBlobs.push(prepared.stored);
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      }
      if (addedMeta.length) {
        const nextImages = [...latestImages.current, ...addedMeta];
        if (isNew) {
          await api.saveDraft({
            content: latestText.current,
            tags: extractTags(latestText.current),
            images: nextImages
          }, addedBlobs);
        } else {
          setPendingBlobs((current) => {
            const next = new Map(current);
            for (const blob of addedBlobs) next.set(blob.id, blob);
            return next;
          });
        }
        latestImages.current = nextImages;
        setImages(nextImages);
      }
      for (const message of errors) notify(message, 'error');
      if (addedMeta.length && !errors.length) notify(`已添加 ${addedMeta.length} 张图片`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setImageBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeImage = async (id: string) => {
    if (!window.confirm('移除这张图片？保存后无法恢复。')) return;
    const nextImages = latestImages.current.filter((image) => image.id !== id);
    latestImages.current = nextImages;
    setImages(nextImages);
    setPendingBlobs((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    if (isNew) {
      try {
        await api.saveDraft({
          content: latestText.current,
          tags: extractTags(latestText.current),
          images: nextImages
        });
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error), 'error');
      }
    }
  };

  const save = async () => {
    if (saving) return;
    if (!text.trim() && images.length === 0) {
      notify('写一点内容，或添加一张图片', 'info');
      return;
    }
    setSaving(true);
    try {
      if (draftTimer.current !== null) {
        window.clearTimeout(draftTimer.current);
        draftTimer.current = null;
      }
      const now = localDateTimeNow();
      if (isNew) {
        await api.saveDraft({ content: text, tags: extractTags(text), images });
        const note = await api.finishDraft();
        playSavedSound(api.preferences.soundEnabled);
        notify('笔记已保存', 'success');
        onDirtyChange(false);
        onDone(note);
      } else {
        const current = api.notes.find((note) => note.id === noteId);
        if (!current) throw new Error('这条笔记已不存在，可能已在另一个页面中被删除');
        const next: Note = {
          ...current,
          content: removeTags(text),
          rawContent: text,
          tags: extractTags(text),
          images,
          updatedAt: now,
          createdAt: developerMode ? createdAt : current.createdAt
        };
        const newBlobs = [...pendingBlobs.values()].filter((blob) =>
          images.some((image) => image.id === blob.id)
        );
        await api.saveExisting(next, newBlobs);
        playSavedSound(api.preferences.soundEnabled);
        notify('笔记已保存', 'success');
        onDirtyChange(false);
        onDone(next);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!isNew && !original) {
    return (
      <section className="view narrow">
        <div className="empty-state">
          <h1>这条笔记不存在</h1>
          <p>它可能已经被删除，或者链接里的编号不正确。</p>
          <button type="button" className="button primary" onClick={onBack}>返回笔记</button>
        </div>
      </section>
    );
  }

  return (
    <section className="editor-view" aria-label={isNew ? '新建笔记' : '编辑笔记'}>
      <header className="editor-bar">
        <button type="button" className="icon-button" onClick={onBack} aria-label="返回">
          <ArrowLeft size={22} />
        </button>
        <div className="editor-title">
          <h1>{isNew ? '新笔记' : '编辑笔记'}</h1>
          <span>{isNew ? (text || images.length ? '草稿已保存在本机' : '从此刻开始写') : formatNoteDate(original?.createdAt ?? null)}</span>
        </div>
        <button type="button" className="button primary save-button" onClick={() => void save()} disabled={saving || imageBusy}>
          {saving ? <LoaderCircle size={17} className="spin" /> : <Check size={18} />}
          保存
        </button>
      </header>

      <div className="editor-paper">
        {!isNew && (
          <div className={`created-row ${developerMode ? 'is-developer' : ''}`}>
            <CalendarClock size={17} aria-hidden="true" />
            {developerMode ? (
              <label>
                <span>创建时间（开发者模式）</span>
                <input
                  type="datetime-local"
                  value={datetimeLocalValue(createdAt)}
                  onChange={(event) => setCreatedAt(withDatetimeLocalValue(createdAt, event.target.value))}
                />
              </label>
            ) : (
              <span>创建于 {formatNoteDate(createdAt)}</span>
            )}
          </div>
        )}

        <div className="editor-writing">
          <div className="editor-mirror" ref={mirrorRef} aria-hidden="true">
            {renderTagHighlights(text)}
            {text.endsWith('\n') ? '\u200b' : null}
          </div>
          <textarea
            ref={textareaRef}
            className="editor-textarea"
            aria-label="笔记正文"
            placeholder="现在的想法是…"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setCaret(event.target.selectionStart);
              setSuggestDismissed(false);
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onBlur={() => setSuggestDismissed(true)}
            onScroll={(event) => {
              if (mirrorRef.current) mirrorRef.current.scrollTop = event.currentTarget.scrollTop;
              if (suggestions.length) window.requestAnimationFrame(() => positionSuggestions());
            }}
            onKeyDown={(event) => {
              if (!suggestions.length) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSuggestIndex((value) => (value + 1) % suggestions.length);
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSuggestIndex((value) => (value - 1 + suggestions.length) % suggestions.length);
              } else if (event.key === 'Enter' || event.key === 'Tab') {
                event.preventDefault();
                acceptSuggestion(suggestions[suggestIndex] ?? suggestions[0]);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setSuggestDismissed(true);
              }
            }}
          />
          {suggestions.length > 0 && (
            <div ref={suggestionsRef} className="tag-suggestions">
              <div className="suggestion-meta">
                <span className="suggestion-caption"><Hash size={13} aria-hidden="true" /> 标签建议</span>
              </div>
              <div className="suggestion-options" role="listbox" aria-label="标签建议">
                {suggestions.map((tag, index) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === suggestIndex}
                    key={tag}
                    className={index === suggestIndex ? 'is-active' : ''}
                    onPointerDown={(event) => event.preventDefault()}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => acceptSuggestion(tag)}
                    onMouseEnter={() => setSuggestIndex(index)}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="editor-tag-row" aria-label="已使用的标签">
          <span className="editor-tag-row-label"><Hash size={14} aria-hidden="true" /> 标签</span>
          {tags.length > 0 ? (
            <div className="editor-tag-chips">
              {visibleTags.map((tag) => (
                <span className="editor-tag-chip" key={tag}>
                  #{tag}
                  <button
                    type="button"
                    aria-label={`移除标签 ${tag}`}
                    title="从正文中移除这个标签"
                    onClick={() => removeEditorTag(tag)}
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <span className="editor-tag-empty">还没有标签，在正文中输入 # 添加</span>
          )}
        </div>

        {images.length > 0 && (
          <div className="editor-images" aria-label="已添加的图片">
            {images.map((image, index) => (
              <EditorImage
                key={image.id}
                image={image}
                api={api}
                localBlob={pendingBlobs.get(image.id)}
                onPreview={() => setPreview(index)}
                onRemove={() => void removeImage(image.id)}
              />
            ))}
          </div>
        )}
        {imageBusy && (
          <p className="image-busy" role="status"><LoaderCircle size={16} className="spin" /> 正在处理图片…</p>
        )}

        <footer className="editor-tools">
          <button
            type="button"
            className="tool-button"
            aria-label="插入标签"
            onClick={() => {
              const element = textareaRef.current;
              const next = insertHashAtSelection(
                text,
                element?.selectionStart ?? caret,
                element?.selectionEnd ?? caret
              );
              setSelection(next.text, next.caret);
            }}
          >
            <Hash size={21} />
          </button>
          <button
            type="button"
            className="tool-button"
            aria-label="添加图片"
            disabled={imageBusy}
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlus size={21} />
          </button>
          <input
            ref={fileRef}
            className="visually-hidden"
            type="file"
            accept="image/*"
            multiple
            tabIndex={-1}
            onChange={(event) => void addFiles(Array.from(event.target.files ?? []))}
          />
          <span className="tool-hint">在正文中用 # 添加标签</span>
          <span className="char-count">{Array.from(text).length} 字符</span>
        </footer>
      </div>

      {preview !== null && (
        <Lightbox
          open
          images={images}
          initialIndex={preview}
          localBlobs={pendingBlobs}
          getBlob={api.getBlob}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}

function renderTagHighlights(text: string) {
  const spans = tagSpans(text);
  if (!spans.length) return text;
  const parts: Array<string | ReactElement> = [];
  let cursor = 0;
  spans.forEach((span, index) => {
    if (span.start > cursor) parts.push(text.slice(cursor, span.start));
    parts.push(
      <span className="hashtag-highlight" key={`${span.start}-${index}`}>
        {text.slice(span.start, span.end)}
      </span>
    );
    cursor = span.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
