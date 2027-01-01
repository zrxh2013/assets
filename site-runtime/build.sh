#!/bin/sh
set -eu
mkdir -p dist/data
cp server.js wx.js chatbot.js ledger.js run.sh package.json dist/
cp -R public dist/public
cp data/redeem-addresses.json dist/data/redeem-addresses.json
( cd dist && npm install --omit=dev --no-fund --no-audit --loglevel=error >/dev/null 2>&1 ) || true
chmod 755 dist/run.sh
