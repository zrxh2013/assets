#!/usr/bin/env node
// 批量转账（多地址 × 多 id，一笔交易完成）
// 用法:
//   NETWORK=nile node trc1155/batch-transfer.js recipients.json
//   CONTRACT=T... NETWORK=nile node trc1155/batch-transfer.js recipients.json
//
// recipients.json 格式:
//   [{ "to": "T...", "id": 1, "amount": 10 }, ...]
//
// 可选环境变量: CHUNK=40（每笔交易最多条目数）
const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const NET = (process.env.NETWORK || 'nile').toLowerCase();
const HOST = NET === 'mainnet' ? 'https://api.trongrid.io'
  : NET === 'private' ? 'http://127.0.0.1:18090'
  : 'https://nile.trongrid.io';
const SOLIDITY_HOST = NET === 'private' ? 'http://127.0.0.1:18091' : HOST;
const PRIV_KEY = process.env.PRIVATE_KEY || '4faec913a014f1bee76522b975b5521e64cd8f4d452637e12a72d96460306c77';
const CHUNK = parseInt(process.env.CHUNK || '40', 10);

const tronWeb = new TronWeb({
  fullHost: HOST, fullNode: HOST, solidityNode: SOLIDITY_HOST, eventServer: SOLIDITY_HOST,
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);

function readContract() {
  if (process.env.CONTRACT) return process.env.CONTRACT;
  const f = path.join(__dirname, `deployment-${NET}.json`);
  if (!fs.existsSync(f)) throw new Error(`找不到 ${f}，请先部署`);
  return JSON.parse(fs.readFileSync(f, 'utf8')).contract;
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
  const file = process.argv[2] || path.join(__dirname, 'recipients.json');
  if (!fs.existsSync(file)) throw new Error(`找不到收件人文件: ${file}`);
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(list) || !list.length) throw new Error('收件人文件必须是非空数组');

  const contract = readContract();
  console.log(`网络: ${NET} | 合约: ${contract}`);
  console.log(`发送方: ${OWNER} | 总条数: ${list.length} | 每笔上限: ${CHUNK}`);

  // 检查发送方余额是否够转
  const need = {};
  for (const it of list) need[it.id] = (need[it.id] || 0) + Number(it.amount);
  const ids = Object.keys(need).map(Number);
  const res = await tronWeb.transactionBuilder.triggerConstantContract(
    contract, 'balanceOfBatch(address[],uint256[])', {},
    [
      { type: 'address[]', value: ids.map(() => OWNER) },
      { type: 'uint256[]', value: ids },
    ], OWNER
  );
  const hex = res.constant_result?.[0] || '';
  const words = hex.match(/.{1,64}/g) || [];
  // 返回的是 uint256[]：word0=偏移(0x20)，word1=长度，word2 起为元素
  const len = parseInt(words[1] || '0', 16);
  for (let i = 0; i < len; i++) {
    const bal = BigInt('0x' + words[2 + i]);
    console.log(`  id=${ids[i]} 需 ${need[ids[i]]} | 余额 ${bal.toString()}`);
    if (bal < BigInt(need[ids[i]])) throw new Error(`id=${ids[i]} 余额不足`);
  }

  const results = [];
  for (let offset = 0; offset < list.length; offset += CHUNK) {
    const batch = list.slice(offset, offset + CHUNK);
    const no = offset / CHUNK + 1;
    console.log(`\n=== 第 ${no} 批（${batch.length} 条） ===`);
    const built = await tronWeb.transactionBuilder.triggerSmartContract(
      contract,
      'batchTransfer(address[],uint256[],uint256[])',
      { feeLimit: 1_000_000_000 },
      [
        { type: 'address[]', value: batch.map((x) => x.to) },
        { type: 'uint256[]', value: batch.map((x) => Number(x.id)) },
        { type: 'uint256[]', value: batch.map((x) => Number(x.amount)) },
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
      batch: no,
      count: batch.length,
      txid: signed.txID,
      energy: info.receipt?.energy_usage_total ?? 0,
      feeTRX: (info.fee || 0) / 1e6,
    });
  }

  const out = path.join(__dirname, `batch-transfer-${NET}.json`);
  fs.writeFileSync(out, JSON.stringify({ contract, owner: OWNER, results, at: new Date().toISOString() }, null, 2));
  console.log(`\n✅ 全部完成，结果: ${out}`);
}

main().catch((e) => { console.error('❌', e.message); if (process.env.DEBUG) console.error(e.stack); process.exit(1); });
