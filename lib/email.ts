// 招待メールの送信。既存の Drive 連携と同じ OAuth2（石崎さんアカウント）で Gmail API を使う。
// ベストエフォート：環境変数が無い/失敗しても例外を投げず {ok:false} を返す（QRで回せる）。
import { google } from 'googleapis';

function buildRaw(to: string, subject: string, body: string): string {
  const lines = [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(body, 'utf8').toString('base64'),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

export async function sendInviteEmail(
  to: string,
  link: string,
): Promise<{ ok: boolean; reason?: string }> {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    return { ok: false, reason: 'not-configured' };
  }
  try {
    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
    oauth2Client.setCredentials({ refresh_token: refreshToken });
    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    const subject = '納入管理システム アカウント設定のご案内';
    const body =
      '納入管理システムのアカウントが作成されました。\r\n\r\n' +
      '下のリンクを開いて、ご自身のパスワードを設定してください（期限があります）。\r\n' +
      `${link}\r\n\r\n` +
      '※このメールに心当たりがない場合は破棄してください。';

    await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw: buildRaw(to, subject, body) },
    });
    return { ok: true };
  } catch (e) {
    console.error('invite email failed', e);
    return { ok: false, reason: 'send-failed' };
  }
}
