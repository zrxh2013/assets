#!/bin/sh
set -eu
mkdir -p dist/data
cp server.js wx.js chatbot.js ledger.js ledger.bundle.js run.sh package.json dist/
cp -R public dist/public
cp data/redeem-addresses.json dist/data/redeem-addresses.json
rm -rf dist/node_modules/.bin
chmod 755 dist/run.sh
