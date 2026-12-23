import { test } from 'node:test';
import assert from 'node:assert/strict';
import { glbNameFor, needsConversion, filesOf, rebuildState } from '../lib/ifcModel.ts';
import { safeName } from '../lib/storage.ts';

const row = (model_status: string | null, model_path: string | null, kind = 'ifc') =>
  ({ kind, file_path: '/slips/doc_1_ab.ifc', model_status, model_path });

test('GLB名は配信できる名前で、IFCと1対1', () => {
  assert.equal(glbNameFor('doc_1_ab.ifc'), 'doc_1_ab.v3.glb');
  assert.equal(safeName(glbNameFor('doc_1_ab.IFC')), 'doc_1_ab.v3.glb');
});

test('未変換・中断・失敗・旧版は変換が必要、現行版だけ不要', () => {
  assert.equal(needsConversion(row(null, null)), true);
  assert.equal(needsConversion(row('pending', null)), true);
  assert.equal(needsConversion(row('failed', null)), true);
  assert.equal(needsConversion(row('ready', '/slips/doc_1_ab.v2.glb')), true); // 旧版（部材情報なし）
  assert.equal(needsConversion(row('ready', '/slips/doc_1_ab.v3.glb')), false);
  assert.equal(needsConversion(row(null, null, 'pdf')), false);
});

test('資料の削除では、旧版・現行版のGLBも対象にする', () => {
  assert.deepEqual(filesOf(row('ready', '/slips/doc_1_ab.glb')), ['doc_1_ab.ifc', 'doc_1_ab.glb', 'doc_1_ab.v3.glb']);
  assert.deepEqual(filesOf({ kind: 'pdf', file_path: '/slips/doc_2.pdf', model_path: null }), ['doc_2.pdf']);
});

test('古いモデルを開いているとき、作り直しが「進行中・できた・止まっている」のどれかを見分ける', () => {
  const v2 = '/slips/doc_1_ab.v2.glb', v3 = '/slips/doc_1_ab.v3.glb';
  const st = (model_path: string | null, extra = {}) => ({ model_status: 'ready', model_path, ...extra });
  // 進行中・順番待ち（古いモデルがある間も status は ready のまま）
  assert.deepEqual(rebuildState(v2, st(v2, { progress: 45, waiting: 0 })), { kind: 'running', progress: 45, waiting: 0 });
  assert.deepEqual(rebuildState(v2, st(v2, { progress: 0, waiting: 2 })), { kind: 'running', progress: 0, waiting: 2 });
  // サーバーに新しいモデルができた
  assert.deepEqual(rebuildState(v2, st(v3)), { kind: 'ready', path: v3 });
  // 新しくもなく動いてもいない＝作り直しに失敗している
  assert.deepEqual(rebuildState(v2, st(v2)), { kind: 'stopped' });
});
