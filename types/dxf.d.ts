// dxf ライブラリ（型定義なし）の最小宣言。DXF→SVG変換に必要な部分だけ。
declare module 'dxf' {
  export class Helper {
    constructor(dxfText: string);
    toSVG(): string;
    parsed: unknown;
    denormalised: unknown;
    groups: unknown;
  }
  export function toSVG(parsed: unknown): string;
  export function parseString(text: string): unknown;
}
