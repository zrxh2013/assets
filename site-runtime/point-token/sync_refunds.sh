#!/bin/bash
# 同步线上退款申请 → 部署包兜底数据（每次有新申请后执行一次）
# 用法：bash sync_refunds.sh
set -e
OUT=/workspace/site-runtime/data/refunds.json
URL="https://37qnc19vk479wcrw9p3.traesite.cn/api/refund/list"
for i in 1 2 3 4 5; do
  BODY=$(curl -s --max-time 60 "$URL") && [ -n "$BODY" ] && break
  sleep 4
done
[ -n "${BODY:-}" ] || { echo "线上拉取失败"; exit 1; }
echo "$BODY" | python3 -c "
import json, sys
d = json.load(sys.stdin)
assert d.get('ok'), '接口异常'
json.dump(d['records'], open('$OUT', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print('已同步', d['total'], '笔（待退回', d['pending'], '）→', '$OUT')
"
