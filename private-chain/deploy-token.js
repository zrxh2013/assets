const { TronWeb } = require('tronweb');
const fs = require('fs');
const path = require('path');

const NETWORK = process.env.NETWORK || 'nile';
const HOST = NETWORK === 'mainnet' ? 'https://api.trongrid.io' : 'https://nile.trongrid.io';
const SCAN = NETWORK === 'mainnet' ? 'https://tronscan.org' : 'https://nile.tronscan.org';

const abi = JSON.parse(fs.readFileSync(path.join(__dirname, 'token', 'SettlementUSDT.abi'), 'utf8'));
const bytecode = fs.readFileSync(path.join(__dirname, 'token', 'SettlementUSDT.bin'), 'utf8');

const tw = new TronWeb({ fullHost: HOST, privateKey: process.env.PK });

const NAME = '（结算）USDT';
const SYMBOL = 'USDT★（确权广播）';
const INITIAL_SUPPLY = 1_000_000; // 100 万枚（测试量，可调）

(async () => {
  console.log(`网络: ${NETWORK} (${HOST})`);
  console.log('部署者:', tw.defaultAddress.base58);
  const acc = await tw.trx.getAccount(tw.defaultAddress.base58);
  console.log('余额:', ((acc.balance || 0) / 1e6).toFixed(6), 'TRX');

  console.log('\n部署合约中...');
  const instance = await tw.contract.deploy({
    abi,
    bytecode,
    feeLimit: 1_000_000_000, // 1000 TRX 上限
    callValue: 0,
    userFeePercentage: 100,
    originEnergyLimit: 10_000_000,
    parameters: [NAME, SYMBOL, INITIAL_SUPPLY],
    name: 'SettlementUSDT'
  });

  const cAddr = instance.address;
  const txid = instance.transactionHash;
  console.log('\n✅ 部署交易已广播');
  console.log('txID:', txid);
  console.log('🎉 合约地址:', cAddr);
  console.log('交易页:', `${SCAN}/#/transaction/${txid}`);
  console.log('合约页:', `${SCAN}/#/contract/${cAddr}`);

  // 等待确认
  await new Promise(r => setTimeout(r, 6000));
  const info = await tw.trx.getTransactionInfo(txid).catch(() => null);
  if (info) {
    console.log('确认状态:', (info.receipt && info.receipt.result) || '—', '| block:', info.blockNumber);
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
})().catch(e => {
  console.error('\n❌ 错误:', e.message);
  process.exit(1);
});
