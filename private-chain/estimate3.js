const fs=require('fs');
const {TronWeb}=require('tronweb');
const PRIV_KEY=require('/workspace/private-chain/secrets/mainnet-wallet.json').privateKey;
const tronWeb=new TronWeb({fullHost:'https://api.trongrid.io',fullNode:'https://api.trongrid.io',solidityNode:'https://api.trongrid.io',eventServer:'https://api.trongrid.io',privateKey:PRIV_KEY});
const OWNER=tronWeb.address.fromPrivateKey(PRIV_KEY);
const abi=JSON.parse(fs.readFileSync(__dirname+'/attestation/AttestationLite.abi.json','utf8'));
const bc=fs.readFileSync(__dirname+'/attestation/AttestationLite.bin','utf8').trim();
async function main(){
  const unsigned=await tronWeb.transactionBuilder.createSmartContract({abi:abi,bytecode:bc,feeLimit:1_000_000_000,callValue:0,userFeePercentage:100,originEnergyLimit:10_000_000},OWNER);
  const signed=await tronWeb.trx.sign(unsigned);
  console.log('精简合约部署带宽:',signed.raw_data_hex.length/2+64,'字节 (当前可用 1310)');
}
main().catch(e=>console.error(e.message));
