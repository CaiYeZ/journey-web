import { useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronRight,
  Hash,
  History,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  X
} from 'lucide-react';
import type { JourneyApi } from '../state/useJourney';
import type { DateFilter, Note, NoteQuery, SortOrder } from '../domain/types';
import { isSortOrder, SORT_LABELS } from '../domain/types';
import { filterAndSortNotes } from '../domain/notes';
import { orderedTags } from '../domain/tags';
import { dateKeyNow, isValidDateKey } from '../domain/time';
import { DateFilterDialog } from './DateFilterDialog';
import { Dialog } from './Dialog';
import { NoteCard } from './NoteCard';
import type { ToastTone } from './Toast';

interface NotesViewProps {
  api: JourneyApi;
  search: string;
  navigate: (hash: string, options?: { replace?: boolean }) => void;
  notify: (text: string, tone?: ToastTone) => void;
  onManageTags: () => void;
}

function queryFrom(search: string, fallbackSort: SortOrder): NoteQuery {
  const params = new URLSearchParams(search);
  const rawSort = params.get('sort');
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  let date: DateFilter | null = null;
  if (isValidDateKey(from) && isValidDateKey(to)) {
    date = from <= to ? { from, to } : { from: to, to: from };
  }
  const tag = params.get('tag');
  return {
    search: params.get('q') ?? '',
    tag: tag && tag.length ? tag : null,
    sort: isSortOrder(rawSort) ? rawSort : fallbackSort,
    date
  };
}

