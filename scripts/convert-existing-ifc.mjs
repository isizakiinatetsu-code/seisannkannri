// 既存IFCを一括でGLBへ事前変換するバッチ（一度だけ実行）。
//
// 背景: アップロード時のGLB事前変換(enqueueIfcConversion)より前に登録されたIFCは
// model_status が null のままで、開くたびにブラウザで直接解析＝数分かかる。
// このスクリプトは未変換(null/failed)のIFCをサーバー側で1件ずつGLB化し、
// documents.model_status='ready' / model_path を埋める。実行後は新規同様に数秒で開ける。
//
// 実行（常駐PCで。アプリは起動したままでOK）:
//   docker compose -f docker-compose.lan.yml --profile convert-ifc run --rm convert-ifc
//
// 環境変数:
//   DATABASE_URL        … 接続先（composeが設定）
//   IMAGE_DIR           … 画像/モデル保存先（既定 /data/slips、composeが設定）
//   IFC_CONVERT_HEAP_MB … 変換プロセスのヒープ上限MB（既定6144。RAMに合わせ調整）
//   FORCE=1             … ready のものも含め全件を再変換する（GLB作り直し）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const IMAGE_DIR = process.env.IMAGE_DIR || path.join(process.cwd(), 'data', 'slips');
const HEAP_MB = Number(process.env.IFC_CONVERT_HEAP_MB || 6144);
const FORCE = process.env.FORCE === '1';
const SCRIPT = path.join(process.cwd(), 'scripts', 'ifc-to-glb.cjs');

// file_path は "/slips/<filename>" 形式。ファイル名だけ取り出す。
function fileNameFromPath(p) {
  if (typeof p !== 'string') return null;
  const base = p.replace(/^\/+slips\/+/, '').replace(/^.*\//, '');
  return /^doc_[A-Za-z0-9._-]+$/.test(base) ? base : null;
}

function runConvert(docId, ifcPath, glbPath, glbPublic) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [`--max-old-space-size=${HEAP_MB}`, SCRIPT, String(docId), ifcPath, glbPath, glbPublic],
      { stdio: ['ignore', 'inherit', 'inherit'] },
    );
    child.on('error', (e) => { console.error('  起動失敗:', e.message); resolve(1); });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function main() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const where = FORCE
    ? `kind = 'ifc'`
    : `kind = 'ifc' and (model_status is null or model_status = 'failed')`;
  const { rows } = await pool.query(
    `select id, file_name, file_path, model_status from documents where ${where} order by id`,
  );
  console.log(`対象IFC: ${rows.length} 件${FORCE ? '（FORCE: 全件再変換）' : '（未変換のみ）'}`);

  let ok = 0, skipped = 0, failed = 0, already = 0;
  for (let i = 0; i < rows.length; i++) {
    const doc = rows[i];
    const label = `[${i + 1}/${rows.length}] doc=${doc.id} ${doc.file_name ?? ''}`;
    const filename = fileNameFromPath(doc.file_path);
    if (!filename) {
      console.warn(`${label} → スキップ（ファイル名が不正: ${doc.file_path}）`);
      skipped++;
      continue;
    }
    const ifcPath = path.join(IMAGE_DIR, filename);
    const glbName = filename.replace(/\.ifc$/i, '.glb');
    const glbPath = path.join(IMAGE_DIR, glbName);
    const glbPublic = `/slips/${glbName}`;

    if (!fs.existsSync(ifcPath)) {
      console.warn(`${label} → スキップ（IFC本体が見つからない: ${ifcPath}）`);
      skipped++;
      continue;
    }

    // 既にGLBがあるのにDB未更新なら、変換せずDBだけ ready にする（FORCE時は作り直す）
    if (!FORCE && fs.existsSync(glbPath)) {
      await pool.query(
        `update documents set model_status = 'ready', model_path = $1 where id = $2`,
        [glbPublic, doc.id],
      );
      console.log(`${label} → GLB既存のため ready に更新`);
      already++;
      continue;
    }

    console.log(`${label} → 変換開始…`);
    const code = await runConvert(doc.id, ifcPath, glbPath, glbPublic);
    if (code === 0) { console.log(`${label} → 完了`); ok++; }
    else { console.error(`${label} → 失敗 (code=${code})`); failed++; }
  }

  console.log(`\n結果: 変換成功 ${ok} / GLB既存 ${already} / 失敗 ${failed} / スキップ ${skipped}`);
  await pool.end();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
