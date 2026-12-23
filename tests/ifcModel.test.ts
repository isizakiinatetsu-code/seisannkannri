import { test } from 'node:test';
import assert from 'node:assert/strict';
import { glbNameFor, needsConversion, filesOf } from '../lib/ifcModel.ts';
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