function TagRail({
  api,
  tags,
  counts,
  active,
  onSelect,
  onManage
}: {
  api: JourneyApi;
  tags: string[];
  counts: Map<string, number>;
  active: string | null;
  onSelect: (tag: string | null) => void;
  onManage: () => void;
}) {
  const ordered = orderedTags(tags, api.preferences.tagOrder);
  return (
    <div className="tag-rail-content">
      <button
        type="button"
        className={`tag-rail-item all ${active === null ? 'is-active' : ''}`}
        onClick={() => onSelect(null)}
      >
        <span><Hash size={16} aria-hidden="true" /> 全部笔记</span>
        <b>{api.notes.length}</b>
      </button>
      <div className="rail-heading">
        <span>标签</span>
        <button type="button" onClick={onManage}><Settings2 size={15} /> 管理</button>
      </div>
      {ordered.length === 0 ? (
        <p className="rail-empty">正文中写 #标签 ，保存后就能在这里筛选。</p>
      ) : (
        <div className="tag-rail-list">
          {ordered.map((tag) => (
            <button
              type="button"
              key={tag}
              className={`tag-rail-item ${active === tag ? 'is-active' : ''}`}
              onClick={() => onSelect(tag)}
            >
              <span>#{tag}</span><b>{counts.get(tag) ?? 0}</b>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function NotesView({ api, search, navigate, notify, onManageTags }: NotesViewProps) {
  const query = useMemo(() => queryFrom(search, api.preferences.sort), [search, api.preferences.sort]);
  const filtered = useMemo(() => filterAndSortNotes(api.notes, query), [api.notes, query]);
  const allTags = useMemo(() => [...new Set(api.notes.flatMap((note) => note.tags))], [api.notes]);
  const counts = useMemo(() => new Map(allTags.map((tag) => [tag, api.notes.filter((note) => note.tags.includes(tag)).length])), [allTags, api.notes]);
  const [dateOpen, setDateOpen] = useState(false);
  const [mobileTags, setMobileTags] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Note | null>(null);
  const [deleting, setDeleting] = useState(false);
  const today = dateKeyNow();

  const writeQuery = (mutate: (params: URLSearchParams) => void, replace = true) => {
    const params = new URLSearchParams(search);
    mutate(params);
    const encoded = params.toString();
    navigate(`#/notes${encoded ? `?${encoded}` : ''}`, { replace });
  };
  const setTag = (tag: string | null) => {
    writeQuery((params) => { if (tag === null) params.delete('tag'); else params.set('tag', tag); });
    setMobileTags(false);
  };
  const clearDate = () => writeQuery((params) => { params.delete('from'); params.delete('to'); });
  const clearAllFilters = () =>
    writeQuery((params) => {
      params.delete('q'); params.delete('tag'); params.delete('from'); params.delete('to');
    });
  const hasFilters = Boolean(query.search || query.tag || query.date);
  const openEditor = (note: Note) => navigate(`#/note/${encodeURIComponent(note.id)}`);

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

  const rail = (
    <TagRail
      api={api}
      tags={allTags}
      counts={counts}
      active={query.tag}
      onSelect={setTag}
      onManage={() => { setMobileTags(false); onManageTags(); }}
    />
  );

  return (
    <div className="notes-layout">
      <section className="notes-main">
        <header className="view-head">
          <div>
            <p className="eyebrow">MY JOURNEY</p>
            <h1>笔记</h1>
            <p className="view-subtitle">
              {api.notes.length} 条记录
              {hasFilters ? `，当前显示 ${filtered.length} 条` : '，只保存在这台设备上'}
            </p>
          </div>
          <button type="button" className="button primary desktop-new" onClick={() => navigate('#/new')}>
            <Plus size={18} /> {api.draft ? '继续草稿' : '写一条'}
          </button>
        </header>

        <button type="button" className="anniversary-card" onClick={() => navigate('#/on-this-day')}>
          <span className="anniversary-icon"><History size={22} /></span>
          <span>
            <strong>往年今日</strong>
            <small>看看往年的今天，你写下了什么</small>
          </span>
          <ChevronRight size={20} aria-hidden="true" />
        </button>

        <div className="filter-toolbar">
          <label className="search-box">
            <Search size={18} aria-hidden="true" />
            <span className="visually-hidden">搜索笔记</span>
            <input
              type="search"
              placeholder="搜索正文或标签…"
              value={query.search}
              onChange={(event) => writeQuery((params) => {
                if (event.target.value) params.set('q', event.target.value); else params.delete('q');
              })}
            />
            {query.search && (
              <button type="button" aria-label="清空搜索" onClick={() => writeQuery((params) => params.delete('q'))}>
                <X size={16} />
              </button>
            )}
          </label>
          <button type="button" className="mobile-tag-button" onClick={() => setMobileTags(true)}>
            <Hash size={17} /> 标签
          </button>
          <button
            type="button"
            className={`toolbar-button ${query.date ? 'is-active' : ''}`}
            onClick={() => setDateOpen(true)}
          >
            <CalendarDays size={17} /> 日期
          </button>
          <label className="sort-box">
            <SlidersHorizontal size={17} aria-hidden="true" />
            <span className="visually-hidden">排序</span>
            <select
              aria-label="笔记排序"
              value={query.sort}
              onChange={(event) => {
                const next = event.target.value as SortOrder;
                api.setPreferences({ sort: next });
                writeQuery((params) => params.set('sort', next), false);
              }}
            >
              {Object.entries(SORT_LABELS).map(([value, label]) => (
                <option value={value} key={value}>{label}</option>
              ))}
            </select>
          </label>
        </div>

        {(query.tag || query.date) && (
          <div className="active-filters" aria-label="当前筛选">
            {query.tag && (
              <span className="filter-pill">#{query.tag}
                <button type="button" aria-label="清除标签筛选" onClick={() => setTag(null)}><X size={14} /></button>
              </span>
            )}
            {query.date && (
              <span className="filter-pill">
                创建日期 · {query.date.from}{query.date.to !== query.date.from ? ` 至 ${query.date.to}` : ''}
                <button type="button" aria-label="清除日期筛选" onClick={clearDate}><X size={14} /></button>
              </span>
            )}
          </div>
        )}

        {filtered.length > 0 ? (
          <div className="notes-list">
            {filtered.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                api={api}
                showComments={api.preferences.showAnnotations}
                onOpen={openEditor}
                onDelete={setPendingDelete}
                notify={notify}
                onTagClick={(tag) => setTag(tag)}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-mark"><Search size={28} /></span>
            <h2>{api.notes.length === 0 ? '本子里还是空的' : '没有符合条件的笔记'}</h2>
            <p>
              {api.notes.length === 0
                ? '写下第一条记录。它保存在这台设备上，不需要账号或网络。'
                : '换一个关键词，或清除搜索、标签和日期条件。'}
            </p>
            {hasFilters ? (
              <button type="button" className="button secondary" onClick={clearAllFilters}>清除全部筛选</button>
            ) : (
              <button type="button" className="button primary" onClick={() => navigate('#/new')}><Plus size={17} /> 写第一条</button>
            )}
          </div>
        )}

      </section>

      <Dialog open={mobileTags} onClose={() => setMobileTags(false)} title="按标签筛选" className="mobile-tag-dialog">
        {rail}
      </Dialog>

      <DateFilterDialog
        open={dateOpen}
        initial={query.date}
        todayKey={today}
        onApply={(filter) => writeQuery((params) => {
          params.set('from', filter.from);
          params.set('to', filter.to);
        })}
        onClear={clearDate}
        onClose={() => setDateOpen(false)}
      />

      <Dialog open={pendingDelete !== null} onClose={() => { if (!deleting) setPendingDelete(null); }} title="删除这条笔记？">
        <div className="confirm-body">
          <p>「{pendingDelete?.content.trim().slice(0, 80) || '图片笔记'}」以及它的批注和图片都会从本机删除，无法撤销。</p>
          <div className="dialog-actions">
            <button type="button" className="button quiet" onClick={() => setPendingDelete(null)} disabled={deleting}>取消</button>
            <span className="action-spacer" />
            <button type="button" className="button danger-solid" onClick={() => void confirmDelete()} disabled={deleting}>
              {deleting ? '正在删除…' : '确认删除'}
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
