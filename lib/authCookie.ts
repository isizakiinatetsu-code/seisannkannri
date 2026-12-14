// Cookie名だけの最小モジュール。Edge(proxy) からも Node(API) からも安全に import できる
// （pg などを巻き込まないため、lib/auth とは別ファイルにしている）。
export const AUTH_COOKIE = 'inatetsu_session';
