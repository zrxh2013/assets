#!/bin/sh
# 启动预览服务（8899），幂等：已在监听则直接退出
if ss -ltn 2>/dev/null | grep -q ':8899 '; then
  echo "8899 already listening"
  exit 0
fi
cd "$(dirname "$0")"
setsid nohup python3 -m http.server 8899 --bind 0.0.0.0 > /tmp/preview-server.log 2>&1 < /dev/null &
sleep 1
ss -ltn | grep ':8899 ' >/dev/null && echo "preview up on 8899" || { echo "start failed"; cat /tmp/preview-server.log; exit 1; }
