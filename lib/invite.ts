// 招待リンクとQRコードの生成。
import QRCode from 'qrcode';

export function inviteLink(origin: string, token: string): string {
  return `${origin.replace(/\/$/, '')}/setup?token=${encodeURIComponent(token)}`;
}

export async function inviteQrDataUrl(link: string): Promise<string> {
  return QRCode.toDataURL(link, { width: 240, margin: 1 });
}
