import { timingSafeEqual } from 'crypto';

// 自動同期(cron)用の簡易トークン認証。
// Authorization: Bearer <GSHEETS_SYNC_TOKEN> が一致したときだけ true。
// トークンが未設定(undefined/空)なら常に false ＝ 自動同期は無効（安全側に倒す）。
export function isCronAuthorized(
  authHeader: string | null,
  expectedToken: string | undefined,
): boolean {
  if (!expectedToken) return false;
  if (!authHeader) return false;
  const prefix = 'Bearer ';
  if (!authHeader.startsWith(prefix)) return false;
  const given = authHeader.slice(prefix.length);
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
