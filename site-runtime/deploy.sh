#!/bin/sh
# 一键部署：组装发布目录 → 创建部署 → 等待结果
# 用法：sh deploy.sh
set -eu

WS=${WS:-/workspace}
# 插件路径随版本变化，自动取最新一份
DEFAULT_CLI=$(ls -d /data/user/plugins/trae-remote-official/deployment/*/skills/deployment/scripts/trae-deploy 2>/dev/null | sort -V | tail -n 1)
CLI=${CLI:-${DEFAULT_CLI:-/data/user/plugins/trae-remote-official/deployment/0.0.59/skills/deployment/scripts/trae-deploy}}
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

# 注入凭证：wx.env（微信）+ tron.env（TRON 私钥/积分合约），只注入非空项，不打印具体值
ENV_FILE=${ENV_FILE:-$WS/site-runtime/wx.env}
ENV_FILE2=${ENV_FILE2:-$WS/site-runtime/tron.env}
if [ -f "$ENV_FILE" ] || [ -f "$ENV_FILE2" ]; then
  python3 - "$WORK/execution-config.json" "$ENV_FILE" "$ENV_FILE2" <<'PY'
import json, sys
cfg_path, wx_path, tron_path = sys.argv[1], sys.argv[2], sys.argv[3]
values = {}
for p in (wx_path, tron_path):
    try:
        for line in open(p, encoding='utf-8'):
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, val = line.split('=', 1)
            values[key.strip()] = val.strip()
    except FileNotFoundError:
        pass
keys = ['WX_APPID', 'WX_SECRET', 'WX_TOKEN', 'WX_TEMPLATE_ID', 'WX_INTERNAL_KEY', 'WX_DATA_FILE',
        'TRON_KEY', 'POINT_CONTRACT']
cfg = json.load(open(cfg_path, encoding='utf-8'))
runtime_env = cfg.setdefault('runtime', {}).setdefault('environment', {})
filled = []
for key in keys:
    if values.get(key):
        runtime_env[key] = values[key]
        filled.append(key)
json.dump(cfg, open(cfg_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
missing = [k for k in ('WX_APPID', 'WX_SECRET', 'WX_TOKEN', 'WX_TEMPLATE_ID', 'TRON_KEY', 'POINT_CONTRACT') if not values.get(k)]
print('已注入凭证项：' + (', '.join(filled) if filled else '无'))
if missing:
    print('仍缺少（相关功能不可用）：' + ', '.join(missing))
PY
else
  echo "未找到凭证 env 文件，按未配置部署"
fi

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
