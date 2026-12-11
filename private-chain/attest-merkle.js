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

const tree = JSON.parse(fs.readFileSync('dist/sim-742-merkle-tree.json','utf8'));

const refStr = 'DOC-SIM-742-MERKLE';
const refBytes = Buffer.from(refStr, 'utf8');
const ref = '0x' + Buffer.concat([refBytes, Buffer.alloc(32 - refBytes.length)]).toString('hex');

const data = JSON.stringify({
  type: 'MERKLE_ROOT',
  doc: 'DOC-SIM-742-001',
  root: tree.root,
  leaf_count: tree.leaf_count,
  layers: tree.layers.length,
  leaf_canonical: tree.leaf_canonical,
  hash_method: tree.hash_method,
  source_sha256: tree.source_sha256,
  note: '742笔模拟交易默克尔根，任意单笔可用路径证明',
  attest_ts: Math.floor(Date.now()/1000),
});

console.log('ref:', refStr);
console.log('root:', tree.root);
console.log('data:', data);

async function main() {
  const callTx = await tronWeb.transactionBuilder.triggerSmartContract(
    CONTRACT, 'log(bytes32,string)', { feeLimit: 100_000_000 },
    [{ type: 'bytes32', value: ref }, { type: 'string', value: data }], OWNER
  );
  if (!callTx.result?.result) throw new Error('构建失败: ' + JSON.stringify(callTx));
  const signed = await tronWeb.trx.sign(callTx.transaction);
  const res = await tronWeb.trx.sendRawTransaction(signed);
  if (!res.result) throw new Error('广播失败: ' + JSON.stringify(res));
  console.log('txID:', signed.txID);

  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 3000));
    try {
      const info = await tronWeb.trx.getTransactionInfo(signed.txID);
      if (info && info.id) {
        console.log('✅ 已确认 | block #' + info.blockNumber + ' | energy=' + (info.receipt?.energy_usage_total||0));
        break;
      }
    } catch(e) {}
  }
  console.log('TronScan:', 'https://tronscan.org/#/transaction/' + signed.txID);
}
main().catch(e => { console.error('❌', e.message); process.exit(1); });
