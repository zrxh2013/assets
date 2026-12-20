#!/usr/bin/env node
// 转账申请单 · 签名核验脚本（只读核验，不发起任何链上交易）
// 用法：node verify.js 申请单.json
const fs = require('fs');
const { TronWeb } = require('tronweb');

const file = process.argv[2];
if (!file) {
  console.error('用法：node verify.js 申请单.json');
  process.exit(1);
}

(async () => {
  const app = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tw = new TronWeb({ fullHost: 'https://api.trongrid.io' });
  const problems = [];
  const ok = [];

  // 1) 字段完整性
  for (const k of ['applicant', 'to', 'amount', 'message', 'signature']) {
    if (!app[k]) problems.push('缺少字段：' + k);
  }
  if (problems.length) return report(app, ok, problems);

  // 2) 地址格式
  for (const [k, v] of [['applicant', app.applicant], ['to', app.to]]) {
    if (tw.isAddress(v)) ok.push(`${k} 地址格式正确：${v}`);
    else problems.push(`${k} 地址格式非法：${v}`);
  }

  // 3) 金额
  const amt = Number(app.amount);
  if (amt > 0) ok.push('金额有效：' + amt + ' USDT');
  else problems.push('金额必须大于 0');

  // 4) 申请内容一致性（防止签名内容与被篡改的字段不符）
  const mustContain = [
    ['申请人地址', app.applicant],
    ['目标地址', app.to],
    ['金额', String(app.amount)],
    ['申请编号', app.applyId || ''],
  ];
  for (const [label, val] of mustContain) {
    if (val && !app.message.includes(val)) problems.push(`签名内容中的「${label}」与申请单字段不一致`);
  }
  if (!problems.length) ok.push('签名内容与申请单字段一致');

  // 5) 有效期
  if (app.deadline) {
    const exp = new Date(app.deadline + 'T23:59:59Z');
    if (Date.now() > exp.getTime()) problems.push('申请已过期：' + app.deadline);
    else ok.push('在有效期内：' + app.deadline);
  }

  // 6) 签名核验（核心：证明申请人确实是该地址私钥持有者）
  // TronWeb 的 signMessage/verifyMessage 需要 hex 编码的消息
  const hexMessage = Buffer.from(app.message, 'utf8').toString('hex');
  try {
    const valid = await tw.trx.verifyMessage(hexMessage, app.signature, app.applicant);
    if (valid === true) ok.push('签名有效，确为申请人地址本人签署');
    else problems.push('签名无效（与申请人地址不匹配，疑似冒名申请）');
  } catch (e) {
    problems.push('签名核验未通过：' + String(e.message || e).slice(0, 80));
  }

  report(app, ok, problems);
})().catch(e => { console.error('核验失败：', e.message); process.exit(1); });

function report(app, ok, problems) {
  console.log('========== 申请单核验结果 ==========');
  console.log('申请编号：', app.applyId || '(无)');
  console.log('申请人  ：', app.applicant);
  console.log('目标地址：', app.to);
  console.log('金额    ：', app.amount, 'USDT');
  console.log('用途    ：', app.memo || '(无)');
  console.log('-----------------------------------');
  ok.forEach(s => console.log('  ✅ ' + s));
  problems.forEach(s => console.log('  ❌ ' + s));
  console.log('-----------------------------------');
  const pass = problems.length === 0;
  console.log(pass ? '结论：✅ 核验通过，可由发行方执行划转' : '结论：❌ 核验未通过，禁止执行');
  console.log('RESULT ' + JSON.stringify({
    applyId: app.applyId, applicant: app.applicant, to: app.to, amount: app.amount,
    pass, problems,
  }));
  process.exitCode = pass ? 0 : 2;
}
