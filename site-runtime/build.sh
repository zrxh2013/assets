#!/bin/sh
set -eu
mkdir -p dist
cp server.js wx.js chatbot.js run.sh package.json dist/
cp -R public dist/public
chmod 755 dist/run.sh
