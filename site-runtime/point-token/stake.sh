#!/bin/bash
# 质押 TRX 换能量：freezebalancev2 60 TRX → 确认 → 查询到账能量
# 网络走 curl（重试容错），签名走 tronweb 本地；V2 质押本金 14 天后可解押赎回
set -e
cd "$(dirname "$0")"
ADDR='TQQQcKC7Fq4gCxVGF3RH83o6bWcBmP6R2Z'
API='https://api.trongrid.io'
PY=python3
STAKE_SUN=60000000   # 60 TRX

req() {
  local i out
  for i in 1 2 3 4 5 6 7 8; do
    if [ -n "${3:-}" ]; then
      out=$(curl -s --max-time 45 -X "$1" -H 'Content-Type: application/json' -d @"$3" "$API/$2") || out=''
    else
      out=$(curl -s --max-time 45 -X "$1" "$API/$2") || out=''
    fi
    if [ -n "$out" ]; then printf '%s' "$out"; return 0; fi
    sleep 2
  done
  echo "[net] 连续失败中止" >&2; return 1
}

sign_and_send() { # sign_and_send <unsigned.json>
  $PY -c "
import json
tx = json.load(open('$1'))
tx.pop('visible', None)
json.dump(tx, open('/tmp/pt_tx_clean.json', 'w'))
"
  node sign.js /tmp/pt_tx_clean.json /tmp/pt_tx_signed.json
  $PY -c "
import json
s = json.load(open('/tmp/pt_tx_signed.json'))
s['visible'] = True
json.dump(s, open('/tmp/pt_tx_ready.json', 'w'))
"
  req POST wallet/broadcasttransaction /tmp/pt_tx_ready.json
}

echo "=== 1/4 余额核实"
BAL=$(req GET "v1/accounts/$ADDR" | $PY -c "import json,sys;d=json.load(sys.stdin);a=d.get('data',[]);print(a[0]['balance']/1e6 if a else 0)")
echo "TRX: $BAL"
$PY -c "import sys; sys.exit(0 if float('$BAL') >= 65 else 1)" || { echo '余额不足 65（需质押 60 + 带宽余量），中止'; exit 1; }

echo "=== 2/4 构建质押交易（60 TRX → ENERGY）"
$PY -c "import json;print(json.dumps({'owner_address':'$ADDR','frozen_balance':$STAKE_SUN,'resource':'ENERGY','visible':True}))" > /tmp/pt_stake_req.json
req POST wallet/freezebalancev2 /tmp/pt_stake_req.json > /tmp/pt_stake_tx.json
$PY -c "
import json
r = json.load(open('/tmp/pt_stake_tx.json'))
assert r.get('raw_data'), '构建失败: ' + json.dumps(r)[:200]
tx = r
tx.pop('visible', None)
json.dump(tx, open('/tmp/pt_stake_clean.json', 'w'))
print('质押交易构建 OK，txID:', r['txID'])
"

echo "=== 3/4 签名并广播"
node sign.js /tmp/pt_stake_clean.json /tmp/pt_stake_signed.json
$PY -c "
import json
s = json.load(open('/tmp/pt_stake_signed.json'))
s['visible'] = True
json.dump(s, open('/tmp/pt_stake_ready.json', 'w'))
"
req POST wallet/broadcasttransaction /tmp/pt_stake_ready.json > /tmp/pt_stake_bcast.json
echo "广播: $(cat /tmp/pt_stake_bcast.json)"
$PY -c "
import json
r = json.load(open('/tmp/pt_stake_bcast.json'))
ok = r.get('result') is True or (isinstance(r.get('result'), dict) and r['result'].get('result') is True)
assert ok, '广播失败: ' + json.dumps(r)[:200]
"
TXID=$($PY -c "import json;print(json.load(open('/tmp/pt_stake_clean.json'))['txID'])")
$PY -c "import json;print(json.dumps({'value':'$TXID','visible':False}))" > /tmp/pt_stake_query.json
RES=''
for i in $(seq 1 40); do
  sleep 3
  if req POST wallet/gettransactionbyid /tmp/pt_stake_query.json > /tmp/pt_stake_info.json 2>/dev/null; then
    RES=$($PY -c "
import json
try: tx = json.load(open('/tmp/pt_stake_info.json'))
except Exception: print(''); raise SystemExit
ret = (tx.get('ret') or [{}])[0] if isinstance(tx.get('ret'), list) else {}
print(str(ret.get('contractRet', '') or ''))
" 2>/dev/null || true)
    [ -n "$RES" ] && break
  fi
done
echo "质押回执: ${RES:-未确认} (txid: $TXID)"
[ "$RES" = "SUCCESS" ] || { echo '质押未确认，请人工核查'; exit 1; }

echo "=== 4/4 查询到账能量"
sleep 5
for i in 1 2 3 4 5; do
  OUT=$(req GET "v1/accounts/$ADDR")
  [ -n "$OUT" ] && echo "$OUT" | $PY -c "
import json,sys
d = json.load(sys.stdin)
a = d.get('data', [{}])[0]
ar = a.get('account_resource', {})
print('质押后 TRX 余额:', a.get('balance', 0)/1e6)
print('质押中(frozenV2):', sum(x.get('balance',0) for x in a.get('frozen_v2',[]))/1e6, 'TRX')
print('能量上限(energy_limit):', ar.get('energy_limit', 0))
print('已用(energy_usage):', ar.get('energy_usage', 0))
" && break
  sleep 4
done
echo "=== 完成 ==="
