#!/usr/bin/env node
// 编译 Logger.sol → Logger.abi.json + Logger.bin
const fs = require('fs');
const path = require('path');
const solc = require('solc');

const src = fs.readFileSync(path.join(__dirname, 'Logger.sol'), 'utf8');
const input = {
  language: 'Solidity',
  sources: { 'Logger.sol': { content: src } },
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
const contract = output.contracts['Logger.sol']['Logger'];
fs.writeFileSync(path.join(__dirname, 'Logger.abi.json'), JSON.stringify(contract.abi, null, 2));
fs.writeFileSync(path.join(__dirname, 'Logger.bin'), contract.evm.bytecode.object);
console.log('✅ 编译完成');
console.log('ABI 条目数:', contract.abi.length);
console.log('Bytecode:', contract.evm.bytecode.object.length / 2, '字节');
// 打印事件签名确认
const ev = contract.abi.find((x) => x.type === 'event');
const sig = `${ev.name}(${ev.inputs.map((i) => i.type).join(',')})`;
console.log('事件签名:', sig);
const { keccak256, toUtf8Bytes } = require('ethers');
console.log('topic0 (keccak256):', keccak256(toUtf8Bytes(sig)).replace(/^0x/, ''));
