// 招待リンクとQRコードの生成。
import QRCode from 'qrcode';

// 招待リンクの基点URLを決める。
// コンテナ/リバースプロキシ配下では `new URL(req.url).origin` が内部の
// `http://0.0.0.0:3000` になり、そのままだと社員が開けないリンクになる。
// 実際にブラウザがアクセスしたアドレス（Host ヘッダ）から組み立てる。
// APP_BASE_URL が設定されていればそれを最優先（例: http://192.168.1.252:1229）。
export function resolveOrigin(req: {
  headers: { get(name: string): string | null };
  url: string;
}): string {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  const host = req.headers.get('host');
  if (host) {
    const proto = (req.headers.get('x-forwarded-proto')?.split(',')[0] || 'http').trim();
    return `${proto}://${host}`;
  }
  return new URL(req.url).origin;
}

export function inviteLink(origin: string, token: string): string {
  return `${origin.replace(/\/$/, '')}/setup?token=${encodeURIComponent(token)}`;
}

export async function inviteQrDataUrl(link: string): Promise<string> {
  return QRCode.toDataURL(link, { width: 240, margin: 1 });
}
