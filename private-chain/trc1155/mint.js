#!/usr/bin/env node
// 批量铸造 / 查看余额
// 用法:
//   NETWORK=nile node trc1155/mint.js mint <to> <id> <amount>
//   NETWORK=nile node trc1155/mint.js mintbatch <to> '[{"id":1,"amount":100},{"id":2,"amount":50}]'
//   NETWORK=nile node trc1155/mint.js balance <address> <id> [id...]
// 合约地址默认读取 trc1155/deployment-<network>.json，可用 CONTRACT 环境变量覆盖
const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const NET = (process.env.NETWORK || 'nile').toLowerCase();
const HOST = NET === 'mainnet' ? 'https://api.trongrid.io'
  : NET === 'private' ? 'http://127.0.0.1:18090'
  : 'https://nile.trongrid.io';
const SOLIDITY_HOST = NET === 'private' ? 'http://127.0.0.1:18091' : HOST;
const PRIV_KEY = process.env.PRIVATE_KEY || '4faec913a014f1bee76522b975b5521e64cd8f4d452637e12a72d96460306c77';

const tronWeb = new TronWeb({
  fullHost: HOST, fullNode: HOST, solidityNode: SOLIDITY_HOST, eventServer: SOLIDITY_HOST,
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);

function readContract() {
  if (process.env.CONTRACT) return process.env.CONTRACT;
  const f = path.join(__dirname, `deployment-${NET}.json`);
  if (!fs.existsSync(f)) throw new Error(`找不到 ${f}，请先部署或设置 CONTRACT 环境变量`);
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

async function send(contract, fn, params, feeLimit = 500_000_000) {
  const built = await tronWeb.transactionBuilder.triggerSmartContract(
    contract, fn, { feeLimit }, params, OWNER
  );
  if (!built.result?.result) throw new Error('构建交易失败: ' + JSON.stringify(built));
  const signed = await tronWeb.trx.sign(built.transaction, PRIV_KEY);
  const sent = await tronWeb.trx.sendRawTransaction(signed);
  if (!sent.result) throw new Error('广播失败: ' + JSON.stringify(sent));
  console.log('txID:', signed.txID);
  return waitTx(signed.txID, '交易');
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const contract = readContract();
  console.log(`网络: ${NET} | 合约: ${contract} | 调用账户: ${OWNER}`);

  if (cmd === 'mint') {
    const [to, id, amount] = args;
    if (!to || !id || !amount) throw new Error('用法: mint <to> <id> <amount>');
    await send(contract, 'mint(address,uint256,uint256,bytes)',
      [{ type: 'address', value: to }, { type: 'uint256', value: id }, { type: 'uint256', value: amount }, { type: 'bytes', value: '0x' }]);
    console.log(`✅ 已铸造 id=${id} amount=${amount} → ${to}`);
  } else if (cmd === 'mintbatch') {
    const [to, json] = args;
    const items = JSON.parse(json);
    await send(contract, 'mintBatch(address,uint256[],uint256[],bytes)', [
      { type: 'address', value: to },
      { type: 'uint256[]', value: items.map((x) => x.id) },
      { type: 'uint256[]', value: items.map((x) => x.amount) },
      { type: 'bytes', value: '0x' },
    ], 800_000_000);
    console.log(`✅ 已批量铸造 ${items.length} 种 id → ${to}`);
  } else if (cmd === 'balance') {
    const [addr, ...ids] = args;
    if (!addr || !ids.length) throw new Error('用法: balance <address> <id> [id...]');
    const res = await tronWeb.transactionBuilder.triggerConstantContract(
      contract, 'balanceOfBatch(address[],uint256[])', {},
      [
        { type: 'address[]', value: ids.map(() => addr) },
        { type: 'uint256[]', value: ids.map((x) => Number(x)) },
      ], OWNER
    );
    const hex = res.constant_result?.[0] || '';
    const words = hex.match(/.{1,64}/g) || [];
    // 返回的是 uint256[]：word0=偏移(0x20)，word1=长度，word2 起为元素
    const len = parseInt(words[1] || '0', 16);
    console.log('余额:');
    for (let i = 0; i < len; i++) {
      console.log(`  id=${ids[i]} → ${BigInt('0x' + words[2 + i]).toString()}`);
    }
  } else {
    throw new Error('命令: mint | mintbatch | balance');
  }
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
