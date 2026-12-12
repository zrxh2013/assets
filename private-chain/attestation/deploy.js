const fs=require('fs');
const {TronWeb}=require('tronweb');
const PRIV_KEY=require('/workspace/private-chain/secrets/mainnet-wallet.json').privateKey;
const tronWeb=new TronWeb({fullHost:'https://api.trongrid.io',fullNode:'https://api.trongrid.io',
  solidityNode:'https://api.trongrid.io',eventServer:'https://api.trongrid.io',privateKey:PRIV_KEY});
const OWNER=tronWeb.address.fromPrivateKey(PRIV_KEY);
const ABI=JSON.parse(fs.readFileSync(__dirname+'/Attestation.abi.json','utf8'));
const BYTECODE=fs.readFileSync(__dirname+'/Attestation.bin','utf8').trim();

async function main(){
  const res=await tronWeb.trx.getAccountResources(OWNER);
  console.log('可用能量:',(res.EnergyLimit||0)-(res.EnergyUsed||0));
  console.log('可用带宽:',(res.NetLimit||0)-(res.NetUsed||0)+(res.freeNetLimit||0)-(res.freeNetUsed||0));
  const unsigned=await tronWeb.transactionBuilder.createSmartContract({
    abi:ABI,bytecode:BYTECODE,feeLimit:1_000_000_000,callValue:0,
    userFeePercentage:100,originEnergyLimit:10_000_000},OWNER);
  const signed=await tronWeb.trx.sign(unsigned);
  const r=await tronWeb.trx.sendRawTransaction(signed);
  if(!r.result){console.log('❌ 广播失败:',r.code||r, r.message?Buffer.from(r.message,'hex').toString():'');process.exit(1);}
  console.log('部署 txID:',signed.txID);
  for(let i=0;i<30;i++){
    await new Promise(r=>setTimeout(r,3000));
    try{
      const info=await tronWeb.trx.getTransactionInfo(signed.txID);
      if(info&&info.id){
        const addr=tronWeb.address.fromHex(info.contract_address);
        console.log('✅ 合约地址:',addr,'| block #'+info.blockNumber,'| energy='+(info.receipt?.energy_usage_total||0),'| net='+info.receipt?.net_usage);
        fs.writeFileSync(__dirname+'/deployment.json',JSON.stringify({contract:addr,txid:signed.txID,block:info.blockNumber},null,2));
        console.log('TronScan: https://tronscan.org/#/contract/'+addr);
        return;
      }
    }catch(e){}
  }
  console.log('确认超时');
}
main().catch(e=>{console.error('❌',e.message);process.exit(1);});
