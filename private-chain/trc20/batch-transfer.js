#!/usr/bin/env node
// TRC-20 批量转账
// 用法:
//   NETWORK=nile node trc20/batch-transfer.js recipients.json
//
// recipients.json 格式（amount 以“枚”为单位，支持小数）:
//   [{ "to": "T...", "amount": "100" }, { "to": "T...", "amount": "1.5" }]
//
// 可选环境变量: CHUNK=80（每笔交易最多条目数，受 fee_limit 15,000 TRX 限制）
const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const NET = (process.env.NETWORK || 'nile').toLowerCase();
const HOST = NET === 'mainnet' ? 'https://api.trongrid.io'
  : NET === 'private' ? 'http://127.0.0.1:18090'
  : 'https://nile.trongrid.io';
const SOLIDITY_HOST = NET === 'private' ? 'http://127.0.0.1:18091' : HOST;
const PRIV_KEY = process.env.PRIVATE_KEY || '4faec913a014f1bee76522b975b5521e64cd8f4d452637e12a72d96460306c77';
const CHUNK = parseInt(process.env.CHUNK || '80', 10);

const tronWeb = new TronWeb({
  fullHost: HOST, fullNode: HOST, solidityNode: SOLIDITY_HOST, eventServer: SOLIDITY_HOST,
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);

function readDeployment() {
  const f = path.join(__dirname, `deployment-${NET}.json`);
  if (!fs.existsSync(f)) throw new Error(`找不到 ${f}，请先部署`);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

// "1.5" + 6 位精度 → 1500000n
function toBaseUnits(amount, decimals) {
  const s = String(amount).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`非法数量: ${amount}`);
  const [intPart, fracPart = ''] = s.split('.');
  if (fracPart.length > decimals) throw new Error(`数量 ${amount} 超过 ${decimals} 位小数`);
  return BigInt(intPart) * 10n ** BigInt(decimals) + BigInt(fracPart.padEnd(decimals, '0') || '0');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitTx(txid, label) {
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    const info = await tronWeb.trx.getTransactionInfo(txid);
    if (info && info.id) {
      console.log(`  ${label}已确认 | energy=${info.receipt?.energy_usage_total ?? 0} | fee=${(info.fee || 0) / 1e6} TRX`);
      if (info.result === 'FAILED') throw new Error(`${label}失败: ${JSON.stringify(info.resMessage)}`);
      return info;
    }
  }
  throw new Error(`${label}确认超时`);
}

async function main() {
  const dep = readDeployment();
  const contract = process.env.CONTRACT || dep.contract;
  const decimals = dep.decimals ?? 6;

  const file = process.argv[2] || path.join(__dirname, 'recipients.json');
  if (!fs.existsSync(file)) throw new Error(`找不到收件人文件: ${file}`);
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(list) || !list.length) throw new Error('收件人文件必须是非空数组');

  const items = list.map((x) => ({ to: x.to, base: toBaseUnits(x.amount, decimals) }));
  const total = items.reduce((a, b) => a + b.base, 0n);

  console.log(`网络: ${NET} | 合约: ${contract} | 精度: ${decimals}`);
  console.log(`发送方: ${OWNER} | 条数: ${items.length} | 合计: ${total} 最小单位`);

  // 余额预检
  const res = await tronWeb.transactionBuilder.triggerConstantContract(
    contract, 'balanceOf(address)', {},
    [{ type: 'address', value: OWNER }], OWNER
  );
  const bal = BigInt('0x' + res.constant_result[0]);
  console.log(`发送方余额: ${bal} 最小单位`);
  if (bal < total) throw new Error('余额不足');

  const results = [];
  for (let offset = 0; offset < items.length; offset += CHUNK) {
    const batch = items.slice(offset, offset + CHUNK);
    const no = offset / CHUNK + 1;
    console.log(`\n=== 第 ${no} 批（${batch.length} 条） ===`);

    const built = await tronWeb.transactionBuilder.triggerSmartContract(
      contract,
      'batchTransfer(address[],uint256[])',
      { feeLimit: 1_000_000_000 },
      [
        { type: 'address[]', value: batch.map((x) => x.to) },
        { type: 'uint256[]', value: batch.map((x) => x.base.toString()) },
      ],
      OWNER
    );
    if (!built.result?.result) throw new Error('构建交易失败: ' + JSON.stringify(built));
    const signed = await tronWeb.trx.sign(built.transaction, PRIV_KEY);
    const sent = await tronWeb.trx.sendRawTransaction(signed);
    if (!sent.result) throw new Error('广播失败: ' + JSON.stringify(sent));
    console.log('txID:', signed.txID);
    const info = await waitTx(signed.txID, `第 ${no} 批`);
    results.push({
      batch: no, count: batch.length, txid: signed.txID,
      energy: info.receipt?.energy_usage_total ?? 0, feeTRX: (info.fee || 0) / 1e6,
    });
  }

  const out = path.join(__dirname, `batch-transfer-${NET}.json`);
  fs.writeFileSync(out, JSON.stringify({ contract, owner: OWNER, results, at: new Date().toISOString() }, null, 2));
  console.log(`\n✅ 全部完成，结果: ${out}`);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
