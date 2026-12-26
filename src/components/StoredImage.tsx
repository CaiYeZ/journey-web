import { useEffect, useState, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import type { ImageMeta, StoredBlob } from '../domain/types';

export async function blobForImage(
  getBlob: (id: string) => Promise<StoredBlob | undefined>,
  image: ImageMeta,
  localBlobs?: Map<string, StoredBlob>
): Promise<Blob | null> {
  const local = localBlobs?.get(image.id);
  if (local) return local.blob;
  if (image.missing) return null;
  return (await getBlob(image.id))?.blob ?? null;
}

export function useImageUrl(
  getBlob: (id: string) => Promise<StoredBlob | undefined>,
  image: ImageMeta,
  localBlobs?: Map<string, StoredBlob>
): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setUrl(null);
    void blobForImage(getBlob, image, localBlobs).then((blob) => {
      if (!active || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // image identity is enough; getBlob is the stable repository operation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image.id, image.missing, localBlobs]);
  return url;
}

export function ImageUnavailable({ compact = false }: { compact?: boolean }): ReactNode {
  return (
    <span className={`image-unavailable ${compact ? 'is-compact' : ''}`}>
      <ImageOff size={compact ? 16 : 24} aria-hidden="true" />
      {!compact && <span>图片不可用</span>}
    </span>
  );
}
