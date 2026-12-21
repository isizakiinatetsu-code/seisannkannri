// IFC→GLB 変換を「別プロセスで・1件ずつ直列」に実行するキュー。
//
// なぜ別プロセスか: web-ifc の解析は同期的で数十秒〜数分・大量メモリ(数GB)を使う。
// 本体サーバー内で動かすと全ユーザーが固まるため、子プロセス(scripts/ifc-to-glb.cjs)に逃がす。
// なぜ直列か: 大きな変換が同時に走るとメモリを食い尽くす(OOM)。アップロードが重なっても1件ずつ処理する。
import { spawn } from 'child_process';
import path from 'path';
import { fsPath, publicPath } from './storage';

// 変換プロセスのヒープ上限(MB)。実機104MBのIFCで約6GB必要。常駐PCのRAMに合わせて .env で調整可。
const HEAP_MB = Number(process.env.IFC_CONVERT_HEAP_MB || 6144);
const SCRIPT = path.join(process.cwd(), 'scripts', 'ifc-to-glb.cjs');

// 直列実行のための Promise チェーン。
let chain: Promise<void> = Promise.resolve();

function runOne(docId: number, ifcName: string, glbName: string): Promise<void> {
  return new Promise<void>((resolve) => {
    const ifcPath = fsPath(ifcName);
    const glbPath = fsPath(glbName);
    if (!ifcPath || !glbPath) {
      console.error('[ifc-convert] 不正なファイル名のため変換を中止:', ifcName, glbName);
      resolve();
      return;
    }
    const glbPublic = publicPath(glbName);
    const child = spawn(
      process.execPath, // いま動いている node
      [`--max-old-space-size=${HEAP_MB}`, SCRIPT, String(docId), ifcPath, glbPath, glbPublic],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    child.stdout?.on('data', (b) => console.log('[ifc-convert]', String(b).trim()));
    child.stderr?.on('data', (b) => console.error('[ifc-convert]', String(b).trim()));
    child.on('error', (e) => { console.error('[ifc-convert] 起動失敗:', e); resolve(); });
    child.on('close', (code) => {
      console.log(`[ifc-convert] 完了 doc=${docId} code=${code}`);
      resolve(); // 失敗してもキューは止めない（子プロセス側でDBを 'failed' に更新する）
    });
  });
}

/** 変換をキューに積む（即時return・直列実行）。DBの model_status は呼び出し側で 'pending' にしておく。 */
export function enqueueIfcConversion(docId: number, ifcName: string, glbName: string): void {
  chain = chain.then(() => runOne(docId, ifcName, glbName));
}
