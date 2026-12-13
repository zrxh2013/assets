const solc = require('solc');
const fs = require('fs');
const path = require('path');

const solPath = path.join(__dirname, 'token', 'SettlementUSDT.sol');
const source = fs.readFileSync(solPath, 'utf8');

const input = {
  language: 'Solidity',
  sources: { 'SettlementUSDT.sol': { content: source } },
  settings: {
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode'] } },
    optimizer: { enabled: true, runs: 200 }
  }
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));

if (output.errors) {
  for (const e of output.errors) {
    if (e.severity === 'error') { console.error('COMPILE ERROR:', e.message); process.exit(1); }
    console.warn('WARN:', e.message);
  }
}

const c = output.contracts['SettlementUSDT.sol']['SettlementUSDT'];
fs.writeFileSync(path.join(__dirname, 'token', 'SettlementUSDT.abi'), JSON.stringify(c.abi, null, 2));
fs.writeFileSync(path.join(__dirname, 'token', 'SettlementUSDT.bin'), c.evm.bytecode.object);
console.log('编译成功');
console.log('ABI 字段数:', c.abi.length);
console.log('Bytecode 长度:', c.evm.bytecode.object.length, 'hex chars =', c.evm.bytecode.object.length / 2, 'bytes');
