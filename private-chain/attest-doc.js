const fs = require('fs');
const path = require('path');
const { TronWeb } = require('tronweb');

const PRIV_KEY = require(path.join('/workspace/private-chain/secrets/mainnet-wallet.json')).privateKey;
const tronWeb = new TronWeb({
  fullHost: 'https://api.trongrid.io',
  fullNode: 'https://api.trongrid.io',
  solidityNode: 'https://api.trongrid.io',
  eventServer: 'https://api.trongrid.io',
  privateKey: PRIV_KEY,
});
const OWNER = tronWeb.address.fromPrivateKey(PRIV_KEY);
const CONTRACT = 'TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy';

const refStr = 'DOC-SIM-742-001';
const refBytes = Buffer.from(refStr, 'utf8');
const ref = '0x' + Buffer.concat([refBytes, Buffer.alloc(32 - refBytes.length)]).toString('hex');

const data = JSON.stringify({
  type: 'DOCUMENT_ATTESTATION',
  filename: '模拟广播演练_742笔交易哈希-1.pdf',
  sha256: '0551eca5a88c2252a32dc988615506473661579100928879e252563657d4a250',
  size_bytes: 98914,
  pages: 24,
  tx_count: 742,
  note: '模拟广播演练演示样本数据，非波场链上真实交易',
  receiver: 'TD5SRgFJoNqxM9zzPrgUZCDbP8JcMWuiB9',
  start_block: 68902143,
  energy_total: 19292,
  doc_ts: 1797031871785,
  attest_ts: Math.floor(Date.now()/1000),
});

console.log('ref:', refStr);
console.log('data:', data);
console.log('data 长度:', Buffer.byteLength(data), '字节');

async function main() {
  const res = await tronWeb.trx.getAccountResources(OWNER);
  console.log('可用能量:', (res.EnergyLimit||0) - (res.EnergyUsed||0));

  const callTx = await tronWeb.transactionBuilder.triggerSmartContract(
    CONTRACT, 'log(bytes32,string)', { feeLimit: 100_000_000 },
    [{ type: 'bytes32', value: ref }, { type: 'string', value: data }], OWNER
  );
  if (!callTx.result?.result) throw new Error('构建失败: ' + JSON.stringify(callTx));
  const signed = await tronWeb.trx.sign(callTx.transaction);
  const res2 = await tronWeb.trx.sendRawTransaction(signed);
  if (!res2.result) throw new Error('广播失败: ' + JSON.stringify(res2));
  console.log('txID:', signed.txID);

  // 等确认
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 3000));
    try {
      const info = await tronWeb.trx.getTransactionInfo(signed.txID);
      if (info && info.id) {
        console.log('✅ 已确认 | block #' + info.blockNumber + ' | energy=' + (info.receipt?.energy_usage_total||0));
        console.log('result:', info.receipt?.result || 'SUCCESS');
        break;
      }
    } catch(e) {}
  }

  console.log('\nTronScan:', 'https://tronscan.org/#/transaction/' + signed.txID);
}
main().catch(e => { console.error('❌', e.message); process.exit(1); });
