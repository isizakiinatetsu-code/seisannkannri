// 図面のテストで使う道具
import { readFileSync } from 'node:fs';
import type { CadDrawing } from '../lib/cadDrawing.ts';

export function emptyDrawing(): CadDrawing {
  const f = () => new Float64Array(0), u = () => new Uint32Array(0);
  return {
    lines: f(), lineInk: u(), runs: f(), bulges: f(), bulgeInk: u(), arcs: f(), arcInk: u(), curves: f(), curveInk: u(), dots: f(), dotInk: u(),
    soft: f(), softInk: u(), fillPts: f(), fillInk: u(), fillIdx: u(), texts: f(), textInk: u(), textHow: new Uint8Array(0),
    glyphPts: new Float32Array(0), glyphIdx: new Uint16Array(0),
    info: { strings: [], fonts: [], dashes: [], glyphs: {}, sjis: false, drawn: {}, blank: '', check: null },
  };
}

/** 番号と値を交互に並べて、DXFの行にする */
export const rows = (...v: (string | number)[]) => v.join('\r\n') + '\r\n';
/** 図形1つ。例: ent('LINE', 10, 0, 20, 0, 11, 100, 21, 0) */
export const ent = (type: string, ...v: (string | number)[]) => rows(0, type, ...v);

export interface Sheet {
  body?: string[]; // 図形
  blocks?: Record<string, string[]>; // ブロックの名前と中身（基準点は 0,0）
  layers?: (string | number)[][]; // 画層。例: ['壁', 62, 1, 6, 'HIDDEN']
  ltypes?: Record<string, number[]>; // 線種の模様
  styles?: Record<string, string>; // 文字スタイルの名前と書体
  head?: (string | number)[]; // 見出しの値。例: ['$LTSCALE', 40, 2]
  ver?: string; // 形式の版。AC1021（2007年）からは、文字が UTF-8 で書かれる
}
/** ちいさなDXFを作る */
export function dxf({ body = [], blocks = {}, layers = [], ltypes = {}, styles = {}, head = [], ver = 'AC1021' }: Sheet): string {
  const section = (name: string, ...v: string[]) => rows(0, 'SECTION', 2, name) + v.join('') + rows(0, 'ENDSEC');
  const table = (name: string, v: string[]) => rows(0, 'TABLE', 2, name, 70, v.length) + v.join('') + rows(0, 'ENDTAB');
  const vars: string[] = [];
  for (let i = 0; i < head.length; i += 3) vars.push(rows(9, ...head.slice(i, i + 3)));
  return section('HEADER', rows(9, '$ACADVER', 1, ver, 9, '$DWGCODEPAGE', 3, 'ANSI_932'), ...vars)
    + section('TABLES',
      table('LTYPE', Object.entries(ltypes).map(([n, p]) => ent('LTYPE', 2, n, 70, 0, 3, '', 72, 65, 73, p.length, 40, p.reduce((a, v) => a + Math.abs(v), 0), ...p.flatMap((v) => [49, v])))),
      table('LAYER', layers.map(([n, ...v]) => ent('LAYER', 2, n, 70, 0, ...v))),
      table('STYLE', Object.entries(styles).map(([n, f]) => ent('STYLE', 2, n, 70, 0, 40, 0, 41, 1, 3, f, 4, ''))))
    + section('BLOCKS', ...Object.entries(blocks).map(([n, v]) => ent('BLOCK', 8, 0, 2, n, 70, 0, 10, 0, 20, 0, 30, 0) + v.join('') + ent('ENDBLK', 8, 0)))
    + section('ENTITIES', ...body) + rows(0, 'EOF');
}
export const bytesOf = (text: string) => new TextEncoder().encode(text);
export const FONT = () => { const b = readFileSync(new URL('../public/fonts/ipaexg.ttf', import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
