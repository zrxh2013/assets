#!/bin/bash
# 同步线上退款申请 → 部署包兜底数据（每次有新申请或审核操作后执行一次）
# 保护：线上条数少于包内时不覆盖（防止实例重建丢数据后误清空兜底）
set -e
OUT=/workspace/site-runtime/data/refunds.json
PW=$(python3 -c "import json;print(json.load(open('/workspace/site-runtime/data/refund-admin.json'))['pw'])")
URL="https://37qnc19vk479wcrw9p3.traesite.cn/api/refund/list?pw=$PW"
for i in 1 2 3 4 5; do
  BODY=$(curl -s --max-time 60 "$URL") && [ -n "$BODY" ] && break
  sleep 4
done
[ -n "${BODY:-}" ] || { echo "线上拉取失败"; exit 1; }
echo "$BODY" | python3 -c "
import json, sys, os
d = json.load(sys.stdin)
assert d.get('ok'), '接口异常: ' + str(d)
online = d['records']
local_n = 0
try:
    local_n = len(json.load(open('$OUT', encoding='utf8')))
except Exception:
    pass
if len(online) < local_n:
    print(f'⚠️ 线上 {len(online)} 笔 < 包内 {local_n} 笔：疑似实例重建丢数据，已跳过覆盖。请先在线上重新登记缺失申请。')
    sys.exit(0)
json.dump(online, open('$OUT', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print(f'已同步 {len(online)} 笔（待审核 {d[\"submitted\"]} · 已通过待打款 {d[\"approved\"]} · 已退回 {d[\"paid\"]}）→ $OUT')
"
