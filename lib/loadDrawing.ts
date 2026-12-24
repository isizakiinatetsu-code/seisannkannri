// 図面(DXF)を開く。サーバーで準備したもの(.cad)があればそれを読むだけなので、重い図面でもすぐ開く。
// 準備中なら終わるのを待ち、サーバーで準備できなかったときは、同じ部品を使ってこの端末で原本を読み取る。
import { unpackDrawing, type CadDrawing } from './cadDrawing.ts';
import { isCurrent, type PreparedStatus } from './prepared.ts';

export type Step = { kind: 'load' } | { kind: 'wait'; waiting: number } | { kind: 'here' };
interface Options {
  signal: AbortSignal;
  /** サーバーにも準備のやり直しを頼むか（「もう一度」） */
  retry: boolean;
  /** 途中の様子を知らせる */
  say: (s: Step) => void;
  /** 準備中に、次に問い合わせるまでの時間(ミリ秒) */
  pause?: number;
}

const PATIENCE = 3; // 「準備中」なのに動いていないとき、あきらめるまでに問い合わせる回数

async function prepared(docId: number, { signal, retry, say, pause = 700 }: Options): Promise<CadDrawing | null> {
  for (let idle = 0, method = retry ? 'POST' : 'GET'; ; method = 'GET') {
    const res = await fetch(`/api/documents/${docId}/status`, { method, cache: 'no-store', signal });
    if (!res.ok) throw new Error('図面の準備の様子を確認できませんでした');
    const s = await res.json() as PreparedStatus;
    if (s.model_status === 'ready' && s.model_path && isCurrent(s.model_path)) {
      const file = await fetch(s.model_path, { signal });
      try { return file.ok ? unpackDrawing(await file.arrayBuffer()) : null; } catch (e) { if (signal.aborted) throw e; return null; }
    }
    if (s.progress === undefined) { if (s.model_status === 'failed' || ++idle > PATIENCE) return null; } else say({ kind: 'wait', waiting: s.waiting ?? 0 });
    await new Promise((r) => setTimeout(r, pause));
    signal.throwIfAborted();
  }
}

export async function loadDrawing(docId: number, url: string, options: Options): Promise<CadDrawing> {
  const ready = await prepared(docId, options);
  if (ready) return ready;
  options.say({ kind: 'here' });
  const get = async (path: string, what: string) => {
    const res = await fetch(path, { signal: options.signal });
    if (!res.ok) throw new Error(`${what}を読み込めませんでした`);
    return res.arrayBuffer();
  };
  const [{ buildDrawing }, bytes, font] = await Promise.all([import('./dxfBuild.ts'), get(url, '図面のファイル'), get('/fonts/ipaexg.ttf', '文字の形')]);
  return buildDrawing(new Uint8Array(bytes), () => font);
}
