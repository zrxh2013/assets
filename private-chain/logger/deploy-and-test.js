// Logger 合约 Nile 测试网部署 + 事件读取验证
// 用法: node logger/deploy-and-test.js
const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const NILE = 'https://nile.trongrid.io';
const KEY = require(path.join(__dirname, '../secrets/new-nile-key.json'));

const tronWeb = new TronWeb({
  fullHost: NILE,
  privateKey: KEY.privateKey,
});

const OWNER = tronWeb.address.fromPrivateKey(KEY.privateKey);
const ABI = JSON.parse(fs.readFileSync(path.join(__dirname, 'Logger.abi.json'), 'utf8'));
const BYTECODE = fs.readFileSync(path.join(__dirname, 'Logger.bin'), 'utf8').trim();

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitTx(txid, label) {
  for (let i = 0; i < 20; i++) {
    await sleep(3000);
    try {
      const info = await tronWeb.trx.getTransactionInfo(txid);
      if (info && info.id) {
        const ret = info.receipt && (info.receipt.result || info.receipt.result === undefined);
        console.log(`  ${label} 已确认 | block #${info.blockNumber} | energy=${info.receipt?.energy_usage_total ?? 0} | fee=${(info.fee || 0) / 1e6} TRX`);
        if (info.result === 'FAILED') throw new Error('交易执行失败: ' + (info.resMessage || ''));
        return info;
      }
    } catch (e) { /* 继续等 */ }
  }
  throw new Error(label + ' 确认超时');
}

async function main() {
  console.log('=== 0. 环境检查 ===');
  console.log('网络: Nile 测试网', NILE);
  console.log('部署地址:', OWNER);

  const acc = await tronWeb.trx.getAccount(OWNER);
  const trx = (acc.balance || 0) / 1e6;
  console.log('TRX 余额:', trx);
  if (trx < 50) {
    console.log('\n❌ 余额不足。合约部署 + 调用约需 50 TRX。');
    console.log('请前往 Nile 水龙头领取测试币:');
    console.log('   https://nileex.io/join/getJoinPage');
    console.log('   领取地址:', OWNER);
    process.exit(2);
  }

  console.log('\n=== 1. 部署 Logger 合约 ===');
  const unsigned = await tronWeb.transactionBuilder.createSmartContract({
    abi: ABI,
    bytecode: BYTECODE,
    feeLimit: 100_000_000,
    callValue: 0,
    userFeePercentage: 100,
    originEnergyLimit: 10_000_000,
  }, OWNER);
  const signed = await tronWeb.trx.sign(unsigned);
  const deployed = await tronWeb.trx.sendRawTransaction(signed);
  if (!deployed.result) throw new Error('部署广播失败: ' + JSON.stringify(deployed));
  const deployTxid = signed.txID;
  console.log('部署 txID:', deployTxid);
  const deployInfo = await waitTx(deployTxid, '部署');

  const contractHex = deployInfo.contract_address;
  const contractAddr = tronWeb.address.fromHex(contractHex);
  console.log('✅ 合约地址:', contractAddr, '(hex:', contractHex + ')');

  console.log('\n=== 2. 调用 log() 写入事件 ===');
  const payload = JSON.stringify({
    type: 'LOGGER_TEST',
    v: 1,
    msg: 'Nile 事件读取验证',
    sha256: '0x' + 'ab'.repeat(32),
    ts: Math.floor(Date.now() / 1000),
  });
  const callTx = await tronWeb.transactionBuilder.triggerSmartContract(
    contractAddr, 'log(string)', { feeLimit: 50_000_000 },
    [{ type: 'string', value: payload }], OWNER
  );
  if (!callTx.result || !callTx.result.result) throw new Error('调用构建失败: ' + JSON.stringify(callTx));
  const signedCall = await tronWeb.trx.sign(callTx.transaction);
  const callRes = await tronWeb.trx.sendRawTransaction(signedCall);
  if (!callRes.result) throw new Error('调用广播失败: ' + JSON.stringify(callRes));
  const callTxid = signedCall.txID;
  console.log('调用 txID:', callTxid);
  console.log('写入内容:', payload);
  const callInfo = await waitTx(callTxid, '调用');

  console.log('\n=== 3. 从交易收据读取 log 字段 ===');
  const logs = callInfo.log || [];
  console.log('log 条数:', logs.length);
  // Log(address,string) 事件签名 topic0
  const sig = tronWeb.sha3('Log(address,string)').replace(/^0x/, '');
  logs.forEach((l, i) => {
    console.log(`  [${i}] address=${l.address}`);
    console.log(`      topics=${JSON.stringify(l.topics)}`);
    console.log(`      data(hex)=${l.data}`);
  });
  console.log('  事件签名 topic0 应为:', sig);
  console.log('  topic0 匹配:', logs[0] && logs[0].topics[0] === sig ? '✅' : '❌');
  if (logs[0] && logs[0].topics[1]) {
    const senderHex = '41' + logs[0].topics[1].slice(-40);
    console.log('  indexed sender =', tronWeb.address.fromHex(senderHex));
  }
  // 解码 string data (ABI 编码: offset + len + bytes)
  if (logs[0]) {
    const d = logs[0].data;
    const len = parseInt(d.slice(64, 128), 16);
    const strHex = d.slice(128, 128 + len * 2);
    const decoded = Buffer.from(strHex, 'hex').toString('utf8');
    console.log('  解码 data =', decoded);
    console.log('  与写入一致:', decoded === payload ? '✅' : '❌');
  }

  console.log('\n=== 4. 通过 TronGrid 事件 API 按合约拉取 ===');
  const evUrl = `${NILE}/v1/contracts/${contractAddr}/events?event_name=Log&limit=5`;
  const evResp = await fetch(evUrl);
  const ev = await evResp.json();
  console.log('事件 API:', evUrl);
  console.log('返回条数:', (ev.data || []).length);
  (ev.data || []).slice(0, 3).forEach((e, i) => {
    console.log(`  [${i}] txID=${e.transaction_id}`);
    console.log(`       sender=${e.result?.sender} | data=${e.result?.data}`);
    console.log(`       block=${e.block_number} | 已确认=${e._unconfirmed === false || e.confirmed}`);
  });

  const out = {
    network: 'nile',
    owner: OWNER,
    contract: contractAddr,
    contractHex,
    deployTxid,
    callTxid,
    payload,
    eventTopic0: sig,
    events: (ev.data || []).slice(0, 5),
    verifiedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(__dirname, 'logger-nile-result.json'), JSON.stringify(out, null, 2));
  console.log('\n✅ 结果已保存: logger/logger-nile-result.json');
  console.log('TronScan Nile 合约页: https://nile.tronscan.org/#/contract/' + contractAddr);
  console.log('调用交易页: https://nile.tronscan.org/#/transaction/' + callTxid);
}

main().catch(e => { console.error('\n❌', e.message); process.exit(1); });
