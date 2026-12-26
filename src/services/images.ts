import { newId, type ImageMeta, type LocalDateTime, type StoredBlob } from '../domain/types';

const MAX_SOURCE_BYTES = 50 * 1024 * 1024;
const MAX_EDGE = 1920;
const JPEG_QUALITY = 0.85;

async function decode(file: File): Promise<{ source: ImageBitmap | HTMLImageElement; width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bitmap, width: bitmap.width, height: bitmap.height };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const node = new Image();
      node.onload = () => resolve(node);
      node.onerror = () => reject(new Error('decode failed'));
      node.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function prepareImage(
  file: File,
  createdAt: LocalDateTime
): Promise<{ meta: ImageMeta; stored: StoredBlob }> {
  if (!file.type.startsWith('image/')) throw new Error(`“${file.name}”不是图片文件`);
  if (file.size > MAX_SOURCE_BYTES) throw new Error(`“${file.name}”超过 50 MB，未添加`);
  let decoded: Awaited<ReturnType<typeof decode>>;
  try {
    decoded = await decode(file);
  } catch {
    throw new Error(`无法读取“${file.name}”，请换成浏览器支持的 JPG、PNG 或 WebP`);
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(decoded.width, decoded.height));
  const width = Math.max(1, Math.round(decoded.width * scale));
  const height = Math.max(1, Math.round(decoded.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    if ('close' in decoded.source) decoded.source.close();
    throw new Error('当前浏览器无法处理图片');
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(decoded.source, 0, 0, width, height);
  if ('close' in decoded.source) decoded.source.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY)
  );
  if (!blob) throw new Error(`无法压缩“${file.name}”`);
  const id = newId();
  return {
    meta: {
      id,
      createdAt,
      mimeType: 'image/jpeg',
      width,
      height,
      sizeBytes: blob.size
    },
    stored: { id, mimeType: 'image/jpeg', blob }
  };
}
