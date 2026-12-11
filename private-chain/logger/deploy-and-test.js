// Logger 合约部署 + 事件读取验证（支持 Nile 测试网 / 主网 / 本地私链）
// 用法:
//   NETWORK=private  node logger/deploy-and-test.js   # 本地私链(默认)
//   NETWORK=nile     node logger/deploy-and-test.js   # Nile 测试网(需测试币)
//   NETWORK=mainnet  node logger/deploy-and-test.js   # 主网(需真实TRX)
const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const NET = (process.env.NETWORK || 'private').toLowerCase();
const IS_NILE = NET === 'nile';
const IS_MAINNET = NET === 'mainnet';

const FULL = IS_MAINNET ? 'https://api.trongrid.io'
  : IS_NILE ? 'https://nile.trongrid.io' : 'http://127.0.0.1:18090';
const SOLIDITY = IS_MAINNET ? 'https://api.trongrid.io'
  : IS_NILE ? 'https://nile.trongrid.io' : 'http://127.0.0.1:18091';

const PRIV_KEY = IS_MAINNET
  ? (process.env.PRIVATE_KEY || require(path.join(__dirname, '../secrets/mainnet-wallet.json')).privateKey)
  : IS_NILE
    ? (process.env.PRIVATE_KEY || require(path.join(__dirname, '../secrets/new-nile-key.json')).privateKey)
    : 'C6F570D56246C08804ACBA9B9C96A134E0CACF319C227C84D7557D86A83BD85D'; // 私链 localwitness

