import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Pencil,
  Trash2,
  X
} from 'lucide-react';
import type { JourneyApi } from '../state/useJourney';
import { orderedTags } from '../domain/tags';
import { Dialog } from './Dialog';
import type { ToastTone } from './Toast';

interface TagManagerProps {
  open: boolean;
  api: JourneyApi;
  tags: string[];
  notify: (text: string, tone?: ToastTone) => void;
  onClose: () => void;
  onRenamed: (oldName: string, newName: string) => void;
  onRemoved: (name: string) => void;
}

export function TagManager({ open, api, tags, notify, onClose, onRenamed, onRemoved }: TagManagerProps) {
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const ordered = orderedTags(tags, api.preferences.tagOrder);
  const counts = new Map(tags.map((tag) => [tag, api.notes.filter((note) => note.tags.includes(tag)).length]));
  useEffect(() => {
    if (open) {
      setRenameId(null);
      setPendingDelete(null);
      setDragId(null);
    }
  }, [open]);

  const commitOrder = (next: string[]) => {
    api.setPreferences({ tagOrder: next });
  };
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= ordered.length) return;
    const next = [...ordered];
    [next[index], next[target]] = [next[target], next[index]];
    commitOrder(next);
  };
  const dropOn = (target: string) => {
    if (!dragId || dragId === target) return;
    const next = ordered.filter((tag) => tag !== dragId);
    next.splice(next.indexOf(target), 0, dragId);
    commitOrder(next);
    setDragId(null);
  };
  const pendingCount = pendingDelete
    ? api.notes.filter((note) => note.tags.includes(pendingDelete)).length
    : 0;
  const run = async (task: () => Promise<void>, success: string) => {
    setBusy(true);
    try {
      await task();
      notify(success, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="标签管理" className="tag-manager-dialog">
      <div className="tag-manager">
        <p className="dialog-note">拖动标签，或用箭头调整顺序。顺序与备份一起保存。</p>
        {ordered.length === 0 ? (
          <p className="empty-inline">写笔记时输入 #标签，保存后就会出现在这里。</p>
        ) : (
          <ul className="tag-manager-list">
            {ordered.map((tag, index) => (
              <li
                key={tag}
                draggable={renameId === null}
                onDragStart={() => setDragId(tag)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => { event.preventDefault(); dropOn(tag); }}
                onDragEnd={() => setDragId(null)}
                className={dragId === tag ? 'is-dragging' : ''}
              >
                <span className="drag-grip" aria-hidden="true"><GripVertical size={17} /></span>
                {renameId === tag ? (
                  <form
                    className="tag-rename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (renameText.trim() === tag) { setRenameId(null); return; }
                      void run(async () => {
                        await api.renameTag(tag, renameText.trim());
                        onRenamed(tag, renameText.trim());
                        setRenameId(null);
                      }, '标签已重命名');
                    }}
                  >
                    <input
                      autoFocus
                      aria-label="新标签名"
                      value={renameText}
                      maxLength={80}
                      onChange={(event) => setRenameText(event.target.value)}
                    />
                    <button type="submit" className="icon-button" aria-label="保存标签名" disabled={busy || !renameText.trim()}>
                      <Check size={18} />
                    </button>
                    <button type="button" className="icon-button" aria-label="取消重命名" onClick={() => setRenameId(null)}>
                      <X size={18} />
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="tag-name">#{tag}</span>
                    <span className="tag-count">{counts.get(tag) ?? 0} 条</span>
                    <button type="button" className="icon-button small" aria-label={`上移 ${tag}`} disabled={index === 0} onClick={() => move(index, -1)}>
                      <ArrowUp size={16} />
                    </button>
                    <button type="button" className="icon-button small" aria-label={`下移 ${tag}`} disabled={index === ordered.length - 1} onClick={() => move(index, 1)}>
                      <ArrowDown size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-button small"
                      aria-label={`重命名 ${tag}`}
                      onClick={() => { setRenameId(tag); setRenameText(tag); setPendingDelete(null); }}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button small danger-text"
                      aria-label={`删除 ${tag}`}
                      onClick={() => { setPendingDelete(tag); setRenameId(null); }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {pendingDelete && (
          <div className="tag-delete-box" role="alertdialog" aria-label="删除标签">
            <h3>删除 #{pendingDelete}？</h3>
            <p>它出现在 {pendingCount} 条笔记中。你可以只去掉标签，或把带有它的笔记一并删除。</p>
            <div className="dialog-actions">
              <button type="button" className="button quiet" onClick={() => setPendingDelete(null)}>取消</button>
              <span className="action-spacer" />
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  const name = pendingDelete;
                  void run(async () => {
                    await api.deleteTag(name);
                    onRemoved(name);
                    setPendingDelete(null);
                  }, '标签已从笔记中移除');
                }}
              >
                只移除标签
              </button>
              <button
                type="button"
                className="button danger-solid"
                disabled={busy}
                onClick={() => {
                  const name = pendingDelete;
                  void run(async () => {
                    await api.deleteTagAndNotes(name);
                    onRemoved(name);
                    setPendingDelete(null);
                  }, `已删除 #${name} 及关联笔记`);
                }}
              >
                删除标签和 {pendingCount} 条笔记
              </button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
