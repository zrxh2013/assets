#!/usr/bin/env node
// 部署 PTAH1155（TRC-1155）到 Nile / 本地私链 / 主网
// 用法:
//   node trc1155/deploy.js                          # 默认 Nile
//   NETWORK=nile node trc1155/deploy.js
//   NETWORK=private node trc1155/deploy.js
//   NETWORK=mainnet CONFIRM_MAINNET=yes PRIVATE_KEY=... node trc1155/deploy.js
//
// 可选环境变量:
//   TOKEN_NAME / TOKEN_SYMBOL / BASE_URI / PRIVATE_KEY
const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const NET = (process.env.NETWORK || 'nile').toLowerCase();
const IS_MAINNET = NET === 'mainnet';
const IS_PRIVATE = NET === 'private';
const HOST = IS_MAINNET
  ? 'https://api.trongrid.io'
  : IS_PRIVATE
    ? 'http://127.0.0.1:18090'
    : 'https://nile.trongrid.io';
const SOLIDITY_HOST = IS_PRIVATE ? 'http://127.0.0.1:18091' : HOST;

// 项目测试私钥（Nile/私链）；主网必须显式传 PRIVATE_KEY
const DEFAULT_TEST_KEY = '4faec913a014f1bee76522b975b5521e64cd8f4d452637e12a72d96460306c77';
const PRIV_KEY = process.env.PRIVATE_KEY || (!IS_MAINNET ? DEFAULT_TEST_KEY : '');
if (!PRIV_KEY) {
  console.error('❌ 主网部署必须通过 PRIVATE_KEY 环境变量提供私钥');
  process.exit(1);
}
if (IS_MAINNET && process.env.CONFIRM_MAINNET !== 'yes') {
  console.error('❌ 主网部署需要确认：加 CONFIRM_MAINNET=yes 再执行');
  process.exit(1);
}

const NAME = process.env.TOKEN_NAME || 'PTAH Voucher';
const SYMBOL = process.env.TOKEN_SYMBOL || 'PTAHV';
const BASE_URI = process.env.BASE_URI || 'https://example.com/ptah/{id}.json';

const tronWeb = new TronWeb({
  fullHost: HOST,
  fullNode: HOST,
  solidityNode: SOLIDITY_HOST,
  eventServer: SOLIDITY_HOST,
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);
const ABI = JSON.parse(fs.readFileSync(path.join(__dirname, 'TRC1155.abi.json'), 'utf8'));
const BYTECODE = fs.readFileSync(path.join(__dirname, 'TRC1155.bin'), 'utf8').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitTx(txid, label) {
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    try {
      const info = await tronWeb.trx.getTransactionInfo(txid);
      if (info && info.id) {
        const energy = info.receipt?.energy_usage_total ?? 0;
        const fee = (info.fee || 0) / 1e6;
        console.log(`  ${label}已确认 | block #${info.blockNumber} | energy=${energy} | fee=${fee} TRX`);
        if (info.result === 'FAILED') {
          throw new Error(`${label}执行失败: ${JSON.stringify(info.resMessage || info.result)}`);
        }
        return info;
      }
    } catch (e) {
      if (e.message.includes('执行失败')) throw e;
    }
  }
  throw new Error(`${label}确认超时: ${txid}`);
}

async function main() {
  console.log(`=== PTAH1155 部署 (${NET}) ===`);
  console.log('节点:', HOST);
  console.log('部署账户:', OWNER);
  console.log('代币:', NAME, '/', SYMBOL);
  console.log('元数据 URI:', BASE_URI);

  const acc = await tronWeb.trx.getAccount(OWNER);
  const trx = (acc.balance || 0) / 1e6;
  console.log('TRX 余额:', trx.toLocaleString());
  const minRequired = IS_MAINNET ? 250 : 50;
  if (trx < minRequired) {
    console.log(`❌ 余额不足：至少需要 ${minRequired} TRX（1155 合约字节码较大，部署能耗较高）`);
    process.exit(2);
  }

  console.log('\n=== 构建部署交易 ===');
  const unsigned = await tronWeb.transactionBuilder.createSmartContract(
    {
      abi: ABI,
      bytecode: BYTECODE,
      feeLimit: 1_000_000_000, // 1000 TRX 上限
      callValue: 0,
      userFeePercentage: 100,
      originEnergyLimit: 10_000_000,
      parameters: [NAME, SYMBOL, BASE_URI],
    },
    OWNER
  );
  console.log('部署预估带宽:', unsigned.raw_data.bandwidth || '(自动)');

  const signed = await tronWeb.trx.sign(unsigned, PRIV_KEY);
  const sent = await tronWeb.trx.sendRawTransaction(signed);
  if (!sent.result) throw new Error('部署广播失败: ' + JSON.stringify(sent));
  console.log('部署 txID:', signed.txID);

  const info = await waitTx(signed.txID, '部署');
  const contractAddr = tronWeb.address.fromHex(info.contract_address);
  console.log('✅ 合约地址:', contractAddr);

  const out = {
    network: NET,
    contract: contractAddr,
    contractHex: info.contract_address,
    deployTxid: signed.txID,
    owner: OWNER,
    name: NAME,
    symbol: SYMBOL,
    baseURI: BASE_URI,
    energy: info.receipt?.energy_usage_total ?? 0,
    feeTRX: (info.fee || 0) / 1e6,
    deployedAt: new Date().toISOString(),
  };
  const file = path.join(__dirname, `deployment-${NET}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log('结果已保存:', file);

  if (!IS_PRIVATE) {
    const base = IS_MAINNET ? 'https://tronscan.org' : 'https://nile.tronscan.org';
    console.log('TronScan:', `${base}/#/contract/${contractAddr}`);
  }
}

main().catch((e) => {
  console.error('\n❌', e.message);
  process.exit(1);
});
