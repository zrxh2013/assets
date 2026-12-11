#!/usr/bin/env node
// 编译 PTAH20.sol → PTAH20.abi.json + PTAH20.bin
const fs = require('fs');
const path = require('path');
const solc = require('solc');

const src = fs.readFileSync(path.join(__dirname, 'PTAH20.sol'), 'utf8');
const input = {
  language: 'Solidity',
  sources: { 'PTAH20.sol': { content: src } },
  settings: {
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    optimizer: { enabled: true, runs: 200 },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
let hasError = false;
if (output.errors) {
  for (const e of output.errors) {
    console.error(e.formattedMessage || e.message);
    if (e.severity === 'error') hasError = true;
  }
}
if (hasError) process.exit(1);

const contract = output.contracts['PTAH20.sol']['PTAH20'];
fs.writeFileSync(path.join(__dirname, 'PTAH20.abi.json'), JSON.stringify(contract.abi, null, 2));
fs.writeFileSync(path.join(__dirname, 'PTAH20.bin'), contract.evm.bytecode.object);

console.log('✅ 编译完成');
console.log('ABI 条目数:', contract.abi.length);
console.log('Bytecode:', contract.evm.bytecode.object.length / 2, '字节');
