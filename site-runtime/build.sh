#!/bin/sh
set -eu
mkdir -p dist/data
cp server.js wx.js chatbot.js ledger.js ledger.bundle.js run.sh package.json dist/
cp -R public dist/public
for f in redeem-addresses.json paid-registry.json refunds.json refund-admin.json; do
  [ -f "data/$f" ] && cp "data/$f" "dist/data/$f"
done
rm -rf dist/node_modules/.bin
chmod 755 dist/run.sh
