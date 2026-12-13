const { TronWeb } = require('tronweb');
const fs = require('fs');
const path = require('path');

const NETWORK = process.env.NETWORK || 'nile';
const HOST = NETWORK === 'mainnet' ? 'https://api.trongrid.io' : 'https://nile.trongrid.io';
const SCAN = NETWORK === 'mainnet' ? 'https://tronscan.org' : 'https://nile.tronscan.org';
const DRY = process.env.DRY === '1'; // 只估算不广播

const abi = JSON.parse(fs.readFileSync(path.join(__dirname, 'token', 'SettlementUSDT.abi'), 'utf8'));
const bytecode = fs.readFileSync(path.join(__dirname, 'token', 'SettlementUSDT.bin'), 'utf8');

const tw = new TronWeb({ fullHost: HOST, privateKey: process.env.PK });

const NAME = process.env.TOKEN_NAME || 'PTAH结 USDT';
const SYMBOL = process.env.TOKEN_SYMBOL || 'USDT-确权公正';
const INITIAL_SUPPLY = Number(process.env.SUPPLY || 1_000_000); // 测试量 100 万枚

async function estimateEnergy(tx) {
  const res = await fetch(`${HOST}/wallet/estimateenergy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(tx)
  }).then(r => r.json());
  return res;
}

(async () => {
  console.log(`网络: ${NETWORK} (${HOST})`);
  console.log('部署者:', tw.defaultAddress.base58);
  const acc = await tw.trx.getAccount(tw.defaultAddress.base58);
  const balanceTrx = (acc.balance || 0) / 1e6;
  console.log('余额:', balanceTrx.toFixed(6), 'TRX');
  console.log('代币名称:', NAME, '| 符号:', SYMBOL, '| 初始供应:', INITIAL_SUPPLY);

  // 构造未签名部署交易（不消耗手续费）
  console.log('\n构造部署交易...');
  const tx = await tw.transactionBuilder.createSmartContract({
    abi: JSON.stringify(abi),
    bytecode,
    feeLimit: 5_000_000_000, // 5000 TRX 上限
    callValue: 0,
    userFeePercentage: 100,
    originEnergyLimit: 10_000_000,
    parameters: [NAME, SYMBOL, INITIAL_SUPPLY],
    name: 'SettlementUSDT'
  }, tw.defaultAddress.base58);

  const contractAddrHex = tx.contract_address;
  const contractAddr = contractAddrHex ? tw.address.fromHex(contractAddrHex) : '(待确认)';
  console.log('预生成合约地址:', contractAddr);

  // 估算能量
  const est = await estimateEnergy(tx).catch(e => ({ error: e.message }));
  console.log('能量估算:', JSON.stringify(est));
  if (est.energy_required) {
    const needTrx = est.energy_required / 10_000; // 约 1TRX=10000 energy
    console.log(`约需能量 ${est.energy_required} ≈ ${needTrx.toFixed(2)} TRX（若无冻结资源，按 burn 估算）`);
    if (balanceTrx < needTrx) {
      console.log(`\n⚠️ 余额不足：需要约 ${needTrx.toFixed(2)} TRX，当前仅 ${balanceTrx.toFixed(6)} TRX`);
      console.log('请先到 Nile 水龙头领取测试 TRX，或冻结获取能量后重试。');
      if (!DRY) process.exit(2);
    }
  }

  if (DRY) {
    console.log('\n[DRY-RUN] 仅估算，未广播。去掉 DRY=1 正式部署。');
    return;
  }

  console.log('\n签名并广播...');
  const signed = await tw.trx.sign(tx);
  const result = await tw.trx.sendRawTransaction(signed);
  console.log('广播结果:', JSON.stringify(result, null, 2));

  const txid = result.txid || tx.txID;
  console.log('\n✅ 部署交易已广播');
  console.log('txID:', txid);
  console.log('交易页:', `${SCAN}/#/transaction/${txid}`);

  await new Promise(r => setTimeout(r, 8000));
  const info = await tw.trx.getTransactionInfo(txid).catch(() => null);
  if (info) {
    console.log('确认状态:', (info.receipt && info.receipt.result) || '—', '| block:', info.blockNumber, '| fee:', info.fee);
    const cAddr = contractAddrHex ? tw.address.fromHex(contractAddrHex) : null;
    if (cAddr) {
      console.log('🎉 合约地址:', cAddr);
      console.log('合约页:', `${SCAN}/#/contract/${cAddr}`);
      try {
        const c = await tw.contract.at(cAddr);
        const n = await c.name().call();
        const s = await c.symbol().call();
        const d = await c.decimals().call();
        const ts = await c.totalSupply().call();
        console.log('链上验证 -> name:', n, '| symbol:', s, '| decimals:', d, '| totalSupply:', ts.toString());
      } catch (e) {
        console.log('链上验证读取失败（可能未确认）:', e.message);
      }
    }
  } else {
    console.log('交易信息暂未就绪，稍后可在浏览器查看。');
  }
})().catch(e => {
  console.error('\n❌ 错误:', e.message);
  process.exit(1);
});
