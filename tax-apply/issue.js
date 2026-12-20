#!/usr/bin/env node
/**
 * 发行方上链脚本：把持币人申请记录写入主网 Logger 存证合约
 *
 * 依赖：Node 18+（内置 fetch）、ethers v6
 *   npm i ethers
 *
 * 用法：
 *   export TRON_KEY=<确权广播地址私钥，勿写入文件>
 *   node issue.js apply-xxxx.json                 # 预演（只模拟，不广播）
 *   node issue.js apply-xxxx.json --file 凭证.png  # 预演 + 校验凭证哈希是否一致
 *   node issue.js apply-xxxx.json --yes            # 真正广播
 *
 * 说明：ref = 申请人凭证的 SHA-256，data = 可读摘要，双锚定，便于事后核验。
 */
const fs = require('fs');
const crypto = require('crypto');

const HOST = 'https://api.trongrid.io';
const LOGGER_B58 = 'TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy';
const LOGGER_HEX = '4121dc2ee58b5bdf2c5df64394bb553fd7f89aa6d6';
const BROADCAST_B58 = 'TQQQcKC7Fq4gCxVGF3RH83o6bWcBmP6R2Z';
const BROADCAST_HEX = '419e55d98a3619eebf8558cecea11ea972b40da962';
const FEE_LIMIT = 5000000; // 5 TRX 上限，实际约 0.9

let ethers;
try { ethers = require('ethers'); } catch (e) {
  console.error('缺少依赖：请先执行  npm i ethers');
  process.exit(1);
}
const { SigningKey, keccak256, toUtf8Bytes } = ethers;

const rpc = async (path, body) => {
  const r = await fetch(HOST + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  return r.json();
};
const w = n => BigInt(n).toString(16).padStart(64, '0');

(async () => {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--'));
  const yes = args.includes('--yes');
  const fileIdx = args.indexOf('--file');
  const attach = fileIdx >= 0 ? args[fileIdx + 1] : null;

  if (!file) { console.error('用法: node issue.js <申请JSON> [--file 凭证文件] [--yes]'); process.exit(1); }
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));

  const sha = String(rec.sha256 || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) { console.error('申请记录里的 sha256 不是 64 位十六进制'); process.exit(1); }
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(rec.address || '')) { console.error('申请记录里的地址格式不正确'); process.exit(1); }

  if (attach) {
    const real = crypto.createHash('sha256').update(fs.readFileSync(attach)).digest('hex');
    if (real !== sha) { console.error('凭证哈希不一致！\n记录:', sha, '\n实际:', real); process.exit(1); }
    console.log('凭证哈希校验通过:', real);
  }

  const amountText = rec.amount === null || rec.amount === undefined ? '未填' : rec.amount + ' USDT';
  const data = [
    '确权申请存证',
    '地址 ' + rec.address,
    '数量 ' + amountText,
    '文件 ' + (rec.file || '-'),
    'SHA-256 ' + sha
  ].join(' | ');

  console.log('--- 待写入内容 ---');
  console.log('ref :', sha);
  console.log('data:', data);
  console.log('长度:', Buffer.byteLength(data, 'utf8'), '字节');

  // 模拟执行，确认合约不会 REVERT
  const dbuf = Buffer.from(data, 'utf8');
  const param = sha + w(64) + w(dbuf.length) + Buffer.concat([dbuf, Buffer.alloc((32 - (dbuf.length % 32)) % 32)]).toString('hex');
  const sel = keccak256(toUtf8Bytes('log(bytes32,string)')).slice(2, 10);
  const sim = await rpc('/wallet/triggerconstantcontract', {
    owner_address: BROADCAST_HEX, contract_address: LOGGER_HEX,
    function_selector: 'log(bytes32,string)', parameter: param, visible: false
  });
  if (!sim.result || !sim.result.result) { console.error('模拟失败，合约会 REVERT，已中止'); process.exit(1); }
  console.log('模拟通过，预计能量:', sim.energy_used, '（约', (sim.energy_used * 100 / 1e6).toFixed(4), 'TRX）');

  const acc = await rpc('/wallet/getaccount', { address: BROADCAST_HEX });
  const bal = (acc.balance || 0) / 1e6;
  console.log('广播地址:', BROADCAST_B58, '余额:', bal.toFixed(6), 'TRX');
  if (!acc.balance) { console.error('广播地址未激活或余额为 0，已中止'); process.exit(1); }
  if (acc.balance < 3000000) { console.error('余额不足 3 TRX，已中止'); process.exit(1); }

  if (!yes) {
    console.log('\n[预演] 未广播。确认无误后加 --yes 再执行一次。');
    return;
  }

  const key = process.env.TRON_KEY;
  if (!key) { console.error('缺少环境变量 TRON_KEY（广播地址私钥）'); process.exit(1); }
  const sk = new SigningKey('0x' + key.replace(/^0x/, ''));

  const b = await rpc('/wallet/triggersmartcontract', {
    owner_address: BROADCAST_HEX, contract_address: LOGGER_HEX,
    function_selector: 'log(bytes32,string)', parameter: param,
    fee_limit: FEE_LIMIT, call_value: 0, visible: false
  });
  const tx = b.transaction;
  if (!tx || !tx.txID) { console.error('构建失败:', JSON.stringify(b).slice(0, 300)); process.exit(1); }

  const sig = sk.sign(Buffer.from(tx.txID, 'hex'));
  const signature = sig.r.slice(2) + sig.s.slice(2) + (27 + sig.yParity).toString(16).padStart(2, '0');
  const res = await rpc('/wallet/broadcasttransaction', {
    visible: false, txID: tx.txID, raw_data: tx.raw_data, signature: [signature]
  });
  if (!res.result) { console.error('广播失败:', JSON.stringify(res)); process.exit(1); }
  console.log('已广播:', tx.txID);

  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 2500));
    const info = await rpc('/wallet/gettransactioninfobyid', { value: tx.txID });
    if (info && info.blockNumber) {
      const height = (await rpc('/wallet/getnowblock', {})).block_header.raw_data.number;
      const status = (info.receipt && info.receipt.result) || info.result || 'SUCCESS';
      const fee = (info.fee || 0) / 1e6;
      console.log('上链结果:', JSON.stringify({ status, block: info.blockNumber, height, fee }));
      if (status !== 'SUCCESS') process.exit(1);
      if (info.blockNumber > height) { console.error('区块号高于链高度，请复核'); process.exit(1); }
      const receipt = {
        type: 'PTAH-NOTARY-RECEIPT',
        address: rec.address,
        amount: rec.amount ?? null,
        file: rec.file || null,
        sha256: sha,
        txid: tx.txID,
        block: info.blockNumber,
        fee,
        explorer: 'https://tronscan.org/#/transaction/' + tx.txID
      };
      const out = file.replace(/\.json$/i, '') + '.receipt.json';
      fs.writeFileSync(out, JSON.stringify(receipt, null, 2));
      console.log('回执已写入:', out);
      console.log('核验链接:', receipt.explorer);
      return;
    }
  }
  console.error('等待确认超时，请用交易哈希自行查询');
  process.exit(1);
})();
