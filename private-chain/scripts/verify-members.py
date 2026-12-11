#!/usr/bin/env python3
"""逐会员求证：验证某会员资产记录是否属于链上默克尔根锚定的批次。
用法:
  python3 scripts/verify-members.py leaf --index 5      # 离线验证第5个会员
  python3 scripts/verify-members.py leaf --name 王芝峰   # 按姓名验证
  python3 scripts/verify-members.py onchain             # 链上根比对
  python3 scripts/verify-members.py full --index 5      # 完整验证
"""
import json, hashlib, sys, argparse, urllib.request

TREE='dist/members-98-merkle-tree.json'
RECORDS='dist/members-98.json'
API='https://api.trongrid.io'
CONTRACT='TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy'
MERKLE_TXID='5ebbcce2f6e2cd94314a8f2eaa16e694d25a520de39ed1dda2498128a91b3acd'

def leaf_hash(rec):
    c=f"{rec['index']}|{rec['name']}|{rec['phone']}|{rec['amount']}|{rec['addr']}"
    return hashlib.sha256(c.encode('utf-8')).hexdigest()

def get_proof(leaves,idx):
    proof=[];cur=leaves[:];pos=idx
    while len(cur)>1:
        if pos%2==0:
            sp=pos+1 if pos+1<len(cur) else pos
            proof.append((cur[sp],False))
        else:
            proof.append((cur[pos-1],True))
        nxt=[]
        for i in range(0,len(cur),2):
            l=cur[i];r=cur[i+1] if i+1<len(cur) else cur[i]
            nxt.append(hashlib.sha256(bytes.fromhex(l)+bytes.fromhex(r)).hexdigest())
        cur=nxt;pos//=2
    return proof,cur[0]

def verify_proof(leaf,proof,root):
    h=leaf
    for sib,is_left in proof:
        h=hashlib.sha256((bytes.fromhex(sib)+bytes.fromhex(h)) if is_left else (bytes.fromhex(h)+bytes.fromhex(sib))).hexdigest()
    return h==root,h

def find_rec(records,args):
    if getattr(args,'name',None):
        r=next((x for x in records if x['name']==args.name),None)
    else:
        r=next((x for x in records if x['index']==args.index),None)
    if not r: print('❌ 未找到');sys.exit(1)
    return r

def cmd_leaf(args):
    tree=json.load(open(TREE));records=json.load(open(RECORDS))
    rec=find_rec(records,args)
    idx=rec['index']-1
    print(f'=== 验证会员 #{rec["index"]} ===')
    print(f'  姓名: {rec["name"]}  手机: {rec["phone"]}')
    print(f'  资产: {rec["amount"]} USDT')
    print(f'  地址: {rec["addr"]}')
    leaf=leaf_hash(rec)
    print(f'\n  叶子哈希(重算): {leaf}')
    print(f'  叶子哈希(树中): {tree["leaves"][idx]}')
    if leaf!=tree['leaves'][idx]:
        print('  ⚠️  本地记录与树不一致，可能被篡改');sys.exit(1)
    proof,_=get_proof(tree['leaves'],idx)
    ok,final=verify_proof(leaf,proof,tree['root'])
    print(f'\n  默克尔路径: {len(proof)} 层')
    print(f'  重算根: {final}')
    print(f'  树中根: {tree["root"]}')
    print(f'\n  {"✅ 验证通过：该会员记录属于此批次且未被篡改" if ok else "❌ 验证失败"}')
    sys.exit(0 if ok else 1)

def cmd_onchain(args):
    ev=f'{API}/v1/contracts/{CONTRACT}/events?event_name=Log&limit=50'
    d=json.load(urllib.request.urlopen(urllib.request.Request(ev,headers={'User-Agent':'Mozilla/5.0'}),timeout=20))
    t=next((e for e in d.get('data',[]) if e.get('transaction_id')==MERKLE_TXID),None)
    if not t: print('❌ 未找到链上锚定');sys.exit(1)
    payload=json.loads(t['result']['data'])
    local=json.load(open(TREE))['root']
    print('=== 链上根比对 ===')
    print(f'  链上 root: {payload["root"]}')
    print(f'  本地 root: {local}')
    print(f'  会员数:   {payload["leaf_count"]}')
    print(f'  区块:     #{t["block_number"]}')
    print(f'\n  {"✅ 一致" if payload["root"]==local else "❌ 不一致"}')
    sys.exit(0 if payload['root']==local else 1)

def cmd_full(args):
    tree=json.load(open(TREE));records=json.load(open(RECORDS))
    rec=find_rec(records,args);idx=rec['index']-1
    leaf=leaf_hash(rec)
    proof,_=get_proof(tree['leaves'],idx)
    ok_local,lr=verify_proof(leaf,proof,tree['root'])
    ev=f'{API}/v1/contracts/{CONTRACT}/events?event_name=Log&limit=50'
    d=json.load(urllib.request.urlopen(urllib.request.Request(ev,headers={'User-Agent':'Mozilla/5.0'}),timeout=20))
    t=next((e for e in d.get('data',[]) if e.get('transaction_id')==MERKLE_TXID),None)
    if not t: print('❌ 未找到链上锚定');sys.exit(1)
    oroot=json.loads(t['result']['data'])['root']
    print(f'=== 完整验证：会员 #{rec["index"]} {rec["name"]} ===')
    print(f'  资产: {rec["amount"]} USDT  地址: {rec["addr"]}')
    print(f'  离线证明: {"✅" if ok_local else "❌"} (重算根={lr[:16]}...)')
    print(f'  链上根:   {oroot[:16]}... (区块 #{t["block_number"]})')
    final=ok_local and oroot==tree['root']
    print(f'\n  {"✅ 该会员记录在主网锚定批次中，且未被篡改" if final else "❌ 验证失败"}')
    sys.exit(0 if final else 1)

if __name__=='__main__':
    p=argparse.ArgumentParser();sub=p.add_subparsers(dest='cmd')
    pl=sub.add_parser('leaf');pl.add_argument('--index',type=int);pl.add_argument('--name')
    sub.add_parser('onchain')
    pf=sub.add_parser('full');pf.add_argument('--index',type=int);pf.add_argument('--name')
    a=p.parse_args()
    if a.cmd=='leaf':cmd_leaf(a)
    elif a.cmd=='onchain':cmd_onchain(a)
    elif a.cmd=='full':cmd_full(a)
    else:p.print_help()
