const fs=require('fs');
const {TronWeb}=require('tronweb');
const PRIV_KEY=require('/workspace/private-chain/secrets/mainnet-wallet.json').privateKey;
const tronWeb=new TronWeb({fullHost:'https://api.trongrid.io',fullNode:'https://api.trongrid.io',
  solidityNode:'https://api.trongrid.io',eventServer:'https://api.trongrid.io',privateKey:PRIV_KEY});
const OWNER=tronWeb.address.fromPrivateKey(PRIV_KEY);
const ABI=JSON.parse(fs.readFileSync('/workspace/private-chain/attestation/Attestation.abi.json','utf8'));
const BYTECODE=fs.readFileSync('/workspace/private-chain/attestation/Attestation.bin','utf8').trim();
async function main(){
  const unsigned=await tronWeb.transactionBuilder.createSmartContract({
    abi:ABI,bytecode:BYTECODE,feeLimit:1_000_000_000,callValue:0,
    userFeePercentage:100,originEnergyLimit:10_000_000},OWNER);
  const signed=await tronWeb.trx.sign(unsigned);
  const bytes=signed.raw_data_hex.length/2+64;
  console.log('部署交易带宽(net_usage)≈',bytes,'字节');
  console.log('当前可用带宽: 1276');
  console.log('缺口:',Math.max(0,bytes-1276),'字节 ≈',(Math.max(0,bytes-1276)*0.001).toFixed(2),'TRX');
}
main().catch(e=>console.error(e.message));
