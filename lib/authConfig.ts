// 認証まわりの設定値（Edge/Node 両方から import できるよう依存を持たない）。
export const SESSION_MAX_AGE_SEC = Number(process.env.SESSION_MAX_AGE_SEC || 60 * 60 * 24 * 90); // 90日
export const INVITE_TTL_SEC = Number(process.env.INVITE_TTL_SEC || 60 * 60 * 24 * 7); // 7日
export const MIN_PASSWORD_LEN = 8;
