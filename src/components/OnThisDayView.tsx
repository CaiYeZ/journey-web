import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarHeart, Plus } from 'lucide-react';
import type { JourneyApi } from '../state/useJourney';
import type { Note } from '../domain/types';
import { notesOnThisDay } from '../domain/onThisDay';
import { longDateLabel } from '../domain/time';
import { useTodayKey } from '../hooks/useTodayKey';
import { Dialog } from './Dialog';
import { NoteCard } from './NoteCard';
import type { ToastTone } from './Toast';

interface OnThisDayViewProps {
  api: JourneyApi;
  navigate: (hash: string, options?: { replace?: boolean }) => void;
  notify: (text: string, tone?: ToastTone) => void;
}

export function OnThisDayView({ api, navigate, notify }: OnThisDayViewProps) {
  const today = useTodayKey();
  const groups = useMemo(() => notesOnThisDay(api.notes, today), [api.notes, today]);
  const [pendingDelete, setPendingDelete] = useState<Note | null>(null);
  const [deleting, setDeleting] = useState(false);
  const previousDay = useRef(today);
  const total = groups.reduce((sum, group) => sum + group.notes.length, 0);
  const currentYear = Number(today.slice(0, 4));
  useEffect(() => {
    if (previousDay.current !== today) {
      previousDay.current = today;
      notify('日期已更新，往年今日已刷新', 'info');
    }
  }, [today, notify]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteNote(pendingDelete.id);
      notify('笔记已删除', 'success');
      setPendingDelete(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="anniversary-view">
      <header className="anniversary-head">
        <button type="button" className="icon-button" onClick={() => navigate('#/notes')} aria-label="返回笔记">
          <ArrowLeft size={21} />
        </button>
        <div>
          <p className="eyebrow">ON THIS DAY</p>
          <h1>往年今日</h1>
        </div>
      </header>
      <div className="anniversary-hero">
        <span className="hero-icon"><CalendarHeart size={28} /></span>
        <div>
          <strong>{longDateLabel(today)}</strong>
          <p>
            {total > 0
              ? `共 ${groups.length} 年 · ${total} 条笔记。按年份倒序，同一年内从新到旧。`
              : '以前的这一天，还没有留下笔迹。'}
          </p>
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="empty-state">
          <span className="empty-mark"><CalendarHeart size={30} /></span>
          <h2>还没有往年今日的笔记</h2>
          <p>今天写一条，明年今日再见。</p>
          <button type="button" className="button primary" onClick={() => navigate('#/new')}><Plus size={17} /> 写今日笔记</button>
        </div>
      ) : (
        <>
          <div className="anniversary-groups">
            {groups.map((group) => (
              <section key={group.year} className="year-group" aria-labelledby={`year-${group.year}`}>
                <h2 id={`year-${group.year}`}>
                  {group.year}年 <span>· {currentYear - group.year} 年前 · {group.notes.length} 条</span>
                </h2>
                <div className="notes-list">
                  {group.notes.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      api={api}
                      showComments={api.preferences.showAnnotations}
                      onOpen={(item) => navigate(`#/note/${encodeURIComponent(item.id)}`)}
                      onDelete={setPendingDelete}
                      notify={notify}
                      onTagClick={(tag) => navigate(`#/notes?tag=${encodeURIComponent(tag)}`)}
                      compactMeta
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
          <div className="anniversary-bottom">
            <button type="button" className="button primary" onClick={() => navigate('#/new')}><Plus size={18} /> 写今日笔记</button>
          </div>
        </>
      )}

      <Dialog open={pendingDelete !== null} onClose={() => { if (!deleting) setPendingDelete(null); }} title="删除这条笔记？">
        <div className="confirm-body">
          <p>它会同时从笔记列表和往年回顾中消失，批注和图片也无法恢复。</p>
          <div className="dialog-actions">
            <button type="button" className="button quiet" onClick={() => setPendingDelete(null)} disabled={deleting}>取消</button>
            <span className="action-spacer" />
            <button type="button" className="button danger-solid" onClick={() => void confirmDelete()} disabled={deleting}>确认删除</button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
