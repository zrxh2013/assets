#!/usr/bin/env node
/**
 * 调用 Logger 合约的 log(string) 写入一条链上事件存证。
 *
 * 用法（私钥经环境变量传入，脚本不打印、不落盘）：
 *   NETWORK=nile \
 *   CONTRACT_ADDRESS=TRZWMGGizvK23ST6Mg9fTUk4QHmwy7e7fY \
 *   PRIVATE_KEY='64位hex' \
 *   REF='PTAH-20261210-0001' \
 *   DATA='{"t":"张三","a":100,"r":"回执号","ts":1796865429}' \
 *   node logger/call-logger.js
 *
 * 说明：
 *   REF  回执号/批次标识（≤32 字节），作为 indexed 主题写入，可显示文字、可按值过滤搜索
 *   DATA 完整存证内容（任意字符串/JSON），写入 data 字段，完整可读
 * 可选：
 *   FEE_LIMIT=200000000   燃烧上限（sun），默认 200 TRX
 *   FULL_HOST=...         自定义节点（覆盖 NETWORK）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TronWeb } = require('tronweb');

const HOSTS = {
  mainnet: 'https://api.trongrid.io',
  nile: 'https://nile.trongrid.io',
  private: 'http://127.0.0.1:18090',
};

function fail(m) {
  console.error(`\n❌ ${m}`);
  process.exit(1);
}
function maskKey(k) {
  return `${k.slice(0, 6)}...${k.slice(-4)}`;
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function toBytes32(s) {
  const buf = Buffer.from(s, 'utf8');
  if (buf.length > 32) throw new Error(`REF 超过 32 字节（当前 ${buf.length}B）`);
  return '0x' + Buffer.concat([buf, Buffer.alloc(32 - buf.length)]).toString('hex');
}
function fromBytes32(hex) {
  return Buffer.from((hex || '').replace(/^0x/, ''), 'hex').toString('utf8').replace(/\x00+$/g, '');
}

async function main() {
  const network = (process.env.NETWORK || 'nile').toLowerCase();
  const host = (process.env.FULL_HOST || HOSTS[network] || '').replace(/\/$/, '');
  const contractAddr = process.env.CONTRACT_ADDRESS || '';
  const privateKey = (process.env.PRIVATE_KEY || '').trim().toLowerCase();
  const data = process.env.DATA || '';
  const refStr = process.env.REF || '';
  const feeLimit = parseInt(process.env.FEE_LIMIT || '200000000', 10);

  if (!host) fail('NETWORK 仅支持 mainnet / nile / private，或用 FULL_HOST 指定');
  if (!/^[0-9a-f]{64}$/.test(privateKey)) fail('PRIVATE_KEY 必须是 64 位 hex');
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(contractAddr)) fail('CONTRACT_ADDRESS 不是有效 TRON 地址');
  if (!data) fail('请设置 DATA（要写入链上的字符串，建议 JSON）');
  if (!refStr) fail('请设置 REF（回执号/批次标识，≤32 字节，会作为可搜索主题）');
  let ref;
  try { ref = toBytes32(refStr); } catch (e) { fail(e.message); }
  const dataBytes = Buffer.from(data, 'utf8');
  if (dataBytes.length > 5000) fail(`DATA 过大（${dataBytes.length}B），建议 <5KB`);

  console.log('=== 调用 Logger.log(bytes32,string) 写入链上存证 ===');
  console.log('网络:', network, '| 节点:', host);
  console.log('合约地址:', contractAddr);
  console.log('REF(主题):', JSON.stringify(refStr), '→ bytes32:', ref);
  console.log('DATA 字节数:', dataBytes.length);
  console.log('DATA 内容:', data);

  const tronWeb = new TronWeb({ fullHost: host, privateKey });
  const owner = tronWeb.address.fromPrivateKey(privateKey);
  console.log('调用方地址:', owner, '(私钥掩码', maskKey(privateKey) + ')');

  // 余额预检
  const acc = await tronWeb.trx.getAccount(owner);
  const trx = (acc.balance || 0) / 1e6;
  console.log('调用方 TRX 余额:', trx);
  if (trx < 1) {
    console.warn('⚠️ 余额偏低，log() 约需 0.4 TRX，不足会失败');
  }

  // 加载 ABI，确认 log(bytes32,string) 函数签名与源码闭合
  const abiPath = path.join(__dirname, 'Logger.abi.json');
  const ABI = JSON.parse(fs.readFileSync(abiPath, 'utf8'));
  const logFn = ABI.find((x) => x.type === 'function' && x.name === 'log');
  if (!logFn) fail('ABI 中找不到 log 函数');
  if (logFn.inputs.length !== 2 || logFn.inputs[0].type !== 'bytes32' || logFn.inputs[1].type !== 'string') {
    fail('ABI log 函数签名与预期 log(bytes32,string) 不一致');
  }
  console.log('✅ ABI 签名确认: log(bytes32,string)，参数 bytes32 + string');

  // 构建交易
  console.log('\n=== 构建调用交易 ===');
  const callTx = await tronWeb.transactionBuilder.triggerSmartContract(
    contractAddr, 'log(bytes32,string)', { feeLimit },
    [{ type: 'bytes32', value: ref }, { type: 'string', value: data }], owner
  );
  if (!callTx.result?.result) fail('调用构建失败: ' + JSON.stringify(callTx));
  const tx = callTx.transaction;
  const contract = tx.raw_data?.contract?.[0];
  if (contract?.type !== 'TriggerSmartContract') fail('交易类型异常: ' + contract?.type);
  const calcId = crypto.createHash('sha256').update(Buffer.from(tx.raw_data_hex, 'hex')).digest('hex');
  if (calcId !== tx.txID) fail('txID 完整性校验失败，未签名');
  console.log('txID:', tx.txID, '| raw_data:', tx.raw_data_hex.length / 2, 'B');

  // 签名 + 广播
  console.log('\n=== 签名并广播 ===');
  const signed = await tronWeb.trx.sign(tx, privateKey);
  if (!signed.signature?.length) fail('签名失败');
  const res = await tronWeb.trx.sendRawTransaction(signed);
  if (res.result !== true) fail('广播失败: ' + JSON.stringify(res));
  console.log('✅ 已广播，等待确认...');

  // 等待确认并读回验证
  console.log('\n=== 等待确认并读回事件 ===');
  let info;
  for (let i = 1; i <= 20; i++) {
    await sleep(3000);
    try {
      info = await tronWeb.trx.getTransactionInfo(signed.txID);
      if (info && info.id) break;
    } catch { /* 等待 */ }
    console.log(`  [${i}/20] 等待上链...`);
  }
  if (!info || !info.id) fail('确认超时，请稍后查 txID: ' + signed.txID);
  if (info.receipt?.result && info.receipt.result !== 'SUCCESS') {
    fail('交易执行失败: ' + info.receipt.result + ' ' + (info.resMessage || ''));
  }
  console.log('✅ 已确认 | block #' + info.blockNumber + ' | energy=' + (info.receipt?.energy_usage_total ?? 0) + ' | fee=' + (info.fee || 0) / 1e6 + ' TRX');

  const logs = info.log || [];
  console.log('事件 log 条数:', logs.length);
  if (!logs.length) fail('收据中无 log，事件未产生（可能执行失败）');
  const topic0 = tronWeb.sha3('Log(address,bytes32,string)').replace(/^0x/, '');
  const log0 = logs[0];
  console.log('  topic0 匹配:', log0.topics?.[0] === topic0 ? '✅' : '❌');
  const senderHex = '41' + (log0.topics?.[1] || '').slice(-40);
  const senderB58 = tronWeb.address.fromHex(senderHex);
  console.log('  indexed sender:', senderB58, senderB58 === owner ? '✅ 匹配调用方' : '❌');
  const refDecoded = fromBytes32(log0.topics?.[2]);
  console.log('  indexed ref:', JSON.stringify(refDecoded), refDecoded === refStr ? '✅ 匹配（可显示文字）' : '❌');
  const d = log0.data || '';
  const len = parseInt(d.slice(64, 128), 16);
  const decoded = Buffer.from(d.slice(128, 128 + len * 2), 'hex').toString('utf8');
  console.log('  data 解码:', decoded);
  console.log('  与写入一致:', decoded === data ? '✅' : '❌ 不一致！');

  const out = {
    network, contract: contractAddr, owner, txID: signed.txID,
    blockNumber: info.blockNumber, ref: refStr, data, decodedData: decoded,
    topic0, sender: senderB58,
    checks: {
      topic0Match: log0.topics?.[0] === topic0,
      senderMatch: senderB58 === owner,
      refMatch: refDecoded === refStr,
      dataMatch: decoded === data,
    },
    verifiedAt: new Date().toISOString(),
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.join(__dirname, 'out', `call-${network}-${stamp}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));

  console.log('\n=== 完成 ===');
  console.log('结果存档:', outPath);
  if (network === 'nile') {
    console.log('TronScan Nile 交易:', 'https://nile.tronscan.org/#/transaction/' + signed.txID);
    console.log('事件 API:', `${host}/v1/contracts/${contractAddr}/events?event_name=Log&limit=5`);
  } else if (network === 'mainnet') {
    console.log('TronScan 交易:', 'https://tronscan.org/#/transaction/' + signed.txID);
  }
}

main().catch((e) => fail(e.message || String(e)));
