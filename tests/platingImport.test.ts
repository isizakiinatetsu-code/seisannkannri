import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSharedStrings, parseSheetGrid, colToIndex, excelSerialToYmd, readSheetGrid, type Cell } from '../lib/platingXlsx.ts';
import { rowsToPlatings } from '../lib/platingImport.ts';

test('colToIndex：列名を0始まりの番号に', () => {
  assert.equal(colToIndex('A'), 0);
  assert.equal(colToIndex('E'), 4);
  assert.equal(colToIndex('Z'), 25);
  assert.equal(colToIndex('AA'), 26);
  assert.equal(colToIndex('AB'), 27);
});

test('excelSerialToYmd：Excelのシリアル値を日付に（時刻は切り捨て・1904方式対応）', () => {
  assert.equal(excelSerialToYmd(44197), '2021-01-01', '1900方式');
  assert.equal(excelSerialToYmd(44197.9), '2021-01-01', '時刻ぶんは切り捨て');
  assert.equal(excelSerialToYmd(0), null, '0以下は日付なし');
  assert.equal(excelSerialToYmd(42735, true), '2021-01-01', '1904方式（1900方式より1462日ぶん手前）');
});

test('parseSharedStrings：<si> ごとに1文字列、<r> ランは連結、実体参照を戻す', () => {
  const xml = '<sst><si><t>物件名</t></si><si><t xml:space="preserve">A &amp; B</t></si><si><r><t>部</t></r><r><t>材</t></r></si></sst>';
  assert.deepEqual(parseSharedStrings(xml), ['物件名', 'A & B', '部材']);
});

test('parseSheetGrid：共有文字列・数値・インライン文字列を2次元に、抜けた列は null', () => {
  const shared = ['物件名', 'K-1'];
  const xml = '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>44197</v></c></row>'
    + '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2" t="inlineStr"><is><t>柱</t></is></c></row>'
    + '</sheetData></worksheet>';
  const grid = parseSheetGrid(xml, shared);
  assert.equal(grid[0][0], '物件名');
  assert.equal(grid[0][1], 44197);
  assert.equal(grid[1][0], 'K-1');
  assert.equal(grid[1][1], null, 'B2は無いので null');
  assert.equal(grid[1][2], '柱');
});

test('readSheetGrid：workbook/rels をたどってシート名からグリッドを取り出す', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const files: Record<string, Uint8Array> = {
    'xl/workbook.xml': enc('<workbook><sheets><sheet name="予定入力" sheetId="1" r:id="rId1"/><sheet name="他" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': enc('<Relationships><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': enc('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>'),
    'xl/sharedStrings.xml': enc('<sst><si><t>物件名</t></si></sst>'),
  };
  const res = readSheetGrid(files, '予定入力');
  assert.ok(res, 'シートが見つかる');
  assert.equal(res.grid[0][0], '物件名');
  assert.equal(res.date1904, false);
  assert.equal(readSheetGrid(files, '無いシート'), null, '無い名前は null');
});

test('rowsToPlatings：見出し行を見つけ、列を名前で対応づけ、日付を変換し、終端で止める', () => {
  const grid: Cell[][] = [
    [],
    ['めっき予定'],
    [],
    ['No', '物件名', '部材・内容', 'めっき業者', '持込日', '持込確度', '引取日', '引取確度', '引取先', '車両・台数', '備考'],
    [1, 'K-1', '柱', 'A社', 44197, '確定', 44200, '仮', '現場', '2t車1台', '急ぎ'],
    [2, 'K-2', '梁', 'B社', null, '', 44205, '', '倉庫', '', ''],
    [3, 'K-3', 'ブレース', 'A社', null, '', null, '', '', '', ''], // 日付が両方無い→スキップ
    [null, '', '', '', null, '', '', '', '', '', ''],              // 物件名が空→ここで終わり
    [4, 'K-9', '読まれないはず', '', 44300, '', '', '', '', '', ''],
  ];
  const { rows, skipped } = rowsToPlatings(grid);
  assert.equal(rows.length, 2);
  assert.equal(skipped, 1, 'K-3は日付なしでスキップ');
  assert.deepEqual(rows[0], {
    project_name: 'K-1', content: '柱', galvanizer: 'A社',
    dropoff_date: '2021-01-01', dropoff_cert: '確定',
    pickup_date: '2021-01-04', pickup_cert: '仮',
    pickup_to: '現場', vehicle: '2t車1台', note: '急ぎ',
  });
  assert.equal(rows[1].project_name, 'K-2');
  assert.equal(rows[1].dropoff_date, null, '持込日なし');
  assert.equal(rows[1].pickup_date, '2021-01-09');
  assert.ok(!rows.some((r) => r.project_name === 'K-9'), '終端より下は読まない');
});

test('rowsToPlatings：見出しが無ければ空', () => {
  const { rows, skipped } = rowsToPlatings([['あ', 'い'], ['1', '2']]);
  assert.equal(rows.length, 0);
  assert.equal(skipped, 0);
});
