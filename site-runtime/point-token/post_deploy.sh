#!/bin/bash
# PointToken 部署后收尾：回读校验 → 预铸 100 亿 → totalSupply → 写配置
# 用法：bash post_deploy.sh <合约地址>   （仅对已部署合约操作，不重复部署）
set -e
cd "$(dirname "$0")"
ADDR='TQQQcKC7Fq4gCxVGF3RH83o6bWcBmP6R2Z'
CADDR="${1:?用法: post_deploy.sh <合约地址>}"
API='https://api.trongrid.io'
PY=python3

req() { # req METHOD PATH [bodyfile]  → stdout（最多 10 次重试）
  local i out
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if [ -n "${3:-}" ]; then
      out=$(curl -s --max-time 45 -X "$1" -H 'Content-Type: application/json' -d @"$3" "$API/$2") || out=''
    else
      out=$(curl -s --max-time 45 -X "$1" "$API/$2") || out=''
    fi
    if [ -n "$out" ]; then printf '%s' "$out"; return 0; fi
    sleep 2
  done
  echo "[net] 连续 10 次失败，中止" >&2; return 1
}

OWNER_HEX=$(node sign.js --info | sed -n 's/^hex: //p')
[ ${#OWNER_HEX} -eq 42 ] || { echo "owner hex 异常: $OWNER_HEX"; exit 1; }

echo "=== 1/4 链上回读校验（$CADDR）"
cval() {
  $PY -c "import json;print(json.dumps({'owner_address':'$ADDR','contract_address':'$CADDR','function_selector':'$1','parameter':'','visible':True}))" > /tmp/pt_creq.json
  req POST wallet/triggerconstantcontract /tmp/pt_creq.json > /tmp/pt_cresp.json
  $PY -c "
import json
r = json.load(open('/tmp/pt_cresp.json'))
cr = (r.get('constant_result') or [''])[0]
assert cr, 'constant 调用失败: ' + json.dumps(r)[:300]
kind = '$2'
if kind == 'string':
    ln = int(cr[64:128], 16)
    print(bytes.fromhex(cr[128:128+ln*2]).decode('utf8', 'replace'))
else:
    print(int(cr, 16))
"
}
NAME=$(cval 'name()' string)
SYMBOL=$(cval 'symbol()' string)
OPEN=$(cval 'transferOpen()' int)
echo "链上 name:   $NAME"
echo "链上 symbol: $SYMBOL"
echo "转账开关 transferOpen: $OPEN ($([ "$OPEN" = "0" ] && echo '关，符合预期：全关，授权后方可转' || echo '开，异常！'))"

echo "=== 2/4 预铸 100 亿枚"
$PY -c "
import json
param = '0'*24 + '$OWNER_HEX'[2:] + format(10000000000000000, '064x')
print(json.dumps({'owner_address':'$ADDR','contract_address':'$CADDR','function_selector':'mint(address,uint256)','parameter':param,'fee_limit':100000000,'call_value':0,'visible':True}))
" > /tmp/pt_mint_req.json
req POST wallet/triggersmartcontract /tmp/pt_mint_req.json > /tmp/pt_mint_tx.json
$PY -c "
import json
r = json.load(open('/tmp/pt_mint_tx.json'))
assert (r.get('result') or {}).get('result') is True and r.get('transaction'), 'mint 构建失败: ' + json.dumps(r)[:300]
tx = r['transaction']
tx.pop('visible', None)          # visible 干扰 tronweb 离线签名，移除后重签
json.dump(tx, open('/tmp/pt_mint_tx_clean.json', 'w'))
print('mint 构建 OK，txID:', tx['txID'])
"
node sign.js /tmp/pt_mint_tx_clean.json /tmp/pt_mint_signed.json
$PY -c "
import json
s = json.load(open('/tmp/pt_mint_signed.json'))
s['visible'] = True          # 广播必须带 visible:true，否则节点按 hex 解析 base58 地址报 No contract
json.dump(s, open('/tmp/pt_mint_bcast_ready.json', 'w'))
"
req POST wallet/broadcasttransaction /tmp/pt_mint_bcast_ready.json > /tmp/pt_mint_bcast.json
echo "预铸广播: $(cat /tmp/pt_mint_bcast.json)"
MTXID=$($PY -c "import json;print(json.load(open('/tmp/pt_mint_tx_clean.json'))['txID'])")
$PY -c "import json;print(json.dumps({'value':'$MTXID','visible':False}))" > /tmp/pt_mint_query.json
MOK=''
for i in $(seq 1 60); do
  sleep 3
  if req POST wallet/gettransactionbyid /tmp/pt_mint_query.json > /tmp/pt_mint_info.json 2>/dev/null; then
    MOK=$($PY -c "
import json
try: tx = json.load(open('/tmp/pt_mint_info.json'))
except Exception: print(''); raise SystemExit
ret = (tx.get('ret') or [{}])[0] if isinstance(tx.get('ret'), list) else {}
print(str(ret.get('contractRet', '') or ''))
" 2>/dev/null || true)
    [ -n "$MOK" ] && break
  fi
done
echo "预铸回执: ${MOK:-未确认} (txid: $MTXID)"
[ "$MOK" = "SUCCESS" ] || { echo '预铸未确认，请人工核查（勿重复预铸）'; exit 1; }

echo "=== 3/4 回读 totalSupply"
SUP=$(cval 'totalSupply()' int)
echo "totalSupply: $SUP ($($PY -c "print(f'{int('$SUP')/1e6:,.0f}')") 枚)"

echo "=== 4/4 写入站点配置"
ENVFILE=/workspace/site-runtime/tron.env
touch "$ENVFILE"; chmod 600 "$ENVFILE"
grep -v '^POINT_CONTRACT=' "$ENVFILE" > "$ENVFILE.tmp" || true
echo "POINT_CONTRACT=$CADDR" >> "$ENVFILE.tmp"
mv "$ENVFILE.tmp" "$ENVFILE"; chmod 600 "$ENVFILE"
echo "已写入 $ENVFILE: POINT_CONTRACT=$CADDR"
echo "=== 收尾完成 ==="
