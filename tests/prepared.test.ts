import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filesOf, isCurrent, needsPreparing, preparedName, rebuildState } from '../lib/prepared.ts';
import { safeName } from '../lib/storage.ts';

const row = (model_status: string | null, model_path: string | null, kind = 'ifc', ext = kind) =>
  ({ kind, file_path: `/slips/doc_1_ab.${ext}`, model_status, model_path });

test('準備したファイルの名前は配信できる名前で、元のファイルと1対1', () => {
  assert.equal(preparedName('ifc', 'doc_1_ab.ifc'), 'doc_1_ab.v5.glb');
  assert.equal(preparedName('dxf', 'doc_1_ab.dxf'), 'doc_1_ab.d1.cad');
  assert.equal(safeName(preparedName('ifc', 'doc_1_ab.IFC')!), 'doc_1_ab.v5.glb');
  assert.equal(safeName(preparedName('dxf', 'doc_1_ab.DXF')!), 'doc_1_ab.d1.cad');
  assert.equal(preparedName('pdf', 'doc_1_ab.pdf'), null);
});

test('まだ・中断・失敗・旧版は準備が必要、現行版だけ不要', () => {
  assert.equal(needsPreparing(row(null, null)), true);
  assert.equal(needsPreparing(row('pending', null)), true);
  assert.equal(needsPreparing(row('failed', null)), true);
  assert.equal(needsPreparing(row('ready', '/slips/doc_1_ab.v4.glb')), true); // 旧版（階の高さなし）
  assert.equal(needsPreparing(row('ready', '/slips/doc_1_ab.v5.glb')), false);
  assert.equal(needsPreparing(row(null, null, 'dxf')), true);
  assert.equal(needsPreparing(row('ready', '/slips/doc_1_ab.d1.cad', 'dxf')), false);
  assert.equal(needsPreparing(row(null, null, 'pdf')), false);
  assert.equal(needsPreparing(row(null, null, 'toString')), false);
});

test('資料の削除では、準備したファイルの旧版・現行版も対象にする', () => {
  assert.deepEqual(filesOf(row('ready', '/slips/doc_1_ab.glb')), ['doc_1_ab.ifc', 'doc_1_ab.glb', 'doc_1_ab.v5.glb']);
  assert.deepEqual(filesOf(row(null, null, 'dxf')), ['doc_1_ab.dxf', 'doc_1_ab.d1.cad']);
  assert.deepEqual(filesOf({ kind: 'pdf', file_path: '/slips/doc_2.pdf', model_path: null }), ['doc_2.pdf']);
});

test('古いモデルを開いているとき、作り直しが「進行中・できた・止まっている」のどれかを見分ける', () => {
  const v2 = '/slips/doc_1_ab.v2.glb', v5 = '/slips/doc_1_ab.v5.glb';
  const st = (model_path: string | null, extra = {}) => ({ model_status: 'ready', model_path, ...extra });
  // 進行中・順番待ち（古いモデルがある間も status は ready のまま）
  assert.deepEqual(rebuildState(v2, st(v2, { progress: 45, waiting: 0 })), { kind: 'running', progress: 45, waiting: 0 });
  assert.deepEqual(rebuildState(v2, st(v2, { progress: 0, waiting: 2 })), { kind: 'running', progress: 0, waiting: 2 });
  // サーバーに新しいモデルができた
  assert.deepEqual(rebuildState(v2, st(v5)), { kind: 'ready', path: v5 });
  // 新しくもなく動いてもいない＝作り直しに失敗している
  assert.deepEqual(rebuildState(v2, st(v2)), { kind: 'stopped' });
});

test('準備したファイルが現行版かどうか', () => {
  assert.equal(isCurrent('/slips/doc_1_ab.v5.glb'), true);
  assert.equal(isCurrent('/slips/doc_1_ab.v4.glb'), false);
  assert.equal(isCurrent('/slips/doc_1_ab.glb'), false);
  assert.equal(isCurrent('/slips/doc_1_ab.d1.cad'), true);
});
