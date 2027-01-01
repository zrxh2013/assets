// 本地离线签名工具（不联网）：node sign.js <unsigned.json> <signed.json> | node sign.js --info
// 私钥仅从 point-token/tron.env 读取
const fs = require('fs');
const path = require('path');
const _m = require('tronweb');
const T = _m.TronWeb || _m.default || _m;

function loadKey() {
  const env = fs.readFileSync(path.join(__dirname, 'tron.env'), 'utf8');
  const m = env.match(/^TRON_KEY=(\S+)/m);
  if (!m) throw new Error('tron.env 缺少 TRON_KEY');
  return m[1];
}

async function main() {
  const tw = new T({ fullHost: 'https://api.trongrid.io' });
  tw.setPrivateKey(loadKey());
  if (process.argv[2] === '--info') {
    console.log('base58:', tw.defaultAddress.base58);
    console.log('hex:', tw.address.toHex(tw.defaultAddress.base58));
    return;
  }
  const [src, dst] = process.argv.slice(2);
  if (!src || !dst) { console.error('用法: node sign.js <unsigned.json> <signed.json> | node sign.js --info'); process.exit(1); }
  const tx = JSON.parse(fs.readFileSync(src, 'utf8'));
  const signed = await tw.trx.sign(tx);
  fs.writeFileSync(dst, JSON.stringify(signed));
  console.log('签名完成 txid:', signed.txID);
}

main().catch(e => { console.error('签名失败:', e.message || e); process.exit(1); });
