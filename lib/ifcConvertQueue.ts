// IFC→GLB 変換を「別プロセスで・1件ずつ」実行するキュー。DBの model_status はここだけが更新する。
//
// なぜ別プロセスか: web-ifc の解析は同期的で数十秒〜数分かかり、本体で動かすと全員の画面が固まる。
// なぜ1件ずつか: 変換自体が複数プロセスで並列に動くため、重なるとメモリを食い尽くす。
//
// キューはメモリ上にしか無いので、アプリの再起動（デプロイ等）で消える。DBが 'pending' のまま
// 取り残されないよう、一覧の取得・状態の問い合わせのたびに ensureIfcConversion を呼び、
// 変換が必要なのに積まれていないものを積み直す。
import { spawn } from 'child_process';
import path from 'path';
import { run } from './db';
import { deleteFile, fsPath, publicPath } from './storage';
import { fileNameOf, glbNameFor, needsConversion, type IfcModelRow } from './ifcModel';

type Job = { id: number; ifcName: string; hasOldModel: boolean };
type State = { queue: Job[]; current: Job | null; progress: number; tried: Set<number> };

// APIルートごとにモジュールが別々に読み込まれても、キューは1つにする。
const g = globalThis as unknown as { __ifcConvert?: State };
const state: State = (g.__ifcConvert ??= { queue: [], current: null, progress: 0, tried: new Set() });

function convert(job: Job): Promise<boolean> {
  return new Promise((resolve) => {
    const ifc = fsPath(job.ifcName);
    const glb = fsPath(glbNameFor(job.ifcName));
    if (!ifc || !glb) return resolve(false);
    const script = path.join(process.cwd(), 'scripts', 'ifc-to-glb.cjs');
    const child = spawn(process.execPath, [script, ifc, glb], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (b) => {
      for (const line of String(b).split('\n')) {
        const m = /^@progress (\d+)/.exec(line);
        if (m) state.progress = Number(m[1]);
        else if (line.trim()) console.log('[ifc-convert]', line.trim());
      }
    });
    child.stderr.on('data', (b) => console.error('[ifc-convert]', String(b).trim()));
    child.on('error', (e) => { console.error('[ifc-convert] 起動失敗:', e); resolve(false); });
    // メモリ不足で強制終了された場合も code が 0 以外になるので、必ず「失敗」として扱える。
    child.on('close', (code, signal) => {
      console.log(`[ifc-convert] 終了 doc=${job.id} code=${code} signal=${signal}`);
      resolve(code === 0);
    });
  });
}

async function finish(job: Job, ok: boolean): Promise<void> {
  if (ok) {
    const glbName = glbNameFor(job.ifcName);
    const n = await run(`update documents set model_status = 'ready', model_path = $1 where id = $2`, [publicPath(glbName), job.id]);
    if (n === 0) await deleteFile(glbName); // 変換中に資料が削除された
  } else if (!job.hasOldModel) {
    // 旧版のGLBがあるものは、作り直しに失敗しても今までどおり開けるようそのまま残す。
    await run(`update documents set model_status = 'failed', model_path = null where id = $1`, [job.id]);
  }
}

async function drain(): Promise<void> {
  if (state.current) return;
  for (let job = state.queue.shift(); job; job = state.queue.shift()) {
    state.current = job;
    state.progress = 0;
    try {
      await finish(job, await convert(job));
    } catch (e) {
      console.error('[ifc-convert] 状態の更新に失敗:', e);
    } finally {
      state.current = null;
    }
  }
}

const isQueued = (id: number) => state.current?.id === id || state.queue.some((j) => j.id === id);

/**
 * 変換が必要なら積む。自動での実行はアプリ起動ごとに1件1回まで（失敗を延々と繰り返さない）。
 * retry=true（利用者の「もう一度」）のときは回数に関係なく積む。
 */
export async function ensureIfcConversion(row: IfcModelRow & { id: number | string }, retry = false): Promise<void> {
  const id = Number(row.id); // bigint 列は pg が文字列で返す
  if (!needsConversion(row) || isQueued(id)) return;
  if (state.tried.has(id) && !retry) return;
  state.tried.add(id);
  const hasOldModel = row.model_status === 'ready' && !!row.model_path;
  state.queue.push({ id, ifcName: fileNameOf(row.file_path), hasOldModel });
  if (!hasOldModel && row.model_status !== 'pending') {
    await run(`update documents set model_status = 'pending' where id = $1`, [id]);
    row.model_status = 'pending';
  }
  void drain();
}

/** 変換の進み具合。null = このアプリでは変換していない。 */
export function conversionProgress(docId: number): { progress: number; waiting: number } | null {
  if (state.current?.id === docId) return { progress: state.progress, waiting: 0 };
  const i = state.queue.findIndex((j) => j.id === docId);
  return i < 0 ? null : { progress: 0, waiting: i + (state.current ? 1 : 0) };
}
