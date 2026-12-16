// 招待メールの送信。送信方法は2通り（どちらも未設定ならベストエフォートで {ok:false}）:
//   1) SMTP（SMTP_USER/SMTP_PASS を設定）… Gmailのアプリパスワード等で簡単に使える。優先。
//   2) Gmail API（GOOGLE_OAUTH_* を設定）… 既存のOAuth方式（石崎さんアカウント）。
// 本文は lib/inviteMessage.ts に集約。環境変数が無い/失敗しても例外は投げない（QRで回せる）。
import { google } from 'googleapis';
import nodemailer from 'nodemailer';
import { buildInviteMessage } from './inviteMessage';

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

async function sendViaSmtp(to: string, subject: string, text: string): Promise<{ ok: boolean; reason?: string }> {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return { ok: false, reason: 'not-configured' };
  try {
    const host = process.env.SMTP_HOST || 'smtp.gmail.com';
    const port = Number(process.env.SMTP_PORT || '587');
    const secure = process.env.SMTP_SECURE === 'true' || port === 465; // 465=SSL, 587=STARTTLS
    const from = process.env.SMTP_FROM || user;
    const transporter = nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
    await transporter.sendMail({ from, to, subject, text });
    return { ok: true };
  } catch (e) {
    console.error('invite email (SMTP) failed', e);
    return { ok: false, reason: 'send-failed' };
  }
}

async function sendViaGmailApi(to: string, subject: string, text: string): Promise<{ ok: boolean; reason?: string }> {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) return { ok: false, reason: 'not-configured' };
  try {
    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
    oauth2Client.setCredentials({ refresh_token: refreshToken });
    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
    await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw: buildRaw(to, subject, text) },
    });
    return { ok: true };
  } catch (e) {
    console.error('invite email (Gmail API) failed', e);
    return { ok: false, reason: 'send-failed' };
  }
}

export async function sendInviteEmail(
  to: string,
  link: string,
  loginId?: string | null,
): Promise<{ ok: boolean; reason?: string }> {
  const { subject, text } = buildInviteMessage(link, loginId);

  // 1) SMTP が設定されていれば優先（アプリパスワード方式）
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    return sendViaSmtp(to, subject, text);
  }
  // 2) Gmail API（OAuth）
  return sendViaGmailApi(to, subject, text);
}
