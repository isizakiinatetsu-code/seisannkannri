import { NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';

// 社内ルート証明書(rootCA.pem)を配布するエンドポイント。
// 各端末はブラウザでこのURL（例: http://192.168.1.252:1229/api/cert）を開くだけで証明書を入れられる。
// - 認証なし（proxy.ts で /api/cert を素通し）。ログイン前の端末でも取得できる必要があるため。
// - 返すのは「公開鍵証明書(rootCA.pem)」だけ。秘密鍵(*.key)は絶対に返さない。
// - 証明書が無い環境（HTTPS未設定）では 404 を返す。
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CERT_FILE = process.env.CERT_FILE || '/certs/rootCA.pem';

export async function GET() {
  try {
    const pem = await readFile(CERT_FILE);
    return new NextResponse(new Uint8Array(pem), {
      status: 200,
      headers: {
        // iOS/Android/Windows のブラウザが「証明書のインストール」として扱えるMIMEタイプ。
        'Content-Type': 'application/x-x509-ca-cert',
        'Content-Disposition': 'attachment; filename="rootCA.crt"',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json(
      {
        error:
          '証明書が見つかりません。常駐PCで scripts/gen-lan-cert.sh を実行し、HTTPS構成(docker-compose.https-add.yml)で起動してください。',
      },
      { status: 404 },
    );
  }
}
