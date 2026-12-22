# 納入管理システム 本番用イメージ（Next.js standalone）
# ビルド: docker compose build   起動: docker compose up -d

# ---- 1. 依存パッケージ ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# dxf-viewer への線種(破線)対応パッチ。postinstall(patch-package)が npm ci 時に適用するため、
# patches/ を npm ci より前に用意しておく必要がある。
COPY patches ./patches
RUN npm ci

# ---- 2. ビルド ----
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ---- 3. 実行（最小構成） ----
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    TZ=Asia/Tokyo
# 日本時間は Node 同梱の ICU で TZ を解釈するため tzdata パッケージは不要
RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001 -G nodejs

# 伝票画像の保存先。名前付きボリュームを初回マウントすると、このディレクトリの
# 所有者(nextjs)が引き継がれるため、アプリ(非root)が書き込める。
RUN mkdir -p /data/slips && chown -R nextjs:nodejs /data

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# IFC→GLB 変換は別プロセス(scripts/ifc-to-glb.cjs)で実行する。standalone には
# このスクリプトと依存(web-ifc node版 / gltf-transform / meshoptimizer)が含まれないため、
# スクリプト本体と完全な node_modules を同梱する（trimmed版の上に上書き）。
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
COPY --from=deps --chown=nextjs:nodejs /app/node_modules ./node_modules

USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/login || exit 1
CMD ["node", "server.js"]
