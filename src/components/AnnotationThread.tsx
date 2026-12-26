import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Check, ChevronDown, MessageCircle, Pencil, Send, Trash2 } from 'lucide-react';
import type { Note } from '../domain/types';
import type { JourneyApi } from '../state/useJourney';
import { formatNoteDate } from '../domain/time';
import type { ToastTone } from './Toast';

interface AnnotationThreadProps {
  note: Note;
  api: JourneyApi;
  notify: (text: string, tone?: ToastTone) => void;
}

/**
 * A quiet, single-device comment section: collapsed by default, no avatars,
 * identities, likes or reply chains. Opening one never affects other notes.
 */
export function AnnotationThread({ note, api, notify }: AnnotationThreadProps) {
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const comments = [...note.annotations].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const panelId = `comments-${note.id}`;

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  }, [text, expanded]);

  const toggle = () => {
    setExpanded((open) => {
      if (open) setEditingId(null);
      return !open;
    });
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const content = text.trim();
    if (!content || busy) return;
    setBusy('new');
    try {
      await api.addAnnotation(note.id, content);
      setText('');
      notify('评论已发布', 'success');
      window.requestAnimationFrame(() => inputRef.current?.focus());
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async (commentId: string) => {
    const content = editingText.trim();
    if (!content || busy) return;
    setBusy(commentId);
    try {
      await api.updateAnnotation(note.id, commentId, content);
      setEditingId(null);
      notify('评论已更新', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (commentId: string) => {
    if (!window.confirm('删除这条评论？此操作不可撤销。')) return;
    setBusy(commentId);
    try {
      await api.deleteAnnotation(note.id, commentId);
      if (editingId === commentId) setEditingId(null);
      notify('评论已删除', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <section className={`comment-thread ${expanded ? 'is-expanded' : ''}`} aria-label="评论区">
      <button
        type="button"
        className="comment-toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={toggle}
      >
        <span className="comment-toggle-label">
          <MessageCircle size={16} aria-hidden="true" /> 评论 <b>{comments.length}</b>
        </span>
        <span className="comment-toggle-action">
          {expanded ? '收起' : comments.length ? '展开' : '写评论'}
          <ChevronDown size={15} aria-hidden="true" />
        </span>
      </button>

      {expanded && (
        <div className="comment-panel" id={panelId}>
          {comments.length === 0 ? (
            <p className="comment-empty">还没有评论，来写第一条吧。</p>
          ) : (
            <div className="comment-list">
              {comments.map((comment) => (
                <article className={`comment-item ${editingId === comment.id ? 'is-editing' : ''}`} key={comment.id}>
                  <div className="comment-byline">
                    <time dateTime={comment.createdAt}>{formatNoteDate(comment.createdAt)}</time>
                    {comment.updatedAt && <span title={formatNoteDate(comment.updatedAt)}>已编辑</span>}
                    {editingId !== comment.id && (
                      <div className="comment-item-actions">
                        <button
                          type="button"
                          className="comment-icon-action"
                          title="编辑评论"
                          aria-label="编辑这条评论"
                          onClick={() => { setEditingId(comment.id); setEditingText(comment.content); }}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="comment-icon-action danger"
                          title="删除评论"
                          aria-label="删除这条评论"
                          disabled={busy === comment.id}
                          onClick={() => void remove(comment.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                  {editingId === comment.id ? (
                    <>
                      <textarea
                        autoFocus
                        aria-label="编辑评论"
                        rows={2}
                        maxLength={4000}
                        value={editingText}
                        onChange={(event) => setEditingText(event.target.value)}
                      />
                      <div className="comment-edit-actions">
                        <button type="button" className="comment-action" onClick={() => setEditingId(null)}>取消</button>
                        <button
                          type="button"
                          className="comment-save"
                          disabled={busy === comment.id || !editingText.trim()}
                          onClick={() => void saveEdit(comment.id)}
                        >
                          <Check size={14} /> 保存
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="comment-text">{comment.content}</p>
                  )}
                </article>
              ))}
            </div>
          )}

          <form className="comment-composer" onSubmit={(event) => void submit(event)}>
            <div className="comment-input-row">
              <label className="comment-input">
                <span className="visually-hidden">写评论</span>
                <textarea
                  ref={inputRef}
                  rows={1}
                  maxLength={4000}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={onComposerKeyDown}
                  placeholder="写评论…"
                  aria-label="写评论"
                />
              </label>
              <button type="submit" className="comment-send" disabled={busy === 'new' || !text.trim()}>
                <Send size={14} /> 发送
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
