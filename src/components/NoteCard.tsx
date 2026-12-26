import { useState } from 'react';
import {
  CalendarDays,
  Images,
  Pencil,
  Trash2
} from 'lucide-react';
import type { Note } from '../domain/types';
import type { JourneyApi } from '../state/useJourney';
import { countWords } from '../domain/notes';
import { formatNoteDate } from '../domain/time';
import { AnnotationThread } from './AnnotationThread';
import { Lightbox } from './Lightbox';
import { ImageUnavailable, useImageUrl } from './StoredImage';
import type { ToastTone } from './Toast';

interface NoteCardProps {
  note: Note;
  api: JourneyApi;
  showComments: boolean;
  onOpen: (note: Note) => void;
  onDelete: (note: Note) => void;
  notify: (text: string, tone?: ToastTone) => void;
  onTagClick?: (tag: string) => void;
  compactMeta?: boolean;
}

function NoteThumb({
  note,
  index,
  total,
  api,
  onOpen
}: {
  note: Note;
  index: number;
  total: number;
  api: JourneyApi;
  onOpen: (index: number) => void;
}) {
  const image = note.images[index];
  const url = useImageUrl(api.getBlob, image);
  const hiddenCount = total - 3;
  return (
    <button
      type="button"
      className="note-thumb"
      onClick={() => onOpen(index)}
      aria-label={`查看图片 ${index + 1}`}
    >
      {url ? <img src={url} alt="" loading="lazy" /> : <ImageUnavailable compact />}
      {index === 2 && hiddenCount > 0 && (
        <span className="thumb-more"><Images size={15} aria-hidden="true" />+{hiddenCount}</span>
      )}
    </button>
  );
}

export function NoteCard({
  note,
  api,
  showComments,
  onOpen,
  onDelete,
  notify,
  onTagClick,
  compactMeta = false
}: NoteCardProps) {
  const [preview, setPreview] = useState<number | null>(null);
  const previewText = note.content.trim();
  return (
    <article className="note-card" data-note-id={note.id}>
      <header className="note-card-head">
        <div className="note-date">
          <CalendarDays size={15} aria-hidden="true" />
          <time dateTime={note.createdAt ?? undefined}>{formatNoteDate(note.createdAt)}</time>
          {note.conflictCopy && <span className="conflict-badge" title="两台设备同时修改，同步时保留的另一份内容">同步冲突副本</span>}
        </div>
        <div className="note-actions" aria-label="笔记操作">
          <button type="button" className="note-action" aria-label="编辑这条笔记" onClick={() => onOpen(note)}>
            <Pencil size={15} aria-hidden="true" /> 编辑
          </button>
          <button
            type="button"
            className="note-action danger"
            aria-label="删除这条笔记"
            onClick={() => onDelete(note)}
          >
            <Trash2 size={15} aria-hidden="true" /> 删除
          </button>
        </div>
      </header>

      <div className="note-body">
        {previewText ? <p>{previewText}</p> : <p className="note-body-empty">只有图片的笔记</p>}
      </div>

      {note.images.length > 0 && (
        <div className={`note-images ${note.images.length === 1 ? 'is-single' : ''}`}>
          {note.images.slice(0, 3).map((image, index) => (
            <NoteThumb key={image.id} note={note} index={index} total={note.images.length} api={api} onOpen={setPreview} />
          ))}
        </div>
      )}

      {note.tags.length > 0 && (
        <div className="tag-row" aria-label="笔记标签">
          {note.tags.map((tag) => (
            <button type="button" className="tag-chip" key={tag} onClick={() => onTagClick?.(tag)}>
              #{tag}
            </button>
          ))}
        </div>
      )}

      <footer className={`note-meta ${compactMeta ? 'is-compact' : ''}`} aria-label="笔记信息">
        <span>字数 {countWords(note)}</span>
        <span>创建 {formatNoteDate(note.createdAt)}</span>
        <span>最后编辑 {formatNoteDate(note.updatedAt ?? note.createdAt)}</span>
      </footer>

      {showComments && <AnnotationThread note={note} api={api} notify={notify} />}

      {preview !== null && (
        <Lightbox
          open
          images={note.images}
          initialIndex={preview}
          getBlob={api.getBlob}
          onClose={() => setPreview(null)}
        />
      )}
    </article>
  );
}
