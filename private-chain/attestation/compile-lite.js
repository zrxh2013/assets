const fs=require('fs'),solc=require('solc');
const src=fs.readFileSync('/tmp/AttestationLite.sol','utf8');
const input={language:'Solidity',sources:{'A.sol':{content:src}},settings:{outputSelection:{'*':{'*':['abi','evm.bytecode']}}}};
const out=JSON.parse(solc.compile(JSON.stringify(input)));
const c=out.contracts['A.sol'].AttestationLite;
fs.writeFileSync(__dirname+'/AttestationLite.abi.json',JSON.stringify(c.abi));
fs.writeFileSync(__dirname+'/AttestationLite.bin',c.evm.bytecode.object);
console.log('精简版 bytecode:',c.evm.bytecode.object.length/2,'字节');
