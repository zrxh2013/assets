#!/usr/bin/env node
/**
 * 发送 TRON AccountUpdateContract（设置/修改链上账户名）
 * 用法:
 *   NETWORK=nile|mainnet NAME='账户名' PK='私钥' node send-update-account.js
 * 说明:
 *   - 不转账任何资产，只消耗带宽（免费额度 600 字节/天，单次约 280 字节）
 *   - 账户名 1~32 字节 UTF-8，全网唯一
 */
const { TronWeb } = require('tronweb');

const HOSTS = { mainnet: 'https://api.trongrid.io', nile: 'https://nile.trongrid.io' };

(async () => {
  const network = (process.env.NETWORK || 'nile').toLowerCase();
  const host = HOSTS[network];
  const NAME = process.env.NAME || '';
  const PK = process.env.PK || '';

  if (!host) throw new Error('NETWORK 只支持 nile / mainnet');
  if (!/^[0-9a-fA-F]{64}$/.test(PK)) throw new Error('PK 需为 64 位 hex 私钥');
  const nameBytes = Buffer.from(NAME, 'utf8');
  if (nameBytes.length === 0 || nameBytes.length > 32) {
    throw new Error(`账户名需 1~32 字节，当前 ${nameBytes.length} 字节`);
  }

  const tronWeb = new TronWeb({ fullHost: host, privateKey: PK });
  const owner = tronWeb.defaultAddress.base58;
  console.log('网络:', network);
  console.log('地址:', owner);
  console.log('账户名:', NAME, `(${nameBytes.length} 字节)`);

  // 1. 查状态
  const acc = await fetch(host + '/wallet/getaccount', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: owner, visible: true }),
  }).then(r => r.json());
  if (!acc || !acc.address) throw new Error('地址未激活，先转入少量 TRX');
  console.log('TRX 余额:', (acc.balance || 0) / 1e6);
  console.log('今日免费带宽已用:', acc.free_net_usage || 0, '/ 600 字节');

  // 2. 构建
  const tx = await tronWeb.transactionBuilder.updateAccount(NAME, owner);
  console.log('交易类型:', tx.raw_data.contract[0].type);
  console.log('txID:', tx.txID);

  // 3. 签名 + 广播
  const signed = await tronWeb.trx.sign(tx);
  console.log('签名数:', signed.signature.length);
  const res = await tronWeb.trx.sendRawTransaction(signed);
  if (res.result !== true) throw new Error('广播失败: ' + JSON.stringify(res));
  console.log('已广播:', res.txid);

  // 4. 等确认
  for (let i = 1; i <= 20; i++) {
    await new Promise(s => setTimeout(s, 3000));
    const info = await tronWeb.trx.getTransactionInfo(tx.txID);
    if (info && info.id) {
      console.log(`✅ 上链 | 区块 #${info.blockNumber} | 带宽 ${info.receipt?.net_usage || 0} 字节 | 燃烧 ${(info.fee || 0) / 1e6} TRX | 结果 ${info.receipt?.result}`);
      const after = await fetch(host + '/wallet/getaccount', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: owner, visible: true }),
      }).then(r => r.json());
      console.log('链上账户名现为:', after.account_name || '(空)');
      return;
    }
    process.stdout.write(`  等待确认 [${i}/20]...\r`);
  }
  throw new Error('确认超时，稍后自己查 txID: ' + tx.txID);
})().catch(e => { console.error('❌', e.message); process.exit(1); });
