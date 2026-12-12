const fs=require('fs'),solc=require('solc');
const src=fs.readFileSync(__dirname+'/Attestation.sol','utf8');
const input={language:'Solidity',sources:{'Attestation.sol':{content:src}},
  settings:{outputSelection:{'*':{'*':['abi','evm.bytecode']}}}};
const out=JSON.parse(solc.compile(JSON.stringify(input)));
if(out.errors)out.errors.forEach(e=>console.log(e.formattedMessage));
const c=out.contracts['Attestation.sol'].Attestation;
fs.writeFileSync(__dirname+'/Attestation.abi.json',JSON.stringify(c.abi,null,2));
fs.writeFileSync(__dirname+'/Attestation.bin',c.evm.bytecode.object);
console.log('bytecode 大小:',c.evm.bytecode.object.length/2,'字节');
console.log('ABI:',JSON.stringify(c.abi));
