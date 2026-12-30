import { api, refresh, request } from './api';
export interface Media {
  id: string;
  name: string;
  kind: 'image' | 'video';
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  alt: string;
  tags: string[];
  favorite: number;
  folder_id: string | null;
  thumb: string | null;
  transcript: string | null;
  created_at: number;
}
export const mediaSrc = (m: { id: string }, dl = false) => `/m/${m.id}${dl ? '?dl=1' : ''}`;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const small = (src: CanvasImageSource, w: number, h: number) => {
  const k = Math.min(1, 360 / Math.max(w, h)),
    c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
};
export function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((ok, no) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.onloadeddata = () => ok(v);
    v.onerror = () => no(new Error('This video cannot be read by the browser.'));
    v.src = url;
  });
}
export const seek = (v: HTMLVideoElement, t: number) =>
  new Promise<void>((ok) => {
    v.onseeked = () => ok();
    v.currentTime = Math.min(t, Math.max(0, (v.duration || 0) - 0.05));
  });
async function probe(f: Blob) {
  if (f.type.startsWith('image/')) {
    const b = await createImageBitmap(f).catch(() => {
      throw new Error('This image cannot be read. It may be damaged.');
    });
    const r = { width: b.width, height: b.height, duration: null, thumb: small(b, b.width, b.height) };
    b.close();
    return r;
  }
  const u = URL.createObjectURL(f);
  try {
    const v = await loadVideo(u);
    await seek(v, Math.min(1, v.duration / 2));
    return {
      width: v.videoWidth,
      height: v.videoHeight,
      duration: Number.isFinite(v.duration) ? v.duration : null,
      thumb: small(v, v.videoWidth, v.videoHeight),
    };
  } catch {
    return { width: null, height: null, duration: null, thumb: null };
  } finally {
    URL.revokeObjectURL(u);
  }
}
const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};
/** Uploads in 1 MB parts. A part that fails is retried, so a short connection loss does not restart the file. */
export async function uploadFile(
  f: Blob,
  name: string,
  o: { folderId?: string | null; alt?: string; onProgress?: (p: number) => void } = {},
): Promise<{ media: Media; duplicate: boolean }> {
  const type = f.type || TYPES[name.split('.').pop()!.toLowerCase()] || '';
  if (!Object.values(TYPES).includes(type)) throw new Error(`${name}: use a JPEG, PNG, WebP, GIF, MP4, MOV or WebM file.`);
  const file = f.type ? f : new Blob([f], { type }),
    info = await probe(file),
    sha = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const i = await api.post('/media', {
    name,
    mime: type,
    size: file.size,
    ...info,
    sha256: sha,
    folderId: o.folderId ?? null,
    alt: o.alt ?? '',
  });
  if (i.duplicate) return { media: i.media, duplicate: true };
  let next = 0,
    done = 0;
  const worker = async () => {
    while (next < i.chunks) {
      const n = next++;
      for (let t = 0; ; t++)
        try {
          await request('PUT', `/media/${i.id}/chunks/${n}`, file.slice(n * i.chunk, (n + 1) * i.chunk));
          break;
        } catch (e: any) {
          if (t >= 4 || (e.status >= 400 && e.status < 500 && e.status !== 429)) throw e;
          await new Promise((r) => setTimeout(r, 600 * 2 ** t));
        }
      o.onProgress?.(++done / i.chunks);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const media = await api.post(`/media/${i.id}/complete`);
  refresh('/media');
  return { media, duplicate: false };
}
