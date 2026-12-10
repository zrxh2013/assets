#!/usr/bin/env node
/**
 * 签名并广播「设置 TRON 链上账户名」交易。
 *
 * 用法（私钥经环境变量传入，脚本不落盘、不回显完整私钥）：
 *   NETWORK=mainnet \
 *   ACCOUNT_NAME='PTAH-NOARY(确权提存广播)' \
 *   OWNER_ADDRESS='T...' \
 *   PRIVATE_KEY='64位hex' \
 *   node scripts/sign-update-account.js
 *
 * 安全：不可逆操作。脚本会先核验私钥推导地址与目标地址一致，再查链上状态，确认无已有账户名后才广播。
 */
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

async function post(host, endpoint, body) {
  const res = await fetch(`${host}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    fail(`${endpoint} 返回非 JSON：HTTP ${res.status} ${text.slice(0, 300)}`);
  }
  if (!res.ok) fail(`${endpoint} HTTP ${res.status}：${JSON.stringify(data)}`);
  return data;
}

async function main() {
  const network = (process.env.NETWORK || 'mainnet').toLowerCase();
  const host = (process.env.FULL_HOST || HOSTS[network] || '').replace(/\/$/, '');
  const accountName = process.env.ACCOUNT_NAME || '';
  const ownerAddress = process.env.OWNER_ADDRESS || '';
  const privateKey = (process.env.PRIVATE_KEY || '').trim().toLowerCase();

  if (!host) fail('NETWORK 仅支持 mainnet / nile / private，或用 FULL_HOST 指定节点');
  if (!/^[0-9a-f]{64}$/.test(privateKey)) fail('PRIVATE_KEY 必须是 64 位 hex 字符串');
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(ownerAddress)) fail('OWNER_ADDRESS 不是有效 TRON 地址格式');
  if (!accountName) fail('请设置 ACCOUNT_NAME');
  if (accountName !== accountName.trim()) fail('账户名首尾不能含空白');
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(accountName)) fail('账户名不能含控制字符');

  const nameBytes = Buffer.from(accountName, 'utf8');
  if (nameBytes.length === 0 || nameBytes.length > 32) {
    fail(`账户名 UTF-8 需 1~32 字节，当前 ${nameBytes.length} 字节`);
  }

  console.log('=== 设置 TRON 链上账户名：签名并广播 ===');
  console.log('网络:', network, '| 节点:', host);
  console.log('目标地址:', ownerAddress);
  console.log('账户名:', accountName, `(${nameBytes.length}B)`);
  console.log('私钥(掩码):', maskKey(privateKey));

  // 1. 私钥 → 真实推导地址，与目标地址严格比对（禁止硬编码/伪造）
  console.log('\n=== 1. 核验私钥与地址匹配 ===');
  const tronWeb = new TronWeb({ fullHost: host, privateKey });
  let derived;
  try {
    derived = tronWeb.address.fromPrivateKey(privateKey);
  } catch (e) {
    fail(`私钥无法推导地址：${e.message}`);
  }
  console.log('私钥推导地址:', derived);
  if (derived !== ownerAddress) {
    fail(`私钥推导地址 (${derived}) 与目标地址 (${ownerAddress}) 不匹配，已停止，未广播`);
  }
  console.log('✅ 私钥与目标地址真实匹配');

  // 2. 主网预检：激活 / 无已有账户名 / 余额
  console.log('\n=== 2. 链上状态预检 ===');
  const acct = await post(host, '/wallet/getaccount', { address: ownerAddress, visible: false });
  if (!acct || Object.keys(acct).length === 0) fail('目标地址未在链上激活，不能设置账户名');
  if (acct.account_name) {
    const existing = Buffer.from(acct.account_name, 'hex').toString('utf8');
    fail(`该地址已有链上账户名「${existing}」，账户名通常只能设一次，已停止`);
  }
  const balanceTrx = (acct.balance || 0) / 1e6;
  console.log('✅ 地址已激活，尚无 account_name');
  console.log('TRX 余额:', balanceTrx);
  if (balanceTrx < 1) {
    console.warn('⚠️ 余额偏低：设置账户名消耗带宽，若免费带宽用尽会燃烧 TRX，余额不足将广播失败');
  }

  // 3. 构建新鲜交易 + txID 完整性校验
  console.log('\n=== 3. 构建新鲜交易 ===');
  // 用 visible:false 让节点返回 hex 地址，tronweb 6.x 的 txCheck 才能正确重算 raw_data_hex
  const ownerHex = tronWeb.address.toHex(ownerAddress);
  const tx = await post(host, '/wallet/updateaccount', {
    account_name: nameBytes.toString('hex'),
    owner_address: ownerHex,
    visible: false,
  });
  if (tx.Error || tx.error) fail(`节点拒绝构建：${JSON.stringify(tx)}`);
  const contract = tx.raw_data?.contract?.[0];
  if (contract?.type !== 'AccountUpdateContract') fail(`交易类型异常：${contract?.type}`);
  const calcId = crypto.createHash('sha256').update(Buffer.from(tx.raw_data_hex, 'hex')).digest('hex');
  if (calcId !== tx.txID) fail('txID 完整性校验失败，未签名');
  console.log('txID:', tx.txID);
  console.log('raw_data 字节数:', tx.raw_data_hex.length / 2);

  // 4. 签名
  console.log('\n=== 4. 签名 ===');
  const signed = await tronWeb.trx.sign(tx, privateKey);
  if (!signed.signature || signed.signature.length === 0) fail('签名失败：未产生 signature');
  console.log('✅ 已签名，签名数:', signed.signature.length, '(私钥掩码仍为', maskKey(privateKey) + ')');

  // 5. 广播
  console.log('\n=== 5. 广播 ===');
  const receipt = await tronWeb.trx.sendRawTransaction(signed);
  console.log('广播返回:', JSON.stringify(receipt));
  if (receipt && receipt.result === false) {
    fail(`广播被节点拒绝：code=${receipt.code} message=${receipt.message}`);
  }
  if (receipt && receipt.code && receipt.code !== '0' && !receipt.result) {
    fail(`广播返回错误码：${JSON.stringify(receipt)}`);
  }
  console.log('✅ 交易已广播');

  // 6. 回查确认真实上链
  console.log('\n=== 6. 等待确认并回查 account_name ===');
  const targetTxID = signed.txID || tx.txID;
  let confirmed = false;
  for (let i = 1; i <= 15; i++) {
    await sleep(6000);
    const a = await post(host, '/wallet/getaccount', { address: ownerAddress, visible: false });
    if (a.account_name) {
      const set = Buffer.from(a.account_name, 'hex').toString('utf8');
      console.log(`  [${i}/15] 链上 account_name = "${set}"`);
      if (set === accountName) {
        confirmed = true;
        console.log('\n✅✅ 账户名已成功写入主网，与预期完全一致！');
        break;
      }
      console.log('  ⚠️ 链上名称与预期不符，继续观察...');
    } else {
      console.log(`  [${i}/15] 尚未上链，继续等待...`);
    }
  }
  if (!confirmed) {
    fail(`超时未确认。请上 tronscan.org 查地址 ${ownerAddress} 或 txID ${targetTxID}`);
  }

  console.log('\n=== 完成 ===');
  console.log('地址:', ownerAddress);
  console.log('链上账户名:', accountName);
  console.log('txID:', targetTxID);
  console.log('可在 https://tronscan.org/#/address/' + ownerAddress + ' 查看');
}

main().catch((e) => fail(e.message || String(e)));
