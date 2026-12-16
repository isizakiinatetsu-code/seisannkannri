// 招待メールの件名・本文を組み立てる純粋関数。
// Gmail API 送信・SMTP 送信のどちらからも使う（本文を1か所に集約）。

export function buildInviteMessage(link: string): { subject: string; text: string } {
  const subject = '納入管理システム アカウント設定のご案内';
  const text =
    '納入管理システムのアカウントが作成されました。\r\n\r\n' +
    '下のリンクを開いて、ご自身のパスワードを設定してください（期限があります）。\r\n' +
    `${link}\r\n\r\n` +
    '※このメールに心当たりがない場合は破棄してください。';
  return { subject, text };
}
