#!/usr/bin/env node
/**
 * 生成 TRON 设置链上账户名的待签名交易（不签名、不广播、不需要私钥）。
 *
 * 用法：
 *   NETWORK=mainnet \
 *   ACCOUNT_NAME='YourAccountName' \
 *   OWNER_ADDRESS='T...' \
 *   node scripts/build-update-account.js
 *
 * 可选：
 *   OUTPUT=/path/to/unsigned.json   自定义输出路径
 *   FULL_HOST=https://api.trongrid.io  自定义节点（覆盖 NETWORK）
 *
 * 输出 JSON 中的 unsignedTransaction 可交给 TronWeb 签名：
 *   const signed = await tronWeb.trx.sign(unsignedTransaction, privateKey);
 *   const receipt = await tronWeb.trx.sendRawTransaction(signed);
 *
 * 注意：TRON 账户名全网唯一，且通常只能设置一次。广播前务必核对名称和地址。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HOSTS = {
  mainnet: 'https://api.trongrid.io',
  nile: 'https://nile.trongrid.io',
  private: 'http://127.0.0.1:18090',
};

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

async function post(host, endpoint, body) {
  const response = await fetch(`${host}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    fail(`${endpoint} 返回非 JSON：HTTP ${response.status} ${text.slice(0, 300)}`);
  }
  if (!response.ok) {
    fail(`${endpoint} HTTP ${response.status}：${JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  const network = (process.env.NETWORK || 'mainnet').toLowerCase();
  const host = (process.env.FULL_HOST || HOSTS[network] || '').replace(/\/$/, '');
  const accountName = process.env.ACCOUNT_NAME || '';
  const ownerAddress = process.env.OWNER_ADDRESS || '';

  if (!host) fail('NETWORK 仅支持 mainnet / nile / private，或用 FULL_HOST 指定节点');
  if (!accountName) fail('请设置 ACCOUNT_NAME');
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(ownerAddress)) {
    fail('OWNER_ADDRESS 不是有效的 TRON Base58 地址格式');
  }
  if (accountName !== accountName.trim()) fail('账户名首尾不能包含空白字符');
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(accountName)) fail('账户名不能包含控制字符');

  const nameBytes = Buffer.from(accountName, 'utf8');
  if (nameBytes.length === 0 || nameBytes.length > 32) {
    fail(`账户名 UTF-8 编码需为 1～32 字节，当前为 ${nameBytes.length} 字节`);
  }

  console.log('=== 设置 TRON 链上账户名：构建待签名交易 ===');
  console.log('网络:', network);
  console.log('节点:', host);
  console.log('地址:', ownerAddress);
  console.log('账户名:', accountName);
  console.log('名称字节数:', nameBytes.length);

  console.log('\n=== 1. 预检地址状态 ===');
  const account = await post(host, '/wallet/getaccount', {
    address: ownerAddress,
    visible: true,
  });
  if (!account || Object.keys(account).length === 0) {
    fail('目标地址尚未在链上激活，不能设置账户名');
  }
  if (account.account_name) {
    const existing = Buffer.from(account.account_name, 'hex').toString('utf8');
    fail(`该地址已有链上账户名“${existing}”，已停止，避免重复设置`);
  }
  console.log('✅ 地址已激活，且尚未设置 account_name');

  console.log('\n=== 2. 构建 AccountUpdateContract ===');
  const unsignedTransaction = await post(host, '/wallet/updateaccount', {
    account_name: nameBytes.toString('hex'),
    owner_address: ownerAddress,
    visible: true,
  });
  if (unsignedTransaction.Error || unsignedTransaction.error) {
    fail(`节点拒绝构建：${JSON.stringify(unsignedTransaction)}`);
  }
  if (!unsignedTransaction.raw_data_hex || !unsignedTransaction.raw_data) {
    fail(`节点未返回完整交易：${JSON.stringify(unsignedTransaction)}`);
  }

  const contract = unsignedTransaction.raw_data.contract?.[0];
  if (contract?.type !== 'AccountUpdateContract') {
    fail(`交易类型异常：${contract?.type || '未知'}`);
  }

  const calculatedTxID = crypto
    .createHash('sha256')
    .update(Buffer.from(unsignedTransaction.raw_data_hex, 'hex'))
    .digest('hex');
  if (calculatedTxID !== unsignedTransaction.txID) {
    fail('txID 完整性校验失败，未保存');
  }

  const output = {
    schema: 'tron-unsigned-update-account-v1',
    network,
    fullHost: host,
    ownerAddress,
    accountName,
    accountNameHex: nameBytes.toString('hex'),
    createdAt: new Date().toISOString(),
    broadcasted: false,
    warning: '账户名全网唯一且通常只能设置一次。签名广播前请再次核对名称、地址和网络。',
    unsignedTransaction,
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = process.env.OUTPUT || path.join(
    __dirname,
    '..',
    'out',
    `update-account-${network}-${ownerAddress.slice(0, 8)}-${stamp}.json`,
  );
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2));

  console.log('✅ 交易构建成功，未签名、未广播');
  console.log('txID:', unsignedTransaction.txID);
  console.log('交易类型:', contract.type);
  console.log('raw_data 字节数:', unsignedTransaction.raw_data_hex.length / 2);
  console.log('输出文件:', outputPath);
  console.log('\n下一步：使用持有该地址私钥的钱包或 TronWeb 对 unsignedTransaction 签名，再广播。');
}

main().catch((error) => fail(error.message));
