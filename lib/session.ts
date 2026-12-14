// 認証Cookieの署名・検証。
// Cookie には「セッションID」を署名付きで入れる（平文のロールは入れない）。
// サーバーの秘密鍵(SESSION_SECRET)で HMAC 署名し、偽造を防ぐ。
// 実際の権限や失効は Node 側で session を DB 参照して判定する（lib/users）。
// Web Crypto (crypto.subtle) を使うため、edge(proxy) と node(API) の両方で動く。

const encoder = new TextEncoder();

function getSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) {
    throw new Error(
      'SESSION_SECRET が設定されていません（.env に十分に長いランダム文字列を設定してください）',
    );
  }
  return s;
}

function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(msg: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(getSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(msg));
  return base64url(new Uint8Array(sig));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 汎用の署名付きトークン。payload は任意文字列（セッションID・招待トークン等。ドットを含めない）。
// 形式: "payload.exp.signature"。改ざん・期限切れは null。
export async function signToken(payload: string, maxAgeSec: number): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + maxAgeSec;
  const body = `${payload}.${exp}`;
  const sig = await hmac(body);
  return `${body}.${sig}`;
}

export async function verifyToken(token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [payload, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return null;
  const expected = await hmac(`${payload}.${expStr}`);
  if (!timingSafeEqual(sig, expected)) return null;
  return payload;
}
