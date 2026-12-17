#!/usr/bin/env sh
# 社内LAN用の自己署名TLS証明書を作る（方式A：ローカル認証局＋サーバー証明書）。
#
# 仕組み:
#   1) ローカル認証局（ルート証明書 rootCA.pem）を1枚作る。各端末に入れて「信頼」させるのはこれ。
#   2) そのルートで、常駐PCのローカルIP向けのサーバー証明書を発行する。Caddyがこれを提示する。
#   各端末に rootCA.pem を入れておけば、https://<IP> が「保護された通信」になる（警告が出ない）。
#
# 使い方（常駐PCのリポジトリ内で一度だけ実行。IPが違う場合は第1引数で渡す）:
#   sh scripts/gen-lan-cert.sh                # 既定IP 192.168.1.252
#   sh scripts/gen-lan-cert.sh 192.168.1.50   # 別IPのとき
#
# 作られるもの（すべて certs/ 。Gitには入らない＝鍵は外に出ない）:
#   certs/rootCA.pem     … 各端末に配って入れる「ルート証明書」（公開してよい）
#   certs/rootCA.key     … ルートの秘密鍵（PCの外に出さない）
#   certs/server.crt     … サーバー証明書
#   certs/server.key     … サーバーの秘密鍵（PCの外に出さない）
#   certs/fullchain.pem  … server.crt + rootCA.pem（Caddyに渡す束）
set -eu

IP="${1:-192.168.1.252}"
DIR="$(cd "$(dirname "$0")/.." && pwd)/certs"
mkdir -p "$DIR"
cd "$DIR"

DAYS_CA=3650     # ルート証明書の有効期限（約10年）
DAYS_LEAF=825    # サーバー証明書の有効期限（iOSの上限に合わせて825日）

# 1) ローカル認証局（ルート証明書）。無ければ作る。既にあれば使い回す（端末への再インストール不要）。
if [ ! -f rootCA.key ] || [ ! -f rootCA.pem ]; then
  echo "ルート証明書を作成します..."
  openssl genrsa -out rootCA.key 4096
  openssl req -x509 -new -nodes -key rootCA.key -sha256 -days "$DAYS_CA" \
    -subj "/CN=Nouhin LAN Root CA" -out rootCA.pem
else
  echo "既存のルート証明書を使います（端末への再インストールは不要）。"
fi

# 2) サーバー証明書（このIP向け）。SAN に IP を入れる（ブラウザはSAN必須）。
cat > server.ext <<EOF
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = IP:${IP}
EOF

echo "サーバー証明書を作成します（IP: ${IP}）..."
openssl genrsa -out server.key 2048
openssl req -new -key server.key -subj "/CN=${IP}" -out server.csr
openssl x509 -req -in server.csr -CA rootCA.pem -CAkey rootCA.key -CAcreateserial \
  -out server.crt -days "$DAYS_LEAF" -sha256 -extfile server.ext

# Caddyに渡すのは「サーバー証明書＋ルート」をつないだ束。
cat server.crt rootCA.pem > fullchain.pem

# 後片付け（中間ファイル）
rm -f server.csr server.ext

echo ""
echo "完了しました。"
echo "  各端末に入れる証明書 : ${DIR}/rootCA.pem"
echo "  サーバーのIP         : ${IP}"
echo "  サーバー証明書の期限 : ${DAYS_LEAF}日後（期限が近づいたら再実行してください）"
