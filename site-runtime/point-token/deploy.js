// USDT 积分合约部署脚本：读 TRON_KEY → 部署 PointToken → 输出地址/哈希 → 写入 tron.env
// 用法：TRON_KEY=<私钥> node deploy.js
const fs = require('fs');
const path = require('path');
const _m = require('tronweb');
const T = _m.TronWeb || _m.default || _m;

async function main() {
  const key = process.env.TRON_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(key)) { console.error('缺少 TRON_KEY（64 位 hex）'); process.exit(1); }
  const bytecode = fs.readFileSync(path.join(__dirname, 'bytecode.hex'), 'utf8').trim();
  const tw = new T({ fullHost: 'https://api.trongrid.io' });
  tw.setPrivateKey(key);
  const from = tw.defaultAddress.base58;
  console.log('部署方地址:', from);

  const acc = await tw.trx.getAccount(from);
  const bal = (acc.balance || 0) / 1e6;
  console.log('部署方 TRX:', bal);
  if (bal < 30) { console.error('TRX 不足 30，拒绝部署（预估成本 30~60）'); process.exit(1); }

  const tx = await tw.transactionBuilder.createSmartContract({
    abi: JSON.parse(fs.readFileSync(path.join(__dirname, 'abi.json'), 'utf8')),
    bytecode,
    name: 'PointToken',
    feeLimit: 500000000
  }, from);
  const signed = await tw.trx.sign(tx);
  const sent = await tw.trx.sendRawTransaction(signed);
  if (!sent.result || !sent.result.result) { console.error('广播失败:', JSON.stringify(sent).slice(0, 200)); process.exit(1); }
  console.log('广播成功 txid:', sent.txid);

  let addr = '';
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 3000));
    const info = await tw.trx.getTransactionInfo(sent.txid).catch(() => ({}));
    if (info && info.contract_address) {
      addr = T.address.fromHex(info.contract_address);
      console.log('合约地址:', addr);
      break;
    }
    if (info && info.receipt && info.receipt.result && info.receipt.result !== 'SUCCESS') {
      console.error('部署失败:', info.receipt.result); process.exit(1);
    }
  }
  if (!addr) { console.error('120 秒内未确认'); process.exit(1); }

  // 验证链上 name/symbol
  try {
    const meta = await tw.contract(['function name() view returns (string)', 'function symbol() view returns (string)'], addr);
    console.log('链上 name:', await meta.name().call());
    console.log('链上 symbol:', await meta.symbol().call());
  } catch (e) { console.log('链上标记读取跳过:', String(e.message).slice(0, 80)); }

  // 初始预铸 100 亿枚（10000000000 × 1e6）到发行方（owner），转账全关为构造默认
  try {
    const c = await tw.contract([
      'function mint(address to, uint256 amount)',
      'function transferOpen() view returns (bool)',
      'function totalSupply() view returns (uint256)'
    ], addr);
    const open = await c.transferOpen().call();
    console.log('转账开关初始状态:', open === true || String(open) === 'true' ? '开（异常！）' : '关（符合预期：全关，授权后方可转）');
    const txMint = await c.mint(from, '10000000000000000').send({ feeLimit: 100000000 });
    console.log('预铸 100 亿枚交易:', typeof txMint === 'string' ? txMint : JSON.stringify(txMint).slice(0, 80));
    const supply = await c.totalSupply().call();
    console.log('totalSupply:', String(supply), '（= 1e16 = 100 亿 × 1e6）');
  } catch (e) { console.error('预铸失败（可手动重试 mint）:', String(e.message).slice(0, 120)); }

  const envPath = path.join(__dirname, '..', 'tron.env');
  let env = '';
  try { env = fs.readFileSync(envPath, 'utf8'); } catch (e) { void e; }
  const line = 'POINT_CONTRACT=' + addr;
  env = env.split('\n').filter(l => !l.startsWith('POINT_CONTRACT=')).filter(Boolean).concat([line]).join('\n') + '\n';
  fs.writeFileSync(envPath, env, { mode: 0o600 });
  console.log('已写入 tron.env:', line);
}

main().catch(e => { console.error('错误:', e.message || e); process.exit(1); });
