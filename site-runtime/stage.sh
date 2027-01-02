#!/bin/sh
# 组装发布目录：运行时文件 + 全站静态页面
# 用法：sh stage.sh <目标目录>
set -eu
OUT="$1"
WS=/workspace
RT=$WS/site-runtime
MQ=$WS/mark-query

rm -rf "$OUT"
mkdir -p "$OUT/public"
cp "$RT/server.js" "$RT/wx.js" "$RT/chatbot.js" "$RT/ledger.js" "$RT/ledger.bundle.js" "$RT/build.sh" "$RT/run.sh" "$RT/package.json" "$RT/execution-config.json" "$OUT/"
chmod 755 "$OUT/build.sh" "$OUT/run.sh"

cp "$MQ/index.html" "$MQ/app.js" "$MQ/404.html" "$MQ/TronWeb.js" "$MQ/share-links.js" \
   "$MQ/robots.txt" "$MQ/sitemap.xml" "$MQ/used-hashes.json" "$MQ/badge-quequan.svg" "$OUT/public/"
cp -R "$MQ/apply" "$MQ/import" "$MQ/receipt" "$MQ/tax-apply" "$MQ/entry" "$MQ/query" "$MQ/watch" "$MQ/wx" "$MQ/wx-bind" "$MQ/u" "$MQ/chat" "$MQ/reserve" "$MQ/refund" "$OUT/public/"
mkdir -p "$OUT/public/verify" "$OUT/public/transfer" "$OUT/data"
cp "$WS/index.html" "$OUT/public/verify/index.html"
cp "$WS/transfer-apply/index.html" "$WS/transfer-apply/badge-quequan.svg" "$OUT/public/transfer/"
cp "$RT/data/redeem-addresses.json" "$OUT/data/redeem-addresses.json"
cp "$RT/data/paid-registry.json" "$OUT/data/paid-registry.json"
cp "$RT/data/refunds.json" "$OUT/data/refunds.json"
cp "$RT/data/refund-admin.json" "$OUT/data/refund-admin.json"

cd "$OUT"
sh build.sh
echo "staged: $OUT"
