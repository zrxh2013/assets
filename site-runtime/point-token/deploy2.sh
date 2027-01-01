#!/bin/bash
# PointToken 部署脚本 v2：网络请求全部走 curl（沙箱代理下稳定），签名走 tronweb 纯本地
# 流程：余额核实 → 构建部署交易 → 本地签名 → 广播 → 确认 → 回读 name/symbol/transferOpen
#      → 预铸 100 亿 → 回读 totalSupply → 写 POINT_CONTRACT 到 site-runtime/tron.env
set -e
cd "$(dirname "$0")"
ADDR='TQQQcKC7Fq4gCxVGF3RH83o6bWcBmP6R2Z'
API='https://api.trongrid.io'
PY=python3

req() { # req METHOD PATH [bodyfile]  → stdout
  local i out
  for i in 1 2 3 4 5 6; do
    if [ -n "${3:-}" ]; then
      out=$(curl -s --max-time 45 -X "$1" -H 'Content-Type: application/json' -d @"$3" "$API/$2") || out=''
    else
      out=$(curl -s --max-time 45 -X "$1" "$API/$2") || out=''
    fi
    if [ -n "$out" ]; then printf '%s' "$out"; return 0; fi
    echo "[net] 请求失败，重试 $i/6 ..." >&2; sleep 3
  done
  echo "[net] 连续 6 次失败，中止" >&2; return 1
}

