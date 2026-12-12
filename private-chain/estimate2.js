const fs=require('fs');
const {TronWeb}=require('tronweb');
const PRIV_KEY=require('/workspace/private-chain/secrets/mainnet-wallet.json').privateKey;
const tronWeb=new TronWeb({fullHost:'https://api.trongrid.io',fullNode:'https://api.trongrid.io',
  solidityNode:'https://api.trongrid.io',eventServer:'https://api.trongrid.io',privateKey:PRIV_KEY});
const OWNER=tronWeb.address.fromPrivateKey(PRIV_KEY);
const fullAbi=JSON.parse(fs.readFileSync(__dirname+'/attestation/Attestation.abi.json','utf8'));
const BYTECODE=fs.readFileSync(__dirname+'/attestation/Attestation.bin','utf8').trim();

async function measure(abi,label){
  const unsigned=await tronWeb.transactionBuilder.createSmartContract({
    abi:abi,bytecode:BYTECODE,feeLimit:1_000_000_000,callValue:0,
    userFeePercentage:100,originEnergyLimit:10_000_000},OWNER);
  const signed=await tronWeb.trx.sign(unsigned);
  const bytes=signed.raw_data_hex.length/2+64;
  console.log(label+':',bytes,'字节');
  return bytes;
}
async function main(){
  await measure(fullAbi,'完整 ABI');
  // 精简：去掉 owner view 函数
  const lean=fullAbi.filter(e=>e.name!=='owner');
  await measure(lean,'精简 ABI(去 owner)');
  // 再精简：只保留 attest + Attest event + constructor
  const min=fullAbi.filter(e=>e.type==='constructor'||e.name==='attest'||e.name==='Attest');
  await measure(min,'最小 ABI');
}
main().catch(e=>console.error(e.message));
