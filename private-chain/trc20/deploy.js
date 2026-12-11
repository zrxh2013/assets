#!/usr/bin/env node
// 部署 PTAH20（TRC-20）到 Nile / 本地私链 / 主网
// 用法:
//   NETWORK=nile node trc20/deploy.js
//   TOKEN_NAME='pt结算USDT' TOKEN_SYMBOL='USDT★' DECIMALS=6 SUPPLY=100000000 NETWORK=nile node trc20/deploy.js
//   NETWORK=mainnet CONFIRM_MAINNET=yes PRIVATE_KEY=... node trc20/deploy.js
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

const NAME = process.env.TOKEN_NAME || 'PTAH Token';
const SYMBOL = process.env.TOKEN_SYMBOL || 'PTAH';
const DECIMALS = parseInt(process.env.DECIMALS || '6', 10);
const WHOLE_SUPPLY = process.env.SUPPLY || '100000000'; // 以“枚”为单位

const tronWeb = new TronWeb({
  fullHost: HOST,
  fullNode: HOST,
  solidityNode: SOLIDITY_HOST,
  eventServer: SOLIDITY_HOST,
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);
const ABI = JSON.parse(fs.readFileSync(path.join(__dirname, 'PTAH20.abi.json'), 'utf8'));
const BYTECODE = fs.readFileSync(path.join(__dirname, 'PTAH20.bin'), 'utf8').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BASE_UNITS = BigInt(WHOLE_SUPPLY) * 10n ** BigInt(DECIMALS);

async function waitTx(txid, label) {
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    try {
      const info = await tronWeb.trx.getTransactionInfo(txid);
      if (info && info.id) {
        console.log(`  ${label}已确认 | block #${info.blockNumber} | energy=${info.receipt?.energy_usage_total ?? 0} | fee=${(info.fee || 0) / 1e6} TRX`);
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
  console.log(`=== PTAH20 部署 (${NET}) ===`);
  console.log('节点:', HOST);
  console.log('部署账户:', OWNER);
  console.log(`代币: ${NAME} / ${SYMBOL}`);
  console.log(`总量: ${WHOLE_SUPPLY} 枚（精度 ${DECIMALS}，最小单位 ${BASE_UNITS.toString()}）`);

  const acc = await tronWeb.trx.getAccount(OWNER);
  const trx = (acc.balance || 0) / 1e6;
  console.log('TRX 余额:', trx.toLocaleString());
  const minRequired = IS_MAINNET ? 80 : 30;
  if (trx < minRequired) {
    console.log(`❌ 余额不足：至少需要 ${minRequired} TRX`);
    process.exit(2);
  }

  console.log('\n=== 构建部署交易 ===');
  const unsigned = await tronWeb.transactionBuilder.createSmartContract(
    {
      abi: ABI,
      bytecode: BYTECODE,
      feeLimit: 500_000_000,
      callValue: 0,
      userFeePercentage: 100,
      originEnergyLimit: 10_000_000,
      parameters: [NAME, SYMBOL, DECIMALS, BASE_UNITS.toString()],
    },
    OWNER
  );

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
    decimals: DECIMALS,
    wholeSupply: WHOLE_SUPPLY,
    baseUnits: BASE_UNITS.toString(),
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
