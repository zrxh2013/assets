#!/usr/bin/env python3
"""
逐笔求证：验证 PDF 中任意一笔交易是否属于链上默克尔根锚定的批次。

用法:
  python3 scripts/verify-sim742.py leaf --index 5          # 离线验证第5笔
  python3 scripts/verify-sim742.py leaf --txid 0xd6ea...   # 按 txid 验证
  python3 scripts/verify-sim742.py onchain                 # 拉主网根比对
  python3 scripts/verify-sim742.py full --index 5          # 完整验证(离线+链上)
"""
import json, hashlib, sys, argparse, urllib.request

TREE_FILE = 'dist/sim-742-merkle-tree.json'
RECORDS_FILE = 'dist/sim-742-records.json'
MAINNET_API = 'https://api.trongrid.io'
CONTRACT = 'TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy'
MERKLE_TXID = '12fceb36832de205d435fcb63630f9bee3fbb3f231cc745edf1d9f55d1cc60f5'


def leaf_hash(rec):
    canonical = f"{rec['index']}|{rec['txid']}|{rec['block']}|{rec['amount']}|{rec['split']}|{rec['order']}|{rec['payee']}"
    return hashlib.sha256(canonical.encode('utf-8')).hexdigest()


def get_proof(leaves, idx):
    """计算第 idx 个叶子的默克尔路径 [(sibling_hash, is_left), ...]"""
    proof = []
    current = leaves[:]
    pos = idx
    while len(current) > 1:
        nxt = []
        # 找兄弟
        if pos % 2 == 0:
            sib_pos = pos + 1 if pos + 1 < len(current) else pos
            sib = current[sib_pos]
            proof.append((sib, False))  # 兄弟在右
        else:
            sib = current[pos - 1]
            proof.append((sib, True))   # 兄弟在左
        # 构建下一层
        for i in range(0, len(current), 2):
            left = current[i]
            right = current[i+1] if i+1 < len(current) else current[i]
            nxt.append(hashlib.sha256(bytes.fromhex(left)+bytes.fromhex(right)).hexdigest())
        current = nxt
        pos //= 2
    return proof, current[0]


def verify_proof(leaf, proof, root):
    h = leaf
    for sib, is_left in proof:
        if is_left:
            h = hashlib.sha256(bytes.fromhex(sib)+bytes.fromhex(h)).hexdigest()
        else:
            h = hashlib.sha256(bytes.fromhex(h)+bytes.fromhex(sib)).hexdigest()
    return h == root, h


def cmd_leaf(args):
    tree = json.load(open(TREE_FILE))
    records = json.load(open(RECORDS_FILE))
    leaves = tree['leaves']
    root = tree['root']

    # 定位记录
    if args.txid:
        rec = next((r for r in records if r['txid'].lower()==args.txid.lower()), None)
        if not rec:
            print(f'❌ 未找到 txid: {args.txid}'); sys.exit(1)
    else:
        rec = next((r for r in records if r['index']==args.index), None)
        if not rec:
            print(f'❌ 未找到序号: {args.index}'); sys.exit(1)

    idx = rec['index'] - 1
    print(f'=== 验证第 {rec["index"]} 笔 ===')
    print(f'  txid:   {rec["txid"]}')
    print(f'  区块:   {rec["block"]}')
    print(f'  金额:   {rec["amount"]} USDT')
    print(f'  拆分:   {rec["split"]}  出库单: {rec["order"]}  受案人: {rec["payee"]}')

    # 重新计算叶子哈希（防本地 records 被改）
    recomputed_leaf = leaf_hash(rec)
    stored_leaf = leaves[idx]
    print(f'\n  叶子哈希(重算): {recomputed_leaf}')
    print(f'  叶子哈希(树中): {stored_leaf}')
    if recomputed_leaf != stored_leaf:
        print('  ⚠️  本地 records 与树不一致！可能 records 被篡改')
        sys.exit(1)

    proof, computed_root = get_proof(leaves, idx)
    print(f'\n  默克尔路径: {len(proof)} 层')
    ok, final = verify_proof(recomputed_leaf, proof, root)
    print(f'  重算根: {final}')
    print(f'  树中根: {root}')
    print(f'\n  {"✅ 验证通过：该笔属于此批次，且未被篡改" if ok else "❌ 验证失败"}')
    sys.exit(0 if ok else 1)


