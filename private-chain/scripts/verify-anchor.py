#!/usr/bin/env python3
"""
默克尔锚定核验器（两层核验）

用法:
  # 核验某笔 txID 是否属于本地树（离线，无需联网）
  python3 verify-anchor.py leaf --txid <64位hex>

  # 核验主网上的锚定交易：解码 memo、比对 root（需联网）
  python3 verify-anchor.py onchain --anchor-txid <锚定交易txID>

  # 完整核验：先拉主网锚定交易取 root，再证明某 txID 属于该根
  python3 verify-anchor.py full --anchor-txid <锚定交易txID> --txid <待证明txID>
"""
import json, sys, hashlib, urllib.request, argparse, base64

TREE_FILE = "/workspace/private-chain/dist/merkle-tree-latest.json"
MAINNET = "https://api.trongrid.io"

def sha256hex(a, b=None):
    if b is not None:
        return hashlib.sha256(bytes.fromhex(a + b)).hexdigest()
    return hashlib.sha256(bytes.fromhex(a)).hexdigest()

def get_json(url, body=None):
    data = json.dumps(body).encode() if body else None
    req = urllib.request.Request(url, data=data,
        headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"})
    return json.load(urllib.request.urlopen(req, timeout=25))

def load_tree():
    return json.load(open(TREE_FILE))

def get_path(layers, idx):
    path = []; i = idx
    for l in range(len(layers) - 1):
        sib = i + 1 if i % 2 == 0 else i - 1
        sib_hash = layers[l][sib] if sib < len(layers[l]) else layers[l][i]
        path.append({"pos": "R" if i % 2 == 0 else "L", "hash": sib_hash})
        i //= 2
    return path

def verify_leaf(leaf, root, layers, leaves):
    """证明 leaf 属于 root：返回 (是否通过, 路径, 重算根)"""
    if leaf not in leaves:
        return False, [], None
    idx = leaves.index(leaf)
    path = get_path(layers, idx)
    h = sha256hex(leaf)
    for n in path:
        h = sha256hex(n["hash"] + h) if n["pos"] == "L" else sha256hex(h + n["hash"])
    return h == root, path, h

def decode_anchor_memo(anchor_txid):
    """从主网拉锚定交易，解码 raw_data.data(memo) → JSON，返回 (memo_dict, blockNumber, ret)"""
    tx = get_json(f"{MAINNET}/wallet/gettransactionbyid", {"value": anchor_txid})
    if not tx or not tx.get("raw_data"):
        return None, None, "TX_NOT_FOUND"
    info = get_json(f"{MAINNET}/wallet/gettransactioninfobyid", {"value": anchor_txid})
    raw = tx["raw_data"]
    memo_hex = raw.get("data")
    memo = None
    if memo_hex:
        try:
            memo = json.loads(bytes.fromhex(memo_hex).decode("utf-8"))
        except Exception:
            memo = {"_raw_hex": memo_hex}
    ret = (tx.get("ret") or [{}])[0].get("contractRet")
    return memo, info.get("blockNumber"), ret

# ---------- 命令 ----------
def cmd_leaf(args):
    tree = load_tree()
    root, leaves, layers = tree["root"], tree["leaves"], tree["layers"]
    print(f"本地树根: {root}  (叶子 {len(leaves)} 笔)")
    ok, path, recomputed = verify_leaf(args.txid, root, layers, leaves)
    print(f"待核验 txID: {args.txid}")
    if ok:
        idx = leaves.index(args.txid)
        print(f"✅ 通过：是第 {idx+1}/{len(leaves)} 笔，路径 {len(path)} 层")
        print(f"   重算根 = {recomputed}")
        print(f"   本地根 = {root}")
    else:
        print(f"❌ 不通过：该 txID 不在这批叶子里，或根对不上")
        if args.txid in leaves:
            print(f"   (在叶子里但重算根={recomputed} ≠ 本地根={root}，树被篡改！)")
        else:
            print(f"   (不在叶子列表中)")
    return 0 if ok else 1

def cmd_onchain(args):
    print(f"拉取主网锚定交易: {args.anchor_txid}")
    memo, block, ret = decode_anchor_memo(args.anchor_txid)
    if memo is None and ret == "TX_NOT_FOUND":
        print("❌ 主网查不到这笔交易"); return 1
    print(f"   状态 ret: {ret}")
    print(f"   区块 blockNumber: {block} ({'已确认' if block else 'pending/未确认'})")
    if not memo:
        print("❌ 这笔交易没有 memo，不是锚定交易"); return 1
    print("\n   memo 解码:")
    for k, v in memo.items():
        print(f"     {k}: {v}")
    # 比对本地根
    tree = load_tree()
    local_root = tree["root"]
    onchain_root = memo.get("root")
    print(f"\n   链上 root: {onchain_root}")
    print(f"   本地 root: {local_root}")
    if onchain_root == local_root:
        print("   ✅ 链上 root 与本地树一致 → 锚定真实有效")
        return 0
    else:
        print("   ⚠️  不一致 → 要么本地树变了，要么链上锚定的是另一批")
        return 2

def cmd_full(args):
    # 1. 从主网锚定交易取 root
    print("【第1层】核验锚定交易本身 ...")
    memo, block, ret = decode_anchor_memo(args.anchor_txid)
    if not memo:
        print("❌ 锚定交易无 memo / 查不到"); return 1
    onchain_root = memo.get("root")
    print(f"   链上 root = {onchain_root}  (区块 #{block}, ret={ret})")
    # 2. 用本地树证明 txID 属于该 root
    print("\n【第2层】核验 txID 属于该 root ...")
    tree = load_tree()
    ok, path, recomputed = verify_leaf(args.txid, onchain_root, tree["layers"], tree["leaves"])
    if ok:
        idx = tree["leaves"].index(args.txid)
        print(f"   ✅ {args.txid[:16]}... 是第 {idx+1} 笔，路径 {len(path)} 层，重算根 = {onchain_root}")
        print(f"\n结论：这笔 txID 在 {block and '#'+str(block) or '链上'} 被锚定的批次中，且内容未被篡改。")
        return 0
    print(f"   ❌ 不通过"); return 1

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s1 = sub.add_parser("leaf"); s1.add_argument("--txid", required=True); s1.set_defaults(func=cmd_leaf)
    s2 = sub.add_parser("onchain"); s2.add_argument("--anchor-txid", required=True); s2.set_defaults(func=cmd_onchain)
    s3 = sub.add_parser("full"); s3.add_argument("--anchor-txid", required=True); s3.add_argument("--txid", required=True); s3.set_defaults(func=cmd_full)
    a = ap.parse_args()
    sys.exit(a.func(a))
