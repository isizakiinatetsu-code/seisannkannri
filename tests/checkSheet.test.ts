import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formTypeForItem, CHECK_FORMS, type CheckFormType } from '../lib/checkSheet.ts';

test('品目→様式: 鋼材系は steel', () => {
  for (const item of ['鋼材', 'ロール材', '市中材', '注文材', '二次部材', '一次加工品', '副資材']) {
    assert.equal(formTypeForItem(item), 'steel', item);
  }
});

test('品目→様式: 板もの系は plate', () => {
  for (const item of ['型板', 'スプライス', 'ブレース', 'ハイベース']) {
    assert.equal(formTypeForItem(item), 'plate', item);
  }
});

test('品目→様式: シート不要は null', () => {
  for (const item of ['ボルト', '現場用ボルト', '支給材', '支給品', 'その他', '', '謎品目']) {
    assert.equal(formTypeForItem(item), null, item);
  }
});

test('様式定義: plate / steel の両方があり、タイトルが鋼板/鋼材', () => {
  const types: CheckFormType[] = ['plate', 'steel'];
  for (const t of types) assert.ok(CHECK_FORMS[t], t);
  assert.equal(CHECK_FORMS.plate.title, '鋼板');
  assert.equal(CHECK_FORMS.steel.title, '鋼材');
});

test('様式定義: 鋼板には発注先・孔・開先状況・曲げ精度がある', () => {
  const labels = CHECK_FORMS.plate.rows.map((r) => r.label);
  for (const l of ['発注先', '規格', '材質', '孔', '発注枚数', '開先状況', 'ショット', '曲げ精度', 'その他']) {
    assert.ok(labels.includes(l), l);
  }
});

test('様式定義: 鋼材には本数・荷受状況・変形・傷・寸法・加工前がある', () => {
  const labels = CHECK_FORMS.steel.rows.map((r) => r.label);
  for (const l of ['本数', '荷受状況', '規格', '材質', '変形', '傷', '寸法(抜き取り)', '加工前', 'その他']) {
    assert.ok(labels.includes(l), l);
  }
});

test('様式定義: 材質は両様式で同じ（識別表示・SS400・SN系を含む）', () => {
  for (const t of ['plate', 'steel'] as CheckFormType[]) {
    const mat = CHECK_FORMS[t].rows.find((r) => r.label === '材質');
    assert.ok(mat && mat.sub, `${t} に材質`);
    const subLabels = mat!.sub!.map((s) => s.label);
    assert.ok(subLabels.includes('識別表示'));
    const flat = mat!.sub!.flatMap((s) => s.boxes ?? []);
    assert.ok(flat.includes('SS400'));
    assert.ok(flat.includes('SN490C'));
  }
});

test('様式定義: 加工前の選択肢に開先ガス加工・NCデータが含まれる', () => {
  const kakoumae = CHECK_FORMS.steel.rows.find((r) => r.label === '加工前');
  assert.ok(kakoumae?.boxes?.includes('開先ガス加工'));
  assert.ok(kakoumae?.boxes?.includes('NCデータ'));
});