def cmd_onchain(args):
    print('=== 拉取主网锚定交易 ===')
    print(f'txID: {MERKLE_TXID}')
    req = urllib.request.Request(
        f'{MAINNET_API}/wallet/gettransactionbyid',
        data=json.dumps({'value': MERKLE_TXID}).encode(),
        headers={'Content-Type':'application/json'})
    d = json.load(urllib.request.urlopen(req, timeout=20))
    # 从 data 字段解码 log 参数——实际应查事件 API
    # 这里用事件 API 更可靠
    ev_url = f'{MAINNET_API}/v1/contracts/{CONTRACT}/events?event_name=Log&limit=50'
    ev = json.load(urllib.request.urlopen(urllib.request.Request(ev_url, headers={'User-Agent':'Mozilla/5.0'}), timeout=20))
    target = next((e for e in ev.get('data',[]) if e.get('transaction_id')==MERKLE_TXID), None)
    if not target:
        print('❌ 未在事件中找到锚定交易'); sys.exit(1)
    payload = json.loads(target['result']['data'])
    onchain_root = payload['root']
    local_root = json.load(open(TREE_FILE))['root']
    print(f'  链上 root: {onchain_root}')
    print(f'  本地 root: {local_root}')
    print(f'  叶子数:   {payload["leaf_count"]}')
    print(f'  区块:     #{target["block_number"]}')
    print(f'\n  {"✅ 链上根与本地根一致" if onchain_root==local_root else "❌ 不一致"}')
    sys.exit(0 if onchain_root==local_root else 1)


def cmd_full(args):
    # 先离线验证
    tree = json.load(open(TREE_FILE))
    records = json.load(open(RECORDS_FILE))
    rec = next((r for r in records if r['index']==args.index), None)
    if not rec:
        print(f'❌ 未找到序号 {args.index}'); sys.exit(1)
    idx = rec['index']-1
    leaf = leaf_hash(rec)
    proof, _ = get_proof(tree['leaves'], idx)
    ok_local, local_root = verify_proof(leaf, proof, tree['root'])

    # 再链上比对
    ev_url = f'{MAINNET_API}/v1/contracts/{CONTRACT}/events?event_name=Log&limit=50'
    ev = json.load(urllib.request.urlopen(urllib.request.Request(ev_url, headers={'User-Agent':'Mozilla/5.0'}), timeout=20))
    target = next((e for e in ev.get('data',[]) if e.get('transaction_id')==MERKLE_TXID), None)
    if not target:
        print('❌ 未找到链上锚定'); sys.exit(1)
    onchain_root = json.loads(target['result']['data'])['root']

    print(f'=== 完整验证：第 {args.index} 笔 ===')
    print(f'  txid: {rec["txid"]}')
    print(f'  离线证明: {"✅" if ok_local else "❌"} (重算根={local_root[:16]}...)')
    print(f'  链上根:   {onchain_root[:16]}... (区块 #{target["block_number"]})')
    print(f'  本地根:   {tree["root"][:16]}...')
    final = ok_local and (onchain_root==tree['root'])
    print(f'\n  {"✅ 该笔交易在主网锚定的批次中，且内容未被篡改" if final else "❌ 验证失败"}')
    sys.exit(0 if final else 1)


if __name__=='__main__':
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest='cmd')
    pl = sub.add_parser('leaf'); pl.add_argument('--index',type=int); pl.add_argument('--txid')
    sub.add_parser('onchain')
    pf = sub.add_parser('full'); pf.add_argument('--index',type=int,required=True)
    args = p.parse_args()
    if args.cmd=='leaf': cmd_leaf(args)
    elif args.cmd=='onchain': cmd_onchain(args)
    elif args.cmd=='full': cmd_full(args)
    else: p.print_help()
