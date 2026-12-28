import type { Stroke } from './ink.ts';

// 書き込みに貼る写真。小さくして社内サーバーに置き、書き込みには場所（/slips/ink_…）だけを残す。

const LONG = 1800; // 長い辺の画素数

interface Kept { image: HTMLImageElement; state: 'wait' | 'ok' | 'bad'; done: Promise<void> }
const kept = new Map<string, Kept>();
const watching = new Set<() => void>();

function load(src: string): Kept {
  const have = kept.get(src);
  if (have) return have;
  const own: Kept = { image: new Image(), state: 'wait', done: Promise.resolve() };
  own.done = new Promise((go) => {
    const end = (state: 'ok' | 'bad') => {
      own.state = state;
      if (state === 'bad') setTimeout(() => kept.delete(src), 5000); // 通信が切れていただけなら、次に描くとき読み直す
      go();
      for (const tell of watching) tell();
    };
    own.image.onload = () => end('ok');
    own.image.onerror = () => end('bad');
    // 社内サーバーに置いた写真だけを開く（ink_ は書き込みに貼る写真、note_ はノートの本人だけの写真）
    if (/^\/slips\/(ink|note)_[\w.-]+$/.test(src)) own.image.src = src; else setTimeout(() => end('bad'));
  });
  kept.set(src, own);
  return own;
}

/** 描ける写真。読み込み中は 'wait'、開けなければ 'bad' */
export function photoOf(src: string): HTMLImageElement | 'wait' | 'bad' {
  const k = load(src);
  return k.state === 'ok' ? k.image : k.state;
}
/** 写真が読み込めたら知らせてもらう。戻り値で止める */
export function watchPhotos(tell: () => void): () => void {
  watching.add(tell);
  return () => { watching.delete(tell); };
}
/** PDF・印刷の前に、写真が全部そろうのを待つ */
export const photosReady = (strokes: readonly Stroke[]) => Promise.all(strokes.map((s) => (s.t === 'i' ? load(s.src).done : null)));

export interface Photo { src: string; w: number; h: number }

/** 写真を小さくして（透明な所は白にして）社内サーバーに置く。own は、ノートの本人だけの写真のとき */
export async function sendPhoto(file: Blob, own = false): Promise<Photo> {
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url;
    await image.decode();
  } catch {
    throw new Error('この写真は開けませんでした。JPEGかPNGの画像を選んでください。');
  } finally {
    URL.revokeObjectURL(url);
  }
  const k = Math.min(1, LONG / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas'), w = (canvas.width = Math.max(1, Math.round(image.naturalWidth * k))), h = (canvas.height = Math.max(1, Math.round(image.naturalHeight * k)));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('写真を小さくできませんでした。');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((go) => canvas.toBlob(go, 'image/jpeg', 0.85));
  canvas.width = 0;
  if (!blob) throw new Error('写真を小さくできませんでした。');
  const body = new FormData();
  body.append('file', blob, 'photo.jpg');
  const res = await fetch(own ? '/api/ink/photo?own=1' : '/api/ink/photo', { method: 'POST', body }).catch(() => null);
  const json = (await res?.json().catch(() => null)) as { src?: string; error?: string } | null;
  if (!res?.ok || !json?.src) throw new Error(json?.error ?? '写真を送れませんでした。通信環境を確認してください。');
  return { src: json.src, w, h };
}