OWNER_HEX=$(node sign.js --info | sed -n 's/^hex: //p')
[ ${#OWNER_HEX} -eq 42 ] || { echo "owner hex 地址异常: $OWNER_HEX"; exit 1; }

echo "=== 1/8 余额核实"
BAL=$(req GET "v1/accounts/$ADDR" | $PY -c "import json,sys;d=json.load(sys.stdin);a=d.get('data',[]);print(a[0]['balance']/1e6 if a else 0)")
echo "部署方 TRX: $BAL"
$PY -c "import sys; sys.exit(0 if float('$BAL') >= 30 else 1)" || { echo '余额不足 30，拒绝部署'; exit 1; }

echo "=== 2/8 构建部署交易"
$PY -c "
import json
abi = json.load(open('abi.json'))
bc = open('bytecode.hex').read().strip()
assert len(bc) >= 1000, 'bytecode 异常'
print(json.dumps({'owner_address':'$ADDR','abi':abi,'bytecode':bc,'name':'PointToken','fee_limit':500000000,'call_value':0,'consume_user_resource_percent':0,'origin_energy_limit':10000000,'visible':True}))
" > /tmp/pt_deploy_req.json
req POST wallet/deploycontract /tmp/pt_deploy_req.json > /tmp/pt_unsigned.json
$PY -c "
import json
tx = json.load(open('/tmp/pt_unsigned.json'))
assert tx.get('raw_data'), '构建失败: ' + json.dumps(tx)[:300]
print('构建 OK，待签 txid:', tx.get('txID'))
"

echo "=== 3/8 本地签名"
node sign.js /tmp/pt_unsigned.json /tmp/pt_signed.json

echo "=== 4/8 广播部署交易"
req POST wallet/broadcasttransaction /tmp/pt_signed.json > /tmp/pt_bcast.json
echo "广播响应: $(cat /tmp/pt_bcast.json)"
$PY -c "
import json
r = json.load(open('/tmp/pt_bcast.json'))
ok = r.get('result') is True or (isinstance(r.get('result'), dict) and r['result'].get('result') is True)
assert ok, '广播失败: ' + json.dumps(r)[:300]
"
TXID=$($PY -c "import json;print(json.load(open('/tmp/pt_unsigned.json'))['txID'])")
echo "部署 txid: $TXID"

echo "=== 5/8 等待链上确认"
$PY -c "import json;print(json.dumps({'value':'$TXID','visible':False}))" > /tmp/pt_query.json
CONTRACT_HEX=''
for i in $(seq 1 40); do
  sleep 3
  if req POST wallet/gettransactionbyid /tmp/pt_query.json > /tmp/pt_info.json 2>/dev/null; then
    CONTRACT_HEX=$($PY -c "
import json
try:
    tx = json.load(open('/tmp/pt_info.json'))
except Exception:
    print(''); raise SystemExit
ret = (tx.get('ret') or [{}])[0] if isinstance(tx.get('ret'), list) else {}
res = str(ret.get('ret', '') or (tx.get('receipt') or {}).get('result', ''))
ca = str(ret.get('contractAddress', '') or '')
if res and res != 'SUCCESS':
    print('FAIL:' + res); raise SystemExit
if not ca:
    print(''); raise SystemExit
if not ca.startswith('41'): ca = '41' + ca
print(ca)
" 2>/dev/null || true)
    case "$CONTRACT_HEX" in
      FAIL:*) echo "部署失败: ${CONTRACT_HEX#FAIL:}"; exit 1;;
      41*) echo "第 $i 次轮询确认，合约 hex: $CONTRACT_HEX"; break;;
    esac
  fi
done
[ -n "$CONTRACT_HEX" ] || { echo '120 秒未确认，中止'; exit 1; }

CADDR=$(node -e "const _m=require('tronweb');const T=_m.TronWeb||_m.default||_m;console.log(T.address.fromHex('$CONTRACT_HEX'))")
echo "合约地址: $CADDR"

echo "=== 6/8 链上回读校验"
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
echo "链上 name:   $(cval 'name()' string)"
echo "链上 symbol: $(cval 'symbol()' string)"
OPEN=$(cval 'transferOpen()' int)
echo "转账开关 transferOpen: $OPEN ($([ "$OPEN" = "0" ] && echo '关，符合预期' || echo '开，异常！'))"

echo "=== 7/8 预铸 100 亿枚（发行方库存）"
$PY -c "
import json
param = '0'*24 + '$OWNER_HEX'[2:] + format(10000000000000000, '064x')
print(json.dumps({'owner_address':'$ADDR','contract_address':'$CADDR','function_selector':'mint(address,uint256)','parameter':param,'fee_limit':100000000,'call_value':0,'visible':True}))
" > /tmp/pt_mint_req.json
req POST wallet/triggersmartcontract /tmp/pt_mint_req.json > /tmp/pt_mint_tx.json
$PY -c "
import json
r = json.load(open('/tmp/pt_mint_tx.json'))
assert (r.get('result') or {}).get('result') is True and r.get('transaction'), '构建失败: ' + json.dumps(r)[:300]
"
node sign.js /tmp/pt_mint_tx.json /tmp/pt_mint_signed.json
req POST wallet/broadcasttransaction /tmp/pt_mint_signed.json > /tmp/pt_mint_bcast.json
echo "预铸广播: $(cat /tmp/pt_mint_bcast.json)"
MTXID=$($PY -c "import json;print(json.load(open('/tmp/pt_mint_tx.json'))['txid']['txID'])")
$PY -c "import json;print(json.dumps({'value':'$MTXID','visible':False}))" > /tmp/pt_mint_query.json
MOK=''
for i in $(seq 1 40); do
  sleep 3
  if req POST wallet/gettransactionbyid /tmp/pt_mint_query.json > /tmp/pt_mint_info.json 2>/dev/null; then
    MOK=$($PY -c "
import json
try: tx = json.load(open('/tmp/pt_mint_info.json'))
except Exception: print(''); raise SystemExit
ret = (tx.get('ret') or [{}])[0] if isinstance(tx.get('ret'), list) else {}
print(str(ret.get('ret', '') or ''))
" 2>/dev/null || true)
    [ -n "$MOK" ] && break
  fi
done
echo "预铸交易回执: ${MOK:-未确认} (txid: $MTXID)"
[ "$MOK" = "SUCCESS" ] || { echo '预铸未确认成功，请人工核查后再继续'; exit 1; }

SUPPLY_HEX=$(cval 'totalSupply()' int)
echo "totalSupply: $SUPPLY_HEX ($($PY -c "print(int('$SUPPLY_HEX')/1e6)") 枚)"

echo "=== 8/8 写入站点配置"
ENVFILE=/workspace/site-runtime/tron.env
touch "$ENVFILE"; chmod 600 "$ENVFILE"
grep -v '^POINT_CONTRACT=' "$ENVFILE" > "$ENVFILE.tmp" || true
echo "POINT_CONTRACT=$CADDR" >> "$ENVFILE.tmp"
mv "$ENVFILE.tmp" "$ENVFILE"; chmod 600 "$ENVFILE"
echo "已写入 $ENVFILE: POINT_CONTRACT=$CADDR"
echo "=== 部署完成 ==="
