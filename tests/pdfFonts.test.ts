import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// 文字の形を埋め込んでいない日本語PDFは、pdf.js に文字表(cmaps)を渡さないと、日本語が全部消えて表示される。
// エラーも出ないので、開く所を1つにまとめ、文字表が置かれることをここで確かめる。

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

test('PDFを開くのは lib/pdf.ts だけ。文字表と標準の書体を必ず渡す', () => {
  const opens = ['app', 'components', 'lib'].flatMap(sources).filter((f) => readFileSync(f, 'utf8').includes('getDocument('));
  assert.deepEqual(opens, [join('lib', 'pdf.ts')]);
  const code = readFileSync(join('lib', 'pdf.ts'), 'utf8');
  for (const [key, dir] of [['cMapUrl', '/pdfjs/cmaps/'], ['standardFontDataUrl', '/pdfjs/standard_fonts/']]) assert.ok(code.includes(`${key}: '${dir}'`), key);
});

test('build と dev の前に、文字表と標準の書体が public/ に置かれる', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
  for (const name of ['prebuild', 'predev']) assert.equal(scripts[name], 'node scripts/copy-pdfjs.mjs');
  execFileSync(process.execPath, ['scripts/copy-pdfjs.mjs']);
  // Shift_JIS・UTF-16 の日本語PDFで使う表と、CID から文字を引く表
  for (const f of ['cmaps/90ms-RKSJ-H.bcmap', 'cmaps/90ms-RKSJ-V.bcmap', 'cmaps/UniJIS-UTF16-H.bcmap', 'cmaps/Adobe-Japan1-UCS2.bcmap', 'standard_fonts/LiberationSans-Regular.ttf']) {
    assert.ok(existsSync(join('public', 'pdfjs', f)), f);
  }
});
