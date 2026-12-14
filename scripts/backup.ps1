# 納入管理システム バックアップ（DB + 伝票画像）
# 常駐PCで実行。db/app コンテナが起動している状態で動かす。
#
#   powershell -ExecutionPolicy Bypass -File scripts\backup.ps1
#
# 既定で backups\<日時>\ に db.sql と slips.tgz を作る。
# Windows タスクスケジューラで毎日実行すれば自動バックアップになる（手順は docs/DEPLOY-DOCKER.md）。

param(
  [string]$OutDir = (Join-Path $PSScriptRoot "..\backups")
)
$ErrorActionPreference = "Stop"
$compose = Join-Path $PSScriptRoot "..\docker-compose.lan.yml"

$user = if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "nouhin" }
$db   = if ($env:POSTGRES_DB)   { $env:POSTGRES_DB }   else { "nouhin" }

$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$dest  = Join-Path $OutDir $stamp
New-Item -ItemType Directory -Force -Path $dest | Out-Null

Write-Host "== DB をダンプ =="
# コンテナ内でダンプ→docker cp で取り出す（PowerShellがバイト列を壊さないように）
docker compose -f $compose exec -T db sh -c "pg_dump -U $user -d $db -f /tmp/db.sql"
$cid = (docker compose -f $compose ps -q db).Trim()
docker cp "${cid}:/tmp/db.sql" (Join-Path $dest "db.sql")
docker compose -f $compose exec -T db rm -f /tmp/db.sql

Write-Host "== 伝票画像をアーカイブ =="
$vol = (docker volume ls --format "{{.Name}}" | Select-String "slips-data" | Select-Object -First 1)
if (-not $vol) { throw "slips-data ボリュームが見つかりません（コンテナを起動していますか）" }
$volName = $vol.ToString().Trim()
docker run --rm -v "${volName}:/data" -v "${dest}:/backup" alpine tar czf /backup/slips.tgz -C /data .

Write-Host "バックアップ完了: $dest"
