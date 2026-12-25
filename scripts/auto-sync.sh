#!/usr/bin/env bash
# 自動同期：Googleスプレッドシート → 納入カレンダー(DB)
#
# 常駐PCの cron から定期実行する想定（例: 10分ごと）。
# アプリコンテナの「中」から内部エンドポイント(http://localhost:3000/api/cron/gsheets)を叩くので、
# ホスト側の公開ポート設定(80/1229など)に依存しない。
# 認証トークン(GSHEETS_SYNC_TOKEN)はコンテナの環境変数(.env)から読むため、コンテナの外には出さない。
#
# cron 例（10分ごと）: crontab -e で次の1行を追加
#   */10 * * * * cd /home/user/seisannkannri && /bin/bash scripts/auto-sync.sh >> /home/user/seisannkannri/backups/autosync.log 2>&1
set -uo pipefail

cd "$(dirname "$0")/.."            # リポジトリ直下へ
COMPOSE="docker compose -f docker-compose.lan.yml"
ts() { date '+%Y-%m-%d %H:%M:%S'; }

# コンテナ内の node で POST する（node は必ず入っている。busybox wget のヘッダ対応に依存しない）。
# 単一引用符なので $GSHEETS_SYNC_TOKEN はコンテナ内の process.env から読む（ホスト側では展開しない）。
out=$($COMPOSE exec -T app node -e '
const t = process.env.GSHEETS_SYNC_TOKEN;
if (!t) { console.log("SKIP: GSHEETS_SYNC_TOKEN 未設定"); process.exit(0); }
fetch("http://localhost:3000/api/cron/gsheets", { method: "POST", headers: { Authorization: "Bearer " + t } })
  .then(r => r.text().then(b => console.log(r.status, b)))
  .catch(e => console.log("ERR", String(e)));
' 2>&1) || true

echo "$(ts) $out"
