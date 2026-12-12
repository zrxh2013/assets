// 逐条将 98 个会员资产写入主网 Logger 合约
// 用法:
//   node logger/batch-members.js --dry-run           # 预览不广播
//   node logger/batch-members.js                     # 正式写入全部
//   node logger/batch-members.js --start=1 --limit=5 # 只写第1~5条
//   node logger/batch-members.js --resume            # 跳过已写入的(按 progress 文件)

const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const PRIV_KEY = require('/workspace/private-chain/secrets/mainnet-wallet.json').privateKey;
const tronWeb = new TronWeb({
  fullHost: 'https://api.trongrid.io', fullNode: 'https://api.trongrid.io',
  solidityNode: 'https://api.trongrid.io', eventServer: 'https://api.trongrid.io',
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);
const CONTRACT = 'TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy';
const PROGRESS_FILE = path.join(__dirname, 'batch-members-progress.json');

const records = JSON.parse(fs.readFileSync(path.join(__dirname, '../dist/members-98-masked.json'), 'utf8'));
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const RESUME = args.includes('--resume');
const startIdx = Math.max(1, parseInt(args.find(a=>a.startsWith('--start='))?.split('=')[1] || '1')) - 1;
const limitN = parseInt(args.find(a=>a.startsWith('--limit='))?.split('=')[1] || '0') || records.length;
let toWrite = records.slice(startIdx, startIdx + limitN);

// 断点续传：过滤已写入
let progress = { done: {} };
if (fs.existsSync(PROGRESS_FILE)) progress = JSON.parse(fs.readFileSync(PROGRESS_FILE,'utf8'));
if (RESUME) {
  const before = toWrite.length;
  toWrite = toWrite.filter(r => !progress.done[r.index]);
  console.log(`断点续传: 跳过 ${before - toWrite.length} 条已写入`);
}

const sleep = ms => new Promise(r=>setTimeout(r,ms));

async function waitTx(txid) {
  for (let i=0;i<30;i++) {
    await sleep(3000);
    try {
      const info = await tronWeb.trx.getTransactionInfo(txid);
      if (info && info.id) return info;
    } catch(e){}
  }
  throw new Error('确认超时');
}

async function main() {
  console.log(`待写入: ${toWrite.length} 条 | 模式: ${DRY?'DRY-RUN':'正式广播'}`);
  const res = await tronWeb.trx.getAccountResources(OWNER);
  const energyAvail = (res.EnergyLimit||0)-(res.EnergyUsed||0);
  console.log('可用能量:', energyAvail.toLocaleString());
  console.log('预估需能量:', (toWrite.length*6500).toLocaleString());
  if (!DRY && energyAvail < toWrite.length*6500) {
    console.log('⚠️  能量可能不足，建议先租能量');
  }
  console.log();

  let ok=0, fail=0;
  for (const rec of toWrite) {
    const refStr = 'MEM-' + String(rec.index).padStart(4,'0');
    const refBytes = Buffer.from(refStr,'utf8');
    const ref = '0x'+Buffer.concat([refBytes,Buffer.alloc(32-refBytes.length)]).toString('hex');
    const data = JSON.stringify({
      type:'MEMBER_ASSET', index:rec.index, name:rec.name,
      phone:rec.phone, amount:rec.amount, addr:rec.addr,
      note:rec.note||'', src:'会员资产导出_20261212_074447',
      ts: Math.floor(Date.now()/1000),
    });

    if (DRY) {
      console.log(`[DRY] ${refStr} ${rec.name} ${rec.amount} | ${Buffer.byteLength(data)}B`);
      continue;
    }

    try {
      console.log(`[${rec.index}] ${rec.name} ${rec.amount} USDT ...`);
      const callTx = await tronWeb.transactionBuilder.triggerSmartContract(
        CONTRACT,'log(bytes32,string)',{feeLimit:100_000_000},
        [{type:'bytes32',value:ref},{type:'string',value:data}],OWNER);
      if (!callTx.result?.result) throw new Error('构建失败');
      const signed = await tronWeb.trx.sign(callTx.transaction);
      const r = await tronWeb.trx.sendRawTransaction(signed);
      if (!r.result) throw new Error('广播失败: '+JSON.stringify(r));
      const info = await waitTx(signed.txID);
      console.log(`  ✅ #${info.blockNumber} energy=${info.receipt?.energy_usage_total||0} tx=${signed.txID.slice(0,16)}...`);
      progress.done[rec.index] = { txid: signed.txID, block: info.blockNumber };
      fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress,null,2));
      ok++;
      await sleep(4000);
    } catch(e) {
      console.log(`  ❌ ${e.message}`);
      fail++;
      await sleep(3000);
    }
  }
  console.log(`\n完成: ${ok} 成功, ${fail} 失败`);
}
main().catch(e=>{console.error('❌',e.message);process.exit(1);});
