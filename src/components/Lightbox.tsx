import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, X } from 'lucide-react';
import type { ImageMeta, StoredBlob } from '../domain/types';
import { Dialog } from './Dialog';
import { ImageUnavailable, useImageUrl } from './StoredImage';

interface LightboxProps {
  open: boolean;
  images: ImageMeta[];
  initialIndex: number;
  localBlobs?: Map<string, StoredBlob>;
  getBlob: (id: string) => Promise<StoredBlob | undefined>;
  onClose: () => void;
}

export function Lightbox({ open, images, initialIndex, localBlobs, getBlob, onClose }: LightboxProps) {
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null);
  useEffect(() => {
    if (open) {
      setIndex(Math.max(0, Math.min(initialIndex, images.length - 1)));
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    }
  }, [open, initialIndex, images.length]);
  useEffect(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, [index]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1));
      if (event.key === 'ArrowRight') setIndex((value) => Math.min(images.length - 1, value + 1));
      if (event.key === '0') setZoom(1);
      if (event.key === '+' || event.key === '=') setZoom((value) => Math.min(4, value + 0.25));
      if (event.key === '-') setZoom((value) => Math.max(1, value - 0.25));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, images.length]);
  const current = images[index];
  return (
    <Dialog open={open} onClose={onClose} title="图片预览" className="lightbox-dialog" hideHeading>
      {current && (
        <div className="lightbox">
          <div className="lightbox-top">
            <span>{index + 1} / {images.length}</span>
            <button type="button" className="icon-button" onClick={onClose} aria-label="关闭图片预览">
              <X />
            </button>
          </div>
          <div
            className={`lightbox-stage ${zoom > 1 ? 'is-zoomed' : ''}`}
            onWheel={(event) => {
              event.preventDefault();
              const next = Math.min(4, Math.max(1, zoom + (event.deltaY < 0 ? 0.25 : -0.25)));
              setZoom(next);
              if (next === 1) setOffset({ x: 0, y: 0 });
            }}
            onPointerDown={(event) => {
              if (zoom <= 1) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { pointer: event.pointerId, x: event.clientX - offset.x, y: event.clientY - offset.y };
            }}
            onPointerMove={(event) => {
              if (!drag.current || drag.current.pointer !== event.pointerId) return;
              setOffset({ x: event.clientX - drag.current.x, y: event.clientY - drag.current.y });
            }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
          >
            <div className="lightbox-image-wrap" style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}>
              <LightboxImage image={current} getBlob={getBlob} localBlobs={localBlobs} zoom={zoom} onToggle={() => setZoom((value) => (value === 1 ? 2 : 1))} />
            </div>
          </div>
          <div className="lightbox-controls">
            <button type="button" onClick={() => setIndex((value) => Math.max(0, value - 1))} disabled={index === 0} aria-label="上一张">
              <ChevronLeft size={20} />
            </button>
            <button type="button" onClick={() => setZoom((value) => Math.max(1, value - 0.25))} disabled={zoom <= 1} aria-label="缩小">
              <Minus size={19} />
            </button>
            <button type="button" onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }} aria-label="还原">
              <RotateCcw size={18} />
            </button>
            <button type="button" onClick={() => setZoom((value) => Math.min(4, value + 0.25))} disabled={zoom >= 4} aria-label="放大">
              <Plus size={19} />
            </button>
            <button type="button" onClick={() => setIndex((value) => Math.min(images.length - 1, value + 1))} disabled={index >= images.length - 1} aria-label="下一张">
              <ChevronRight size={20} />
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function LightboxImage({
  image,
  getBlob,
  localBlobs,
  zoom,
  onToggle
}: {
  image: ImageMeta;
  getBlob: (id: string) => Promise<StoredBlob | undefined>;
  localBlobs?: Map<string, StoredBlob>;
  zoom: number;
  onToggle: () => void;
}) {
  const url = useImageUrl(getBlob, image, localBlobs);
  if (!url) return <ImageUnavailable />;
  return (
    <img
      src={url}
      alt={`笔记图片 ${image.width && image.height ? `${image.width}×${image.height}` : ''}`}
      draggable={false}
      onDoubleClick={() => { if (zoom === 1) onToggle(); }}
    />
  );
}
