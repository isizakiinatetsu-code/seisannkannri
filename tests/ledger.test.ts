import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { LedgerError, parseLedger } from '../lib/ledger.ts';

const sheet = (rows: string[]) => `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;
const book = (sheets: string[], shared = '') => zipSync(Object.fromEntries([
  ['xl/sharedStrings.xml', strToU8(`<sst>${shared}</sst>`)], ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8(s)]),
]));
const t = (ref: string, s: string) => `<c r="${ref}" t="inlineStr"><is><t>${s}</t></is></c>`;
const head = `<row r="1">${t('A1', '製作日')}${t('B1', '部門')}${t('C1', '製品符号')}${t('D1', '物件名')}${t('E1', '製作内容')}${t('F1', '部材')}${t('G1', '製作数 ')}</row>`;

test('台帳: 見出しの名前で列を探し、物件ごとに分ける。日付は年月日にする', () => {
  const xlsx = book([sheet([head,
    `<row r="2"><c r="A2" s="1"><v>46379</v></c>${t('B2', '組立')}<c r="C2" t="s"><v>0</v></c>${t('D2', 'A&amp;B')}${t('E2', '小梁')}<c r="F2"/><c r="G2"><f>1+1</f><v>2</v></c></row>`,
    `<row r="3">${t('C3', 'G2')}${t('D3', '別の物件')}${t('E3', '大梁')}</row>`,
    '<row r="4"/>', `<row r="5">${t('D5', '符号なし')}</row>`,
  ])], '<si><r><t>2-7B</t></r><r><t xml:space="preserve">24-12</t></r><rPh sb="0" eb="1"><t>フリガナ</t></rPh></si>');
  assert.deepEqual(parseLedger(xlsx), {
    'A&B': [{ d: '2026-12-23', dept: '組立', work: '小梁', mark: '2-7B24-12', note: '', n: 2 }],
    別の物件: [{ d: '', dept: '', work: '大梁', mark: 'G2', note: '', n: 1 }], // 製作数が空なら1台
  });
});

test('台帳: 見出しのあるシートを探す', () => {
  const xlsx = book([sheet([`<row r="1">${t('A1', '物件名')}</row>`]), sheet([head, `<row r="2">${t('C2', 'G1')}${t('D2', 'X')}</row>`])]);
  assert.deepEqual(Object.keys(parseLedger(xlsx)), ['X']);
});

test('台帳: 読めないファイル・見出しの無いファイルは、理由を伝える', () => {
  assert.throws(() => parseLedger(strToU8('これはExcelではない')), LedgerError);
  assert.throws(() => parseLedger(book([sheet([`<row r="1">${t('A1', '売上')}</row>`])])), /見出し/);
});
