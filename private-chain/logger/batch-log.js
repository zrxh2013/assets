// 逐条调用 Logger.log(bytes32,string) 批量写入存证记录
// 用法:
//   NETWORK=mainnet PRIVATE_KEY=... node logger/batch-log.js [--dry-run] [--start=N] [--limit=M]
//   NETWORK=nile    PRIVATE_KEY=... node logger/batch-log.js [--dry-run]
//
// --dry-run  : 只打印将要写入的内容，不广播交易
// --start=N  : 从第 N 条开始（默认 1）
// --limit=M  : 最多写 M 条（默认全部）

const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const NET = (process.env.NETWORK || 'mainnet').toLowerCase();
const IS_MAINNET = NET === 'mainnet';
const IS_NILE = NET === 'nile';

const FULL = IS_MAINNET ? 'https://api.trongrid.io'
  : IS_NILE ? 'https://nile.trongrid.io' : 'http://127.0.0.1:18090';
const SOLIDITY = FULL;

const PRIV_KEY = process.env.PRIVATE_KEY
  || (IS_MAINNET ? require(path.join(__dirname, '../secrets/mainnet-wallet.json')).privateKey : null)
  || (IS_NILE ? require(path.join(__dirname, '../secrets/new-nile-key.json')).privateKey : null);
if (!PRIV_KEY) {
  console.error('❌ 请设置 PRIVATE_KEY 环境变量或创建 secrets 文件');
  process.exit(1);
}

const tronWeb = new TronWeb({ fullHost: FULL, fullNode: FULL, solidityNode: SOLIDITY, eventServer: SOLIDITY, privateKey: PRIV_KEY });
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);

// 读取已部署的合约地址
const resultFile = path.join(__dirname, `logger-${NET}-result.json`);
if (!fs.existsSync(resultFile)) {
  console.error(`❌ 未找到部署结果文件: ${resultFile}`);
  console.error('请先运行: NETWORK=' + NET + ' node logger/deploy-and-test.js');
  process.exit(1);
}
const { contract: CONTRACT_ADDR } = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
console.log('合约地址:', CONTRACT_ADDR);

// 读取待上链清单
const records = JSON.parse(fs.readFileSync(path.join(__dirname, '../dist/attestations-for-chain.json'), 'utf8'));
console.log(`待上链记录: ${records.length} 条`);

// 解析命令行参数
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const startIdx = Math.max(1, parseInt(args.find(a => a.startsWith('--start='))?.split('=')[1] || '1')) - 1;
const limitN = parseInt(args.find(a => a.startsWith('--limit='))?.split('=')[1] || '0') || records.length;
const toWrite = records.slice(startIdx, startIdx + limitN);

console.log(`本次写入: ${toWrite.length} 条 (从第 ${startIdx + 1} 条开始)`);
console.log(`模式: ${DRY_RUN ? '🔍 DRY-RUN（不广播）' : '🚀 正式广播'}`);
console.log('部署地址:', OWNER);
console.log();

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitTx(txid, label) {
  for (let i = 0; i < 30; i++) {
    await sleep(3000);
    try {
      const info = await tronWeb.trx.getTransactionInfo(txid);
      if (info && info.id) {
        const energy = info.receipt?.energy_usage_total ?? 0;
        const fee = (info.fee || 0) / 1e6;
        console.log(`  ✅ ${label} | block #${info.blockNumber} | energy=${energy} | fee=${fee} TRX`);
        if (info.result === 'FAILED') throw new Error('交易执行失败');
        return info;
      }
    } catch (e) { /* 等待 */ }
  }
  throw new Error(label + ' 确认超时');
}

async function main() {
  // 检查余额
  const acc = await tronWeb.trx.getAccount(OWNER);
  const trx = (acc.balance || 0) / 1e6;
  console.log('TRX 余额:', trx.toLocaleString());
  const estCost = toWrite.length * 0.5;
  console.log(`预估成本: ~${estCost.toFixed(1)} TRX (${toWrite.length} × 0.5)`);
  if (!DRY_RUN && trx < estCost + 2) {
    console.log('❌ 余额不足，请先充值');
    process.exit(2);
  }
  console.log();

  const results = [];
  let success = 0, fail = 0;

  for (let i = 0; i < toWrite.length; i++) {
    const rec = toWrite[i];
    const idx = startIdx + i + 1;
    const refStr = rec.receipt;
    const refBytes = Buffer.from(refStr, 'utf8');
    if (refBytes.length > 32) {
      console.log(`  ❌ #${idx} ${refStr}: ref 超过 32 字节，跳过`);
      fail++;
      continue;
    }
    const ref = '0x' + Buffer.concat([refBytes, Buffer.alloc(32 - refBytes.length)]).toString('hex');

    // 构建 data 字段（完整 JSON）
    const data = JSON.stringify({
      name: rec.name,
      addr: rec.addr,
      amount: rec.amount,
      receipt: rec.receipt,
      txid: rec.txid,
      memo: rec.memo || '',
      ts: rec.ts,
    });

    if (DRY_RUN) {
      console.log(`  [DRY] #${idx} ${refStr} | data长度=${Buffer.byteLength(data)}字节`);
      console.log(`        ${data.slice(0, 120)}${data.length > 120 ? '...' : ''}`);
      results.push({ idx, receipt: refStr, txid: '(dry-run)', status: 'dry' });
      continue;
    }

    try {
      console.log(`  [${idx}/${toWrite.length}] ${refStr} ...`);
      const callTx = await tronWeb.transactionBuilder.triggerSmartContract(
        CONTRACT_ADDR, 'log(bytes32,string)', { feeLimit: 100_000_000 },
        [{ type: 'bytes32', value: ref }, { type: 'string', value: data }], OWNER
      );
      if (!callTx.result?.result) throw new Error('构建失败: ' + JSON.stringify(callTx));
      const signed = await tronWeb.trx.sign(callTx.transaction);
      const res = await tronWeb.trx.sendRawTransaction(signed);
      if (!res.result) throw new Error('广播失败: ' + JSON.stringify(res));
      console.log(`    txID: ${signed.txID}`);
      await waitTx(signed.txID, `#${idx} ${refStr}`);
      results.push({ idx, receipt: refStr, txid: signed.txID, status: 'ok' });
      success++;
      // 间隔 6 秒避免 nonce 冲突
      await sleep(6000);
    } catch (e) {
      console.log(`    ❌ 失败: ${e.message}`);
      results.push({ idx, receipt: refStr, txid: '', status: 'fail', error: e.message });
      fail++;
      await sleep(3000);
    }
  }

  console.log(`\n=== 完成: ${success} 成功, ${fail} 失败 ===`);
  const outFile = path.join(__dirname, `batch-log-${NET}-${Date.now()}.json`);
  fs.writeFileSync(outFile, JSON.stringify({ network: NET, contract: CONTRACT_ADDR, owner: OWNER, results, success, fail, timestamp: new Date().toISOString() }, null, 2));
  console.log('结果已保存:', outFile);

  if (IS_MAINNET && success > 0) {
    console.log(`\nTronScan 主网合约: https://tronscan.org/#/contract/${CONTRACT_ADDR}`);
    console.log('逐笔交易可查: https://tronscan.org/#/transaction/<txID>');
  }
}

main().catch(e => { console.error('\n❌', e.message); process.exit(1); });
