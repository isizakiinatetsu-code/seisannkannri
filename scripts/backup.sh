#!/usr/bin/env bash
# 納入管理システム バックアップ（DB + 伝票画像）— Linux/常駐サーバー用
# （Windows用は scripts/backup.ps1。中身は同じ）
#
# 使い方:
#   bash scripts/backup.sh
#
# 既定で <リポジトリ>/backups/<日時>/ に db.sql と slips.tgz を作る。
# cron で毎日実行すれば自動バックアップになる（下部の例を参照）。
# db/app コンテナが起動している状態で動かすこと。
#
# 環境変数で調整可:
#   BACKUP_DIR        … 保存先（既定: <リポジトリ>/backups）
#   BACKUP_KEEP_DAYS  … 保持日数。これより古い日時フォルダは削除（既定: 14）
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE="$ROOT_DIR/docker-compose.lan.yml"
OUT_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

# POSTGRES_USER / POSTGRES_DB は .env にあれば使う（無ければ既定 nouhin）。
PGUSER="nouhin"
PGDB="nouhin"
if [ -f "$ROOT_DIR/.env" ]; then
  _u="$(grep -E '^POSTGRES_USER=' "$ROOT_DIR/.env" | tail -1 | cut -d= -f2- || true)"
  _d="$(grep -E '^POSTGRES_DB=' "$ROOT_DIR/.env" | tail -1 | cut -d= -f2- || true)"
  [ -n "${_u:-}" ] && PGUSER="$_u"
  [ -n "${_d:-}" ] && PGDB="$_d"
fi

STAMP="$(date +%Y%m%d_%H%M%S)"
DEST="$OUT_DIR/$STAMP"
mkdir -p "$DEST"

echo "== DB をダンプ =="
# コンテナ内の pg_dump 出力を、そのままファイルへ（-T でTTY無効化し中身を壊さない）。
docker compose -f "$COMPOSE" exec -T db pg_dump -U "$PGUSER" -d "$PGDB" > "$DEST/db.sql"

echo "== 伝票画像をアーカイブ =="
VOL="$(docker volume ls --format '{{.Name}}' | grep -m1 'slips-data' || true)"
if [ -z "$VOL" ]; then
  echo "slips-data ボリュームが見つかりません（コンテナを起動していますか）" >&2
  exit 1
fi
docker run --rm -v "$VOL:/data:ro" -v "$DEST:/backup" alpine \
  tar czf /backup/slips.tgz -C /data .

echo "== 古いバックアップを削除（${KEEP_DAYS}日より前） =="
find "$OUT_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAYS" -exec rm -rf {} + 2>/dev/null || true

echo "バックアップ完了: $DEST"
ls -lh "$DEST"

# ---- cron 例（毎日 午前2時）----
#   crontab -e で次の1行を追加:
#   0 2 * * * cd "$HOME/seisannkannri" && /usr/bin/bash scripts/backup.sh >> "$HOME/seisannkannri/backups/backup.log" 2>&1
#
# ---- 復元の概要 ----
#   DB     : cat backups/<日時>/db.sql | docker compose -f docker-compose.lan.yml exec -T db psql -U nouhin -d nouhin
#   画像   : docker run --rm -v seisannkannri_slips-data:/data -v "$PWD/backups/<日時>":/backup alpine \
#              sh -c "rm -rf /data/* && tar xzf /backup/slips.tgz -C /data"
