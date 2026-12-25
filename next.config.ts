import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Docker(自社サーバー/VPS)用に最小構成の server.js を出力する。Vercel でもそのまま動く。
  output: 'standalone',
  // next/image は使っていないので、縮小画像の入口（/_next/image）を閉じる。
  // 開けておくと、作り置きの縮小版をログインの確認なしで返してしまう。
  images: { unoptimized: true },
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
    // Next.js 16 はリクエスト本体をメモリにバッファして複数回読めるようにする際、
    // 既定で10MBを超える分を捨てる（超過分は読めず req.formData() が解析失敗する）。
    // 資料(最大30MB)・IFC(最大300MB)のアップロードを通すため上限を引き上げる。
    proxyClientMaxBodySize: '350mb',
  },
  async headers() {
    // iOSのホーム画面追加(standalone PWA)は通常のSafariタブと別のキャッシュを持ち、
    // HTMLドキュメント自体を古いまま保持し続けることがあるため、ページ本体だけは
    // 常に再検証させる（_next/staticのハッシュ付き静的アセットは対象外のまま長期
    // キャッシュを維持し、パフォーマンスへの影響を避ける）。
    return [
      {
        source: '/',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
        ],
      },
      {
        source: '/login',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
        ],
      },
    ];
  },
};

export default nextConfig;
