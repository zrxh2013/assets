#!/bin/sh
# 一键部署：组装发布目录 → 创建部署 → 等待结果
# 用法：sh deploy.sh
set -eu

WS=${WS:-/workspace}
CLI=${CLI:-/data/user/plugins/trae-remote-official/deployment/0.0.58/skills/deployment/scripts/trae-deploy}
SITE_ID=${SITE_ID:-37qnc19vk479wcrw9p3}
TAGS=${TAGS:-134}

# 源目录必须位于系统临时目录下，且每次使用全新目录
WORK=$(mktemp -d "${TMPDIR:-/tmp}/trae-deploy.XXXXXX")
sh "$WS/site-runtime/stage.sh" "$WORK" >/dev/null

for f in "$WORK/execution-config.json" "$WORK/dist/run.sh" "$WORK/public/index.html"; do
  if [ ! -e "$f" ]; then
    echo "缺少发布文件：$f" >&2
    exit 1
  fi
done
echo "已组装发布目录：$WORK"

CREATE=$(sh "$CLI" deployments create \
  --site-id "$SITE_ID" \
  --type function-web \
  --source-dir "$WORK" \
  --execution-config "$WORK/execution-config.json" \
  --app-tags "$TAGS" 2>&1) || true

DEP_ID=$(printf '%s\n' "$CREATE" | python3 -c '
import sys, json
dep = ""
for line in sys.stdin:
    line = line.strip()
    if not line.startswith("{"):
        continue
    try:
        data = json.loads(line)
    except Exception:
        continue
    if data.get("ok") and data.get("data", {}).get("deployment_id"):
        dep = data["data"]["deployment_id"]
print(dep)
')

if [ -z "$DEP_ID" ]; then
  echo "部署创建失败，原始输出：" >&2
  printf '%s\n' "$CREATE" | tail -5 >&2
  exit 1
fi
echo "deployment_id=$DEP_ID"

WAIT=$(sh "$CLI" deployments wait --deployment-id "$DEP_ID" 2>&1) || true

printf '%s\n' "$WAIT" | python3 -c '
import sys, json
for line in sys.stdin:
    line = line.strip()
    if not line.startswith("{"):
        continue
    try:
        data = json.loads(line)
    except Exception:
        continue
    dep = data.get("data", {}).get("deployment")
    if not dep:
        continue
    print("status =", dep.get("status"), "| progress =", dep.get("progress_percent"))
    domain = (dep.get("resource_data") or {}).get("domain")
    if domain:
        print("url = https://" + domain)
    if dep.get("failure"):
        print("failure =", json.dumps(dep["failure"], ensure_ascii=False))
'