const tronWeb = new TronWeb({
  fullHost: FULL,
  fullNode: FULL,
  solidityNode: SOLIDITY,
  eventServer: SOLIDITY,
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);
const ABI = JSON.parse(fs.readFileSync(path.join(__dirname, 'Logger.abi.json'), 'utf8'));
const BYTECODE = fs.readFileSync(path.join(__dirname, 'Logger.bin'), 'utf8').trim();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitTx(txid, label) {
  for (let i = 0; i < 20; i++) {
    await sleep(3000);
    try {
      const info = await tronWeb.trx.getTransactionInfo(txid);
      if (info && info.id) {
        console.log(`  ${label} 已确认 | block #${info.blockNumber} | energy=${info.receipt?.energy_usage_total ?? 0} | fee=${(info.fee || 0) / 1e6} TRX`);
        if (info.result === 'FAILED') throw new Error('交易执行失败: ' + (info.resMessage || ''));
        return info;
      }
    } catch (e) { /* 等待 */ }
  }
  throw new Error(label + ' 确认超时');
}

async function main() {
  console.log(`=== 0. 环境检查 (${NET}) ===`);
  console.log('fullHost:', FULL);
  console.log('部署地址:', OWNER);
  const acc = await tronWeb.trx.getAccount(OWNER);
  const trx = (acc.balance || 0) / 1e6;
  console.log('TRX 余额:', trx.toLocaleString());
  // 检查能量是否足够（代理或质押的能量也可用于部署）
  const res = await tronWeb.trx.getAccountResources(OWNER);
  const energyLimit = res.EnergyLimit || 0;
  const energyUsed = res.EnergyUsed || 0;
  const energyAvail = energyLimit - energyUsed;
  console.log('可用能量:', energyAvail.toLocaleString());
  const minBal = IS_MAINNET ? 15 : 50;
  // 如果能量足够部署（≥70,000），不强制要求 TRX 余额
  if (energyAvail < 70000 && trx < minBal) {
    console.log(`❌ 能量不足且余额不够，需要能量≥70,000或余额≥${minBal} TRX`);
    process.exit(2);
  }

  console.log('\n=== 1. 部署 Logger 合约 ===');
  const unsigned = await tronWeb.transactionBuilder.createSmartContract({
    abi: ABI, bytecode: BYTECODE,
    feeLimit: 1_000_000_000, callValue: 0,
    userFeePercentage: 100, originEnergyLimit: 10_000_000,
  }, OWNER);
  const signed = await tronWeb.trx.sign(unsigned);
  const deployed = await tronWeb.trx.sendRawTransaction(signed);
  if (!deployed.result) throw new Error('部署广播失败: ' + JSON.stringify(deployed));
  console.log('部署 txID:', signed.txID);
  const deployInfo = await waitTx(signed.txID, '部署');
  const contractHex = deployInfo.contract_address;
  const contractAddr = tronWeb.address.fromHex(contractHex);
  console.log('✅ 合约地址:', contractAddr);

  console.log('\n=== 2. 调用 log(bytes32,string) 写入事件 ===');
  const refStr = 'PTAH-DEMO-0001';
  const refBytes = Buffer.from(refStr, 'utf8');
  if (refBytes.length > 32) throw new Error('ref 超过 32 字节');
  const ref = '0x' + Buffer.concat([refBytes, Buffer.alloc(32 - refBytes.length)]).toString('hex');
  const payload = JSON.stringify({
    type: 'LOGGER_TEST', v: 2, msg: '事件读取验证-ref主题',
    sha256: '0x' + 'ab'.repeat(32), ts: Math.floor(Date.now() / 1000),
  });
  console.log('  ref(bytes32):', ref, '→ 文字:', refStr);
  const callTx = await tronWeb.transactionBuilder.triggerSmartContract(
    contractAddr, 'log(bytes32,string)', { feeLimit: 100_000_000 },
    [{ type: 'bytes32', value: ref }, { type: 'string', value: payload }], OWNER
  );
  if (!callTx.result?.result) throw new Error('调用构建失败: ' + JSON.stringify(callTx));
  const signedCall = await tronWeb.trx.sign(callTx.transaction);
  const callRes = await tronWeb.trx.sendRawTransaction(signedCall);
  if (!callRes.result) throw new Error('调用广播失败: ' + JSON.stringify(callRes));
  console.log('调用 txID:', signedCall.txID);
  const callInfo = await waitTx(signedCall.txID, '调用');

  console.log('\n=== 3. 从交易收据读取 log 字段 ===');
  const logs = callInfo.log || [];
  console.log('log 条数:', logs.length);
  if (!logs.length) throw new Error('收据中没有 log，事件未产生');
  const topic0 = tronWeb.sha3('Log(address,bytes32,string)').replace(/^0x/, '');
  const log0 = logs[0];
  const contractBare = contractHex.replace(/^41/, '');
  console.log('  合约地址(hex):', log0.address, log0.address === contractBare ? '✅ 匹配' : '❌');
  console.log('  topic0 匹配:', log0.topics[0] === topic0 ? '✅' : '❌', '(', log0.topics[0], ')');
  const senderHex = '41' + log0.topics[1].slice(-40);
  const senderB58 = tronWeb.address.fromHex(senderHex);
  console.log('  indexed sender:', senderB58, senderB58 === OWNER ? '✅ 匹配调用方' : '❌');
  const refHex = (log0.topics[2] || '').replace(/^0x/, '');
  const refDecoded = Buffer.from(refHex, 'hex').toString('utf8').replace(/\x00+$/g, '');
  console.log('  indexed ref:', JSON.stringify(refDecoded), refDecoded === refStr ? '✅ 匹配（可显示文字）' : '❌');
  const d = log0.data;
  const len = parseInt(d.slice(64, 128), 16);
  const decoded = Buffer.from(d.slice(128, 128 + len * 2), 'hex').toString('utf8');
  console.log('  data 解码:', decoded);
  console.log('  与写入一致:', decoded === payload ? '✅' : '❌ 不一致');

  console.log('\n=== 4. 通过 HTTP API 复查（Solidity 节点）===');
  const r = await fetch(`${SOLIDITY}/walletsolidity/gettransactioninfobyid`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: signedCall.txID }),
  });
  const info = await r.json();
  console.log('  Solidity 节点返回 log 条数:', (info.log || []).length);
  console.log('  receipt.result:', info.receipt?.result || '(默认SUCCESS)');
  console.log('  energy_usage_total:', info.receipt?.energy_usage_total ?? 0);

  if (IS_NILE || IS_MAINNET) {
    console.log('\n=== 5. TronGrid 事件 API 按合约拉取 ===');
    const evResp = await fetch(`${FULL}/v1/contracts/${contractAddr}/events?event_name=Log&limit=5`);
    const ev = await evResp.json();
    console.log('  返回条数:', (ev.data || []).length);
    (ev.data || []).slice(0, 3).forEach((e, i) => {
      console.log(`   [${i}] tx=${e.transaction_id} sender=${e.result?.sender}`);
      console.log(`        ref=${e.result?.ref} data=${e.result?.data}`);
    });
  }

  const out = {
    network: NET, owner: OWNER, contract: contractAddr, contractHex,
    deployTxid: signed.txID, callTxid: signedCall.txID, payload,
    ref: refStr, refDecoded,
    topic0, decodedData: decoded,
    checks: {
      contractMatch: log0.address === contractHex.replace(/^41/, ""),
      topic0Match: log0.topics[0] === topic0,
      senderMatch: senderB58 === OWNER,
      refMatch: refDecoded === refStr,
      dataMatch: decoded === payload,
    },
    verifiedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(__dirname, `logger-${NET}-result.json`), JSON.stringify(out, null, 2));
  console.log(`\n✅ 结果已保存: logger/logger-${NET}-result.json`);
  if (IS_NILE) {
    console.log('TronScan Nile 合约:', `https://nile.tronscan.org/#/contract/${contractAddr}`);
    console.log('调用交易:', `https://nile.tronscan.org/#/transaction/${signedCall.txID}`);
  }
  if (IS_MAINNET) {
    console.log('TronScan 主网合约:', `https://tronscan.org/#/contract/${contractAddr}`);
    console.log('调用交易:', `https://tronscan.org/#/transaction/${signedCall.txID}`);
  }
}

main().catch(e => { console.error('\n❌', e.message); process.exit(1); });
