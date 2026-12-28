#!/usr/bin/env node
/*
 * DXF → すぐ開ける図面(.cad)（サーバー側・別プロセスで実行）。
 *
 * 原本に書かれた数字を丸めずに並べ、別の読み方で原本と照合した結果を付けて、gzip で縮めて置く。
 * 中身の作り方は lib/dxfBuild.ts、照合は lib/dxfCheck.ts、ファイルの形は lib/cadDrawing.ts。
 * DBは触らない。成否は終了コードで返し、状態の更新は lib/prepareQueue.ts が行う。
 *
 * CLI: node scripts/prepare-dxf.mjs <dxfPath> <cadPath>
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('使い方: node scripts/prepare-dxf.mjs <dxfPath> <cadPath>');
  process.exit(2);
}
const say = console.log;
console.log = console.info = console.debug = console.warn = () => {}; // 図面を読む部品の細かい知らせは出さない
const { buildDrawing } = await import('../lib/dxfBuild.ts');
const { packDrawing } = await import('../lib/cadDrawing.ts');

const font = () => { const b = readFileSync(new URL('../public/fonts/ipaexg.ttf', import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const drawing = buildDrawing(readFileSync(input), font);
const { figures, wrong, off, missing } = drawing.info.check;
say(`図形 ${figures}個 / 違い ${wrong}個（最大 ${off}） / 出せない ${JSON.stringify(missing)}`);

// 書いている途中のファイルを開かれないよう、別の名前で書いてから入れ替える
const temp = `${output}.${process.pid}.tmp`;
try {
  writeFileSync(temp, gzipSync(packDrawing(drawing)));
  renameSync(temp, output);
} catch (e) {
  rmSync(temp, { force: true });
  throw e;
}
