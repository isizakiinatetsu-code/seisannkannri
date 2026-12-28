// 強力なパスワードを「安全な乱数」で生成する。
// ブラウザ・Node 双方で使える Web Crypto(globalThis.crypto) を利用する。
// 読み間違えやすい文字 (l, I, 1, 0, O, o) を避け、
// 英大文字・小文字・数字・記号を最低1つずつ含める。

const LOWER = 'abcdefghijkmnpqrstuvwxyz'; // l, o を除外
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // I, O を除外
const DIGITS = '23456789'; // 0, 1 を除外
const SYMBOLS = '!@#$%&*?+-=';

/** 生成に使う文字の全集合（テスト・検証用に公開）。 */
export const PASSWORD_GEN_CHARS = LOWER + UPPER + DIGITS + SYMBOLS;

/** 0..max-1 の一様乱数。剰余バイアスを避けるため範囲外は引き直す。 */
function randIndex(max: number): number {
  const limit = Math.floor(0xffffffff / max) * max;
  const buf = new Uint32Array(1);
  let x: number;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % max;
}

function pick(chars: string): string {
  return chars[randIndex(chars.length)];
}

/**
 * 強力なパスワードを生成して返す。
 * @param length 文字数（既定16、8未満は8に切り上げ）
 */
export function generatePassword(length = 16): string {
  const len = Math.max(8, Math.floor(length));

  // 各カテゴリを最低1文字ずつ確保する。
  const chars: string[] = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < len) {
    chars.push(pick(PASSWORD_GEN_CHARS));
  }

  // Fisher–Yates シャッフルで必須文字の位置を散らす。
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}
