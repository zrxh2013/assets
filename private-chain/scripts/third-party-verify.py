#!/usr/bin/env python3
"""
第三方独立验证脚本（零信任）。
不依赖项目方的 records.json / merkle-tree.json，只用：
  1. 会员资产 CSV 原文（公开获取）
  2. TRON 主网公开 API
第三方自己重新建树、自己算根、自己验证任意会员。

用法:
  python3 scripts/third-party-verify.py <csv文件> <会员序号>
示例:
  python3 scripts/third-party-verify.py members.csv 5
"""
import csv, json, hashlib, sys, urllib.request

# 链上公开信息（任何人可 independently 查到）
CONTRACT = 'TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy'
MERKLE_TXID = '5ebbcce2f6e2cd94314a8f2eaa16e694d25a520de39ed1dda2498128a91b3acd'
API = 'https://api.trongrid.io'


def sha256(b): return hashlib.sha256(b).hexdigest()

def leaf_of(rec):
    c = f"{rec['index']}|{rec['name']}|{rec['phone']}|{rec['amount']}|{rec['addr']}"
    return sha256(c.encode('utf-8'))

def build_root(leaves):
    cur = leaves[:]
    while len(cur) > 1:
        nxt = []
        for i in range(0, len(cur), 2):
            l = cur[i]; r = cur[i+1] if i+1 < len(cur) else cur[i]
            nxt.append(sha256(bytes.fromhex(l)+bytes.fromhex(r)))
        cur = nxt
    return cur[0]

def proof(leaves, idx):
    p = []; cur = leaves[:]; pos = idx
    while len(cur) > 1:
        if pos % 2 == 0:
            sp = pos+1 if pos+1 < len(cur) else pos
            p.append((cur[sp], False))
        else:
            p.append((cur[pos-1], True))
        nxt = []
        for i in range(0, len(cur), 2):
            l = cur[i]; r = cur[i+1] if i+1 < len(cur) else cur[i]
            nxt.append(sha256(bytes.fromhex(l)+bytes.fromhex(r)))
        cur = nxt; pos //= 2
    return p

def verify(leaf, p, root):
    h = leaf
    for sib, left in p:
        h = sha256((bytes.fromhex(sib)+bytes.fromhex(h)) if left else (bytes.fromhex(h)+bytes.fromhex(sib)))
    return h == root


def main():
    csv_path, target = sys.argv[1], int(sys.argv[2])

    # 步骤 1：第三方自己解析 CSV（不信任项目方提供的 records.json）
    raw = open(csv_path,'rb').read().decode('utf-8-sig')
    lines = raw.strip().split('\n')
    records = []
    for line in lines[1:]:
        parts = line.split(',')
        if len(parts) < 5: continue
        records.append({'index':int(parts[0]),'name':parts[1],'phone':parts[2],
                        'amount':parts[3],'addr':parts[4]})
    print(f'[1] 自行解析 CSV：{len(records)} 个会员')

    # 步骤 2：第三方自己重新建树（不信任项目方提供的 tree.json）
    leaves = [leaf_of(r) for r in records]
    my_root = build_root(leaves)
    print(f'[2] 自行重建默克尔树，根 = {my_root}')

    # 步骤 3：从主网公开 API 读链上根（唯一信任锚点）
    ev = f'{API}/v1/contracts/{CONTRACT}/events?event_name=Log&limit=50'
    d = json.load(urllib.request.urlopen(urllib.request.Request(ev, headers={'User-Agent':'Mozilla/5.0'}), timeout=20))
    t = next((e for e in d.get('data',[]) if e.get('transaction_id')==MERKLE_TXID), None)
    if not t:
        print('❌ 链上未找到锚定记录'); sys.exit(1)
    chain_root = json.loads(t['result']['data'])['root']
    print(f'[3] 主网链上根 = {chain_root}  (区块 #{t["block_number"]})')

    # 步骤 4：根比对 —— 证明 CSV 原文与链上锚定的是同一批
    if my_root != chain_root:
        print('\n❌ 根不一致：这份 CSV 与链上锚定的批次不符！'); sys.exit(1)
    print('[4] ✅ 根一致：这份 CSV 就是链上锚定的那批，未被掉包')

    # 步骤 5：对指定会员做路径证明
    rec = next((r for r in records if r['index']==target), None)
    if not rec:
        print(f'❌ CSV 中无序号 {target}'); sys.exit(1)
    p = proof(leaves, target-1)
    ok = verify(leaf_of(rec), p, chain_root)
    print(f'\n[5] 验证会员 #{rec["index"]} {rec["name"]}')
    print(f'    手机: {rec["phone"]}  资产: {rec["amount"]} USDT')
    print(f'    地址: {rec["addr"]}')
    print(f'    默克尔路径: {len(p)} 层')
    print(f'\n{"✅ 该会员记录确实在主网锚定的批次中，且字段未被篡改" if ok else "❌ 验证失败"}')
    sys.exit(0 if ok else 1)

if __name__=='__main__':
    main()
