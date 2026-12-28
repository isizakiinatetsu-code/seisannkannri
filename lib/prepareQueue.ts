// 資料の準備（IFC→GLB、DXF→図面の表）を「別プロセスで・種類ごとに1件ずつ」行う順番待ち。
// DBの model_status はここだけが更新する。
//
// なぜ別プロセスか: 解析は同期的に進み（IFCは数十秒〜数分、DXFは1秒前後）、本体で動かすと全員の画面が固まる。
// なぜ1件ずつか: IFCの変換は、それ自体が複数プロセスで並列に動くため、重なるとメモリを食い尽くす。
// なぜ種類ごとか: すぐ終わるDXFが、何分もかかるIFCの後ろで待たされないようにするため。
//
// 順番待ちはメモリ上にしか無いので、アプリの再起動（デプロイ等）で消える。DBが 'pending' のまま
// 取り残されないよう、一覧の取得・状態の問い合わせのたびに ensurePrepared を呼び、
// 準備が必要なのに積まれていないものを積み直す。
import { spawn } from 'child_process';
import path from 'path';
import { run } from './db';
import { deleteFile, fsPath, publicPath } from './storage';
import { fileNameOf, needsPreparing, preparedName, type PreparedKind, type PreparedRow } from './prepared';

type Job = { id: number; kind: PreparedKind; source: string; target: string; hasOld: boolean };
type Lane = { queue: Job[]; current: Job | null; progress: number };
type State = { lanes: Record<PreparedKind, Lane>; tried: Set<number> };

// APIルートごとにモジュールが別々に読み込まれても、順番待ちは1つにする。
const g = globalThis as unknown as { __prepare?: State };
const lane = (): Lane => ({ queue: [], current: null, progress: 0 });
const state: State = (g.__prepare ??= { lanes: { ifc: lane(), dxf: lane() }, tried: new Set() });

const SCRIPT: Record<PreparedKind, string> = { ifc: 'ifc-to-glb.cjs', dxf: 'prepare-dxf.mjs' };
// DXFの準備は画面と同じ TypeScript の部品を使う。Node 22.18 より前では、そのまま動かすのに指定が要る
const TYPESCRIPT = (process.features as { typescript?: unknown }).typescript ? [] : ['--experimental-strip-types'];
const DXF_LIMIT_MS = 5 * 60 * 1000; // 壊れたDXFで終わらなくなったときの安全弁

function prepare(job: Job, now: Lane): Promise<boolean> {
  return new Promise((resolve) => {
    const source = fsPath(job.source), target = fsPath(job.target);
    if (!source || !target) return resolve(false);
    const script = path.join(process.cwd(), 'scripts', SCRIPT[job.kind]), dxf = job.kind === 'dxf';
    const child = spawn(process.execPath, [...(dxf ? ['--no-warnings', ...TYPESCRIPT] : []), script, source, target], { stdio: ['ignore', 'pipe', 'pipe'], ...(dxf && { timeout: DXF_LIMIT_MS }) });
    child.stdout.on('data', (b) => {
      for (const line of String(b).split('\n')) {
        const m = /^@progress (\d+)/.exec(line);
        if (m) now.progress = Number(m[1]);
        else if (line.trim()) console.log(`[prepare-${job.kind}]`, line.trim());
      }
    });
    child.stderr.on('data', (b) => console.error(`[prepare-${job.kind}]`, String(b).trim()));
    child.on('error', (e) => { console.error(`[prepare-${job.kind}] 起動失敗:`, e); resolve(false); });
    // メモリ不足で強制終了された場合も code が 0 以外になるので、必ず「失敗」として扱える。
    child.on('close', (code, signal) => {
      console.log(`[prepare-${job.kind}] 終了 doc=${job.id} code=${code} signal=${signal}`);
      resolve(code === 0);
    });
  });
}

async function finish(job: Job, ok: boolean): Promise<void> {
  if (ok) {
    const n = await run(`update documents set model_status = 'ready', model_path = $1 where id = $2`, [publicPath(job.target), job.id]);
    if (n === 0) await deleteFile(job.target); // 準備中に資料が削除された
  } else if (!job.hasOld) {
    // 旧版があるものは、作り直しに失敗しても今までどおり開けるようそのまま残す。
    await run(`update documents set model_status = 'failed', model_path = null where id = $1`, [job.id]);
  }
}

async function drain(now: Lane): Promise<void> {
  if (now.current) return;
  for (let job = now.queue.shift(); job; job = now.queue.shift()) {
    now.current = job;
    now.progress = 0;
    try {
      await finish(job, await prepare(job, now));
    } catch (e) {
      console.error('[prepare] 状態の更新に失敗:', e);
    } finally {
      now.current = null;
    }
  }
}

/**
 * 準備が必要なら積む。自動での実行はアプリ起動ごとに1件1回まで（失敗を延々と繰り返さない）。
 * retry=true（利用者の「もう一度」）のときは回数に関係なく積む。
 * first=true（いま開こうとしている）のときは、順番の先頭に回す。
 */
export async function ensurePrepared(row: PreparedRow & { id: number | string }, { retry = false, first = false } = {}): Promise<void> {
  const id = Number(row.id); // bigint 列は pg が文字列で返す
  if (!needsPreparing(row)) return;
  const now = state.lanes[row.kind];
  if (now.current?.id === id) return;
  const at = now.queue.findIndex((j) => j.id === id);
  if (at >= 0) {
    if (first) now.queue.unshift(...now.queue.splice(at, 1));
    return;
  }
  if (state.tried.has(id) && !retry) return;
  state.tried.add(id);
  const hasOld = row.model_status === 'ready' && !!row.model_path;
  const source = fileNameOf(row.file_path);
  now.queue[first ? 'unshift' : 'push']({ id, kind: row.kind, source, target: preparedName(row.kind, source)!, hasOld });
  if (!hasOld && row.model_status !== 'pending') {
    await run(`update documents set model_status = 'pending' where id = $1`, [id]);
    row.model_status = 'pending';
  }
  void drain(now);
}

/** 準備の進み具合。null = このアプリでは準備していない。 */
export function preparingProgress(docId: number): { progress: number; waiting: number } | null {
  for (const { queue, current, progress } of Object.values(state.lanes)) {
    if (current?.id === docId) return { progress, waiting: 0 };
    const i = queue.findIndex((j) => j.id === docId);
    if (i >= 0) return { progress: 0, waiting: i + (current ? 1 : 0) };
  }
  return null;
}
