/** 日本時間の今日 YYYY-MM-DD（サーバーがUTCでも正しく出す） */
export function jstYmd(d = new Date()): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}
