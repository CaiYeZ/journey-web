import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenText,
  Hash,
  History,
  Plus,
  Settings2,
  Settings as SettingsIcon
} from 'lucide-react';
import { useJourney } from './state/useJourney';
import { NotesView } from './components/NotesView';
import { NoteEditor } from './components/NoteEditor';
import { OnThisDayView } from './components/OnThisDayView';
import { SettingsView } from './components/SettingsView';
import { Toast, type ToastMessage, type ToastTone } from './components/Toast';
import { TagManager } from './components/TagManager';
import { orderedTags } from './domain/tags';

type View = 'notes' | 'new' | 'edit' | 'on-this-day' | 'settings';

interface Route {
  view: View;
  id: string | null;
  search: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function parseRoute(rawHash: string): Route {
  const raw = rawHash.replace(/^#\/?/, '');
  const [pathPart, search = ''] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  try {
    if (parts[0] === 'note' && parts[1]) {
      return { view: 'edit', id: decodeURIComponent(parts[1]), search: '' };
    }
  } catch {
    return { view: 'notes', id: null, search: '' };
  }
  if (parts[0] === 'new') return { view: 'new', id: null, search: '' };
  if (parts[0] === 'on-this-day') return { view: 'on-this-day', id: null, search: '' };
  if (parts[0] === 'settings') return { view: 'settings', id: null, search: '' };
  return { view: 'notes', id: null, search };
}

const NAV: { view: View; hash: string; label: string; icon: typeof BookOpenText }[] = [
  { view: 'notes', hash: '#/notes', label: '笔记', icon: BookOpenText },
  { view: 'on-this-day', hash: '#/on-this-day', label: '往年今日', icon: History },
  { view: 'settings', hash: '#/settings', label: '设置', icon: SettingsIcon }
];

export default function App() {
  const api = useJourney();
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [installer, setInstaller] = useState<BeforeInstallPromptEvent | null>(null);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const dirtyRef = useRef(false);
  const routeRef = useRef(route);
  routeRef.current = route;
  const allTags = useMemo(() => [...new Set(api.notes.flatMap((note) => note.tags))], [api.notes]);
  const tagCounts = useMemo(
    () => new Map(allTags.map((tag) => [tag, api.notes.filter((note) => note.tags.includes(tag)).length])),
    [allTags, api.notes]
  );
  const sidebarTags = useMemo(
    () => orderedTags(allTags, api.preferences.tagOrder),
    [allTags, api.preferences.tagOrder]
  );
  const activeTag = route.view === 'notes' ? new URLSearchParams(route.search).get('tag') || null : null;

  const notify = useCallback((text: string, tone: ToastTone = 'success') => {
    setToast({ id: Date.now() + Math.random(), text, tone });
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);
  const handleDirtyChange = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);

  const navigate = useCallback((hash: string, options?: { replace?: boolean }) => {
    const target = hash.startsWith('#/') ? hash : `#/${hash}`;
    if (target !== window.location.hash) {
      if (dirtyRef.current && !window.confirm('还有未保存的修改。确定要离开吗？')) return;
      dirtyRef.current = false;
      window.history[options?.replace ? 'replaceState' : 'pushState'](null, '', target);
    }
    setRoute(parseRoute(target));
  }, []);

  useEffect(() => {
    if (!window.location.hash) {
      window.history.replaceState(null, '', '#/notes');
      setRoute(parseRoute('#/notes'));
    }
    const sync = () => {
      const next = parseRoute(window.location.hash);
      if (
        dirtyRef.current &&
        routeRef.current.view === 'edit' &&
        next.view !== 'edit' &&
        !window.confirm('还有未保存的修改。确定要离开吗？')
      ) {
        window.history.pushState(null, '', `#/note/${encodeURIComponent(routeRef.current.id ?? '')}`);
        return;
      }
      dirtyRef.current = false;
      setRoute(next);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  useEffect(() => {
    const titles: Record<View, string> = {
      notes: '笔记',
      new: '新笔记',
      edit: '编辑笔记',
      'on-this-day': '往年今日',
      settings: '设置'
    };
    document.title = `${titles[route.view]} · Journey`;
    if (route.view !== 'notes') window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [route.view, route.id]);

  useEffect(() => {
    const prompt = (event: Event) => {
      event.preventDefault();
      setInstaller(event as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', prompt);
    return () => window.removeEventListener('beforeinstallprompt', prompt);
  }, []);

  if (!api.ready) {
    if (api.fatalError) {
      return (
        <main className="fatal-screen">
          <span className="brand-seal big">J</span>
          <h1>无法打开本机记录库</h1>
          <p>{api.fatalError}</p>
          <p>这通常发生在浏览器禁用了站点存储、处于受限模式，或另一个旧页面占用了数据库时。请不要清除站点数据，先尝试关闭其他 Journey 页面后重新打开。</p>
          <button type="button" className="button primary" onClick={() => window.location.reload()}>重新打开</button>
        </main>
      );
    }
    return (
      <div className="splash" role="status">
        <span className="brand-seal big">J</span>
        <strong>Journey</strong>
        <p>正在翻开你的本子…</p>
      </div>
    );
  }

  const isEditor = route.view === 'new' || route.view === 'edit';
  const editing = route.view === 'edit' ? api.notes.find((note) => note.id === route.id) : undefined;

  const install = async () => {
    if (!installer) {
      notify('请用浏览器菜单里的「安装应用 / 添加到主屏幕」；通过 HTTPS 打开后即可离线使用。', 'info');
      return;
    }
    await installer.prompt();
    const result = await installer.userChoice;
    if (result.outcome === 'accepted') {
      setInstaller(null);
      notify('已开始安装 Journey', 'success');
    }
  };

  const selectSidebarTag = (tag: string | null) => {
    const params = new URLSearchParams(route.view === 'notes' ? route.search : '');
    if (tag === null) params.delete('tag');
    else params.set('tag', tag);
    const query = params.toString();
    setTagManagerOpen(false);
    navigate(`#/notes${query ? `?${query}` : ''}`);
  };

  const handleTagRenamed = (oldName: string, newName: string) => {
    if (activeTag !== oldName) return;
    const params = new URLSearchParams(route.search);
    params.set('tag', newName);
    navigate(`#/notes?${params.toString()}`);
  };

  const handleTagRemoved = (name: string) => {
    if (activeTag !== name) return;
    const params = new URLSearchParams(route.search);
    params.delete('tag');
    const query = params.toString();
    navigate(`#/notes${query ? `?${query}` : ''}`);
  };

  return (
    <div className={`app-shell ${isEditor ? 'is-editor' : ''}`}>
      <aside className="sidebar">
        <button type="button" className="brand" onClick={() => navigate('#/notes')}>
          <span className="brand-seal">J</span>
          <span className="brand-copy"><strong>Journey</strong><small>自己的笔记，自己的时间</small></span>
        </button>
        <button type="button" className="sidebar-new" onClick={() => navigate('#/new')}>
          <Plus size={19} /> {api.draft ? '继续草稿' : '写一条笔记'}
        </button>
        <div className="sidebar-scroll">
          <nav className="side-nav" aria-label="主导航">
            {NAV.map((item) => {
              const Icon = item.icon;
              const notesActive = item.view === 'notes' && (isEditor || (route.view === 'notes' && !activeTag));
              const active = item.view === 'notes' ? notesActive : route.view === item.view;
              return (
                <button
                  type="button"
                  key={item.view}
                  className={active ? 'is-active' : ''}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigate(item.hash)}
                >
                  <Icon size={19} aria-hidden="true" /> <span>{item.label}</span>
                  {item.view === 'notes' && <b>{api.notes.length}</b>}
                </button>
              );
            })}
          </nav>
          <section className="sidebar-tags" aria-label="标签筛选">
            <header className="sidebar-tags-head">
              <span>标签</span>
              <button
                type="button"
                aria-label="管理标签"
                disabled={sidebarTags.length === 0}
                onClick={() => setTagManagerOpen(true)}
              >
                <Settings2 size={14} /> 管理
              </button>
            </header>
            {sidebarTags.length === 0 ? (
              <p className="sidebar-tags-empty">正文中写 #标签 ，保存后就能在这里筛选。</p>
            ) : (
              <div className="sidebar-tag-list">
                {sidebarTags.map((tag) => {
                  const selected = activeTag === tag;
                  return (
                    <button
                      type="button"
                      key={tag}
                      className={`sidebar-tag-item ${selected ? 'is-active' : ''}`}
                      aria-pressed={selected}
                      onClick={() => selectSidebarTag(selected ? null : tag)}
                    >
                      <span><Hash size={14} aria-hidden="true" />{tag}</span>
                      <b>{tagCounts.get(tag) ?? 0}</b>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
        <div className="sidebar-foot">
          <span className="local-dot" />
          <div><strong>本机优先</strong><small>可选同步到你自己的 Google Drive</small></div>
        </div>
      </aside>

      <header className="mobile-top">
        <button type="button" className="brand" onClick={() => navigate('#/notes')}>
          <span className="brand-seal small">J</span>
          <strong>Journey</strong>
        </button>
        {!isEditor && (
          <button type="button" className="button primary small" onClick={() => navigate('#/new')}>
            <Plus size={16} /> {api.draft ? '继续' : '新笔记'}
          </button>
        )}
      </header>

      <main className="main">
        {api.fatalError && (
          <div className="storage-warning" role="alert">
            本机设置保存遇到问题：{api.fatalError}。笔记仍保存在 IndexedDB，请先创建备份。
          </div>
        )}
        {route.view === 'notes' && (
          <NotesView
            api={api}
            search={route.search}
            navigate={navigate}
            notify={notify}
            onManageTags={() => setTagManagerOpen(true)}
          />
        )}
        {route.view === 'new' && (
          <NoteEditor
            key="new"
            api={api}
            noteId={null}
            onBack={() => navigate('#/notes')}
            onDone={() => navigate('#/notes', { replace: true })}
            notify={notify}
            onDirtyChange={handleDirtyChange}
          />
        )}
        {route.view === 'edit' && editing && (
          <NoteEditor
            key={`edit-${editing.id}`}
            api={api}
            noteId={editing.id}
            onBack={() => navigate('#/notes')}
            onDone={() => navigate('#/notes', { replace: true })}
            notify={notify}
            onDirtyChange={handleDirtyChange}
          />
        )}
        {route.view === 'edit' && !editing && (
          <section className="view narrow">
            <div className="empty-state">
              <span className="empty-mark"><BookOpenText size={28} /></span>
              <h1>这条笔记不存在</h1>
              <p>它可能已被删除，或者链接里的编号不正确。</p>
              <button type="button" className="button primary" onClick={() => navigate('#/notes')}>返回笔记</button>
            </div>
          </section>
        )}
        {route.view === 'on-this-day' && <OnThisDayView api={api} navigate={navigate} notify={notify} />}
        {route.view === 'settings' && (
          <SettingsView api={api} notify={notify} canInstall={Boolean(installer)} onInstall={() => void install()} />
        )}
      </main>

      <nav className="mobile-nav" aria-label="主导航">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = route.view === item.view || (item.view === 'notes' && isEditor);
          return (
            <button
              type="button"
              key={item.view}
              className={active ? 'is-active' : ''}
              aria-current={active ? 'page' : undefined}
              onClick={() => navigate(item.hash)}
            >
              <Icon size={21} aria-hidden="true" /><span>{item.label}</span>
            </button>
          );
        })}
      </nav>
      <TagManager
        open={tagManagerOpen}
        api={api}
        tags={allTags}
        notify={notify}
        onClose={() => setTagManagerOpen(false)}
        onRenamed={handleTagRenamed}
        onRemoved={handleTagRemoved}
      />
      {toast && <Toast toast={toast} onDismiss={dismissToast} />}
    </div>
  );
}
