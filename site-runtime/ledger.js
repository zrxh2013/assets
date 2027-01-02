// USDT 积分系统：兑换监听入账 + 积分代币自动空投（风控+重试队列）+ 绑定/对账 API
// 私钥仅经环境变量 TRON_KEY 使用；HTTP 全部走 node 原生 https；签名用 tronweb 本地能力
const https = require('https');
const fs = require('fs');
const path = require('path');

const STATIC_DATA = path.join(__dirname, 'data');                    // 随包分发的静态映射
const RUNTIME_DIR = process.env.LEDGER_DATA_DIR || '/tmp/ledger-data'; // 运行时账本（部署不触碰；丢失后从链上重放自愈）
const MAP_FILE = path.join(STATIC_DATA, 'redeem-addresses.json');
const PAID_REG_FILE = path.join(STATIC_DATA, 'paid-registry.json');
const DB_FILE = path.join(RUNTIME_DIR, 'ledger.json');
const BIND_FILE = path.join(RUNTIME_DIR, 'bindings.json');
const REFUND_FILE = path.join(RUNTIME_DIR, 'refunds.json');
const REFUND_PKG_FILE = path.join(STATIC_DATA, 'refunds.json');   // 随包分发：跨部署兜底恢复
const REFUND_ADMIN_FILE = path.join(STATIC_DATA, 'refund-admin.json'); // 人工审核管理密码

const CONTRACT = 'TUfrSxMdGiipE8yM7JMfXsNfdSPdQ8JjYM';            // 确权结算代币（监听对象）
const POINT_CONTRACT = process.env.POINT_CONTRACT || '';           // 积分代币合约（部署后配置）
const OWNER = (process.env.TRON_KEY || '');                        // 私钥（仅环境变量）
const POLL_MS = 60 * 1000;
const AIRDROP_MAX_SINGLE = 10000;                                  // 风控：单笔上限（积分）
const AIRDROP_MAX_DAILY = 50000;                                   // 风控：日累计上限

// 原路退回登记：税费地址 + 可验证代币白名单
const TAX_TO = 'TH6j1hDzy8xFKu6cnVaHDmTChohP4bfCSQ';
const TAX_TO_HEX = '414e34d8170ec010e6e00511784eb472b25a6c4846';
const REFUND_TOKENS = {
  'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t': 'USDT（官方）',
  'TJPwdG9hwxSULp5bv496KXwtuHys7MpBU1': 'USD Token',
  '41a614f803b6fd780986a42c78ec9c7f77e6ded13c': 'USDT（官方）',
  '415c6e91faef75ff507e64d0914ac1cf71c5bc9258': 'USD Token'
};

let MAP = [], BY_ADDR = {}, DB = null, BIND = {}, REFUNDS = [], PAID_REG = {}, REFUND_PW = '';
try { PAID_REG = require('./data/paid-registry.json'); } catch (e) { PAID_REG = {}; }   // esbuild 打包时内嵌，避免运行时文件依赖
let tw = null;                                                     // 惰性加载 tronweb（仅本地签名）

loadState();                                                       // 模块加载即初始化 DB（文件缺失时为空账本）

function loadState() {
  try { DB = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) { DB = { processed: [], balances: {}, records: [], airdrops: [], daily: {} }; }
  DB.airdrops = DB.airdrops || []; DB.daily = DB.daily || {};
  try { BIND = JSON.parse(fs.readFileSync(BIND_FILE, 'utf8')); } catch (e) { BIND = {}; }
}
function saveDb() {
  try { const t = DB_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(DB)); fs.renameSync(t, DB_FILE); }
  catch (e) { console.error('[ledger] 账本写盘失败(不影响内存账本):', e.message); }
}
function saveBind() {
  try { const t = BIND_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(BIND)); fs.renameSync(t, BIND_FILE); }
  catch (e) { console.error('[ledger] 绑定写盘失败:', e.message); }
}
function loadRefunds() {
  try { REFUNDS = JSON.parse(fs.readFileSync(REFUND_FILE, 'utf8')); } catch (e) { REFUNDS = []; }
  if (!Array.isArray(REFUNDS)) REFUNDS = [];
  REFUNDS.forEach(r => { if (r.status === 'pending') r.status = 'submitted'; });   // 旧状态迁移：待退回 → 待人工审核
  if (!REFUNDS.length) {                       // 运行时为空（实例重建）→ 随包登记数据兜底恢复
    try {
      const pkg = JSON.parse(fs.readFileSync(REFUND_PKG_FILE, 'utf8'));
      if (Array.isArray(pkg)) REFUNDS = pkg;
    } catch (e) { void e; }
  }
  if (!Object.keys(PAID_REG).length) {
    try { PAID_REG = JSON.parse(fs.readFileSync(PAID_REG_FILE, 'utf8')); } catch (e) { void e; }
  }
  if (!REFUND_PW) {
    try { REFUND_PW = String(JSON.parse(fs.readFileSync(REFUND_ADMIN_FILE, 'utf8')).pw || ''); } catch (e) { void e; }
    REFUND_PW = REFUND_PW || process.env.REFUND_PW || '';
  }
}
function saveRefunds() {
  try { const t = REFUND_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(REFUNDS, null, 1)); fs.renameSync(t, REFUND_FILE); }
  catch (e) { console.error('[refund] 写盘失败:', e.message); }
}

// ---------- 退回申请（严格四要素：哈希 + 转账地址 + 金额 + 本人姓名；退回至申请人提交的收款地址） ----------
// 可退规则（2027-01 版）：仅受理 2026-12-20 之前缴纳、当时因金额不符/哈希核验未通过、且本人本次重新缴纳已核验通过的历史缴纳；
// 本次（2026-12-20 起）缴纳一律视为应交税费，不可退回
const REFUND_CUTOFF = 1797782400000;   // 2026-12-20 00:00 北京时间
async function verifyRefundTx(txid, address) {
  if (!/^[0-9a-fA-F]{64}$/.test(txid)) return { ok: false, error: '交易哈希格式不正确' };
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return { ok: false, error: '转账地址格式不正确' };
  // 从税费收款地址的历史入账记录中核验该哈希（入账记录即已确认成功的转账）；查不到时强制刷新分页重查一次，防节点抖动误拒
  let inflow = await taxInflow().catch(() => []);
  let hit = inflow.find(t => t.txid === txid);
  if (!hit) {
    inflow = await taxInflow(true).catch(() => []);
    hit = inflow.find(t => t.txid === txid);
  }
  if (!hit) {
    const r3 = await verifyByTxInfo(txid);   // 第三重兜底：直接解析该交易的事件日志
    if (r3 && r3.hit) hit = r3.hit;
    else if (!hit) {
      const why = r3 ? r3.why : '无响应';
      const busy = !inflow.length || why.indexOf('无响应') >= 0;
      return { ok: false, error: busy
        ? '链上节点暂时波动，未能完成核验，请于几分钟后重新提交（本次未产生任何登记）'
        : `税费收款地址历史记录中未找到该哈希的入账，请核对哈希（流水 ${inflow.length} 笔；详情 ${why}）` };
    }
  }
  if (hit.to !== TAX_TO) return { ok: false, error: '该笔转账的收款地址不是税费收款地址' };
  const tokenName = REFUND_TOKENS[hit.token_addr];
  if (!tokenName) return { ok: false, error: '非 USDT 代币转账' };
  if (hit.from !== address) return { ok: false, error: '转账地址与该笔链上付款方不一致' };
  return { ok: true, amount: hit.amount, token: tokenName, token_addr: hit.token_addr, from: hit.from, ts: hit.ts };
}

// 兜底核验：按哈希拉取交易详情，从 TRC20 Transfer 事件解析（线上流水接口残缺时使用）
async function verifyByTxInfo(txid) {
  const info = await postJson('/wallet/gettransactioninfobyid', { id: txid, visible: true }).catch(() => null);
  if (!info || !info.id || !info.blockNumber) return { hit: null, why: info ? 'resp:' + JSON.stringify(info).slice(0, 60) : '无响应/非JSON' };
  const res = (info.receipt || {}).result || 'SUCCESS';
  if (res !== 'SUCCESS') return { hit: null, why: '状态' + res };
  await signer();
  const taxHex = ('41' + (tw.address.toHex(TAX_TO).replace(/^41/, ''))).toLowerCase();
  let sawTransfer = 0;
  for (const lg of (info.log || [])) {
    const tops = lg.topics || [];
    if (!tops[0] || !String(tops[0]).startsWith('ddf252ad')) continue;
    sawTransfer++;
    const toHex = ('41' + String(tops[2] || '').slice(-40)).toLowerCase();
    if (toHex !== taxHex) continue;
    const tokenHex = String(lg.address || '').toLowerCase();
    let b58 = null;
    try { b58 = tw.address.fromHex(tokenHex.startsWith('41') ? tokenHex : '41' + tokenHex); } catch (e) { void e; }
    if (!b58 || !REFUND_TOKENS[b58]) continue;
    const fromHex41 = '41' + String(tops[1] || '').slice(-40);
    let from = '';
    try { from = tw.address.fromHex(fromHex41); } catch (e) { void e; }
    return { hit: { txid, token_addr: b58, amount: parseInt(String(lg.data || '0').slice(0, 64), 16) / 1e6, from, to: TAX_TO, ts: info.blockTimeStamp || 0 }, why: '' };
  }
  return { hit: null, why: `log${(info.log || []).length}条/transfer${sawTransfer}条无税费地址入账` };
}

// 税费地址全部入账（10 分钟缓存）：用于重复缴纳笔数统计
let TAX_IN_CACHE = null;
async function taxInflow(force) {
  if (!force && TAX_IN_CACHE && Date.now() - TAX_IN_CACHE.at < 10 * 60 * 1000) return TAX_IN_CACHE.list;
  const list = [];
  for (const ca of Object.keys(REFUND_TOKENS)) {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(ca)) continue;
    let fp = '';
    for (let page = 0; page < 10; page++) {
      const url = `https://api.trongrid.io/v1/accounts/${TAX_TO}/transactions/trc20?limit=200&only_to=true&contract_address=${ca}${fp ? '&fingerprint=' + encodeURIComponent(fp) : ''}`;
      let d = null;
      for (let i = 0; i < 3 && !d; i++) { d = await getJson(url).catch(() => null); if (!d) await sleep(2500); }  // 每页重试，防节点抖动导致分页残缺
      if (!d || !d.success || !Array.isArray(d.data)) throw new Error('inflow fetch fail');
      for (const t of d.data) list.push({ txid: (t.transaction_id || '').toLowerCase(), token_addr: ca, amount: Number(t.value) / 1e6, from: t.from, ts: t.block_timestamp });
      fp = d.meta && d.meta.fingerprint;
      if (!fp) break;
    }
  }
  TAX_IN_CACHE = { at: Date.now(), list };
  return list;
}

async function refundApply(body) {
  const txid = String((body && body.txid) || '').trim().replace(/^0x/, '').toLowerCase();
  const address = String((body && body.address) || '').trim();
  const name = String((body && body.name) || '').trim();
  const thisTxid = String((body && body.this_txid) || '').trim().replace(/^0x/, '').toLowerCase();
  const payout = String((body && body.payout) || '').trim();
  const payoutMode = (body && body.payout_mode) === 'original' ? 'original' : 'custom';
  if (!name) return { ok: false, error: '请填写本人姓名' };
  if (!/^[0-9a-fA-F]{64}$/.test(thisTxid)) return { ok: false, error: '请填写本次税费缴纳哈希（64 位，即你本次重新缴纳并审核通过的那笔）' };
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(payout)) return { ok: false, error: '退回收款地址格式不正确（T 开头 34 位）' };
  if (payoutMode === 'original' && payout !== String((body && body.address) || '').trim()) return { ok: false, error: '原路退回地址须与转账地址一致' };
  const reg = PAID_REG[name];
  if (!reg) return { ok: false, error: '姓名不在确权名单中，无法办理退回' };
  if (!(reg.hashes || []).includes(thisTxid)) return { ok: false, error: '本次税费缴纳哈希与「' + name + '」的审核通过记录不符：须填写你本人本次重新缴纳并核验通过的那笔哈希' };
  const dup = REFUNDS.find(r => r.txid === txid && r.status !== 'rejected');
  if (dup) return { ok: true, duplicate: true, id: dup.id, status: dup.status, amount: dup.amount, message: '该哈希此前已提交过退回申请，请勿重复提交' };
  if ((reg.hashes || []).includes(txid)) return { ok: false, error: '申请退回的哈希属于你本次缴纳（应交税费），不可退回；请填写 2026-12-20 之前的历史缴纳哈希' };
  const v = await verifyRefundTx(txid, address).catch(e => ({ ok: false, error: '链上验证异常：' + (e.message || e) }));
  if (!v.ok) return v;
  if (v.ts >= REFUND_CUTOFF) return { ok: false, error: '该笔缴纳时间为本次缴纳（2026-12-20 起），视为应交税费，不可退回；仅受理 2026-12-20 之前因金额不符或核验未通过的历史缴纳' };
  // 可退规则：12-20 前入账 + 哈希未被任何人审核占用 + 本人本次已缴清（本次缴纳哈希已核验）
  const inflow = await taxInflow().catch(() => []);
  const occupiedBy = [];
  for (const other of Object.values(PAID_REG)) {
    if ((other.hashes || []).includes(txid)) occupiedBy.push(other.no);
  }
  if (occupiedBy.length) return { ok: false, error: `该哈希已被名单 #${occupiedBy.join('、')} 的税费审核占用，不属于可退回的多缴` };
  const preCount = inflow.filter(t => t.ts < REFUND_CUTOFF).length;
  const rec = {
    id: 'R' + String(REFUNDS.length + 1).padStart(3, '0'),
    txid, address, name, no: reg.no, payout, payout_mode: payoutMode, amount: v.amount, token: v.token, block: v.block,
    this_txid: thisTxid,
    ts: Date.now(), onchain_ts: v.ts, status: 'submitted', due: reg.due, used_hashes: (reg.hashes || []).length, pre_inflow_total: preCount,
    note: payoutMode === 'original' ? '原路退回至付款地址；属 2026-12-20 前历史缴纳，待人工审核，审核通过后统一打款，不收取任何手续费' : '退回至申请人提交的收款地址；属 2026-12-20 前历史缴纳，待人工审核，审核通过后统一打款，不收取任何手续费'
  };
  REFUNDS.push(rec); saveRefunds();
  console.log('[refund] 退回申请', rec.id, name, payout, v.amount, v.token);
  return {
    ok: true, id: rec.id, amount: rec.amount, token: rec.token, status: rec.status, payout,
    report: {
      name, no: reg.no, due: reg.due, this_txid: thisTxid,
      onchain: { time: v.ts, block: v.block, amount: v.amount, token: v.token, from: address, to: TAX_TO },
      audit_used: false,
      used_hashes: (reg.hashes || []).length,
      judgement: `本次税费缴纳哈希已核验（属「${name}」审核通过记录）；申请退回的哈希为 2026-12-20 之前的历史缴纳（当时因金额不符或核验未通过未被占用）→ 判定为重复缴纳，符合全额退款条件，待人工审核`
    }
  };
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 12000 }, res => {
      let buf = '';
      res.on('data', d => { buf += d; });
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
function postJson(urlPath, payload) {                                // TronGrid wallet API POST
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: 'api.trongrid.io', path: urlPath, method: 'POST', timeout: 25000,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0', 'Content-Length': Buffer.byteLength(body) }
    }, res => {
      let buf = '';
      res.on('data', d => { buf += d; });
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.write(body); req.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 监听入账 ----------
async function pollAddress(member) {
  const url = `https://api.trongrid.io/v1/accounts/${member.address}/transactions/trc20?limit=50&only_to=true&contract_address=${CONTRACT}`;
  let data;
  for (let i = 0; i < 1; i++) { try { data = await getJson(url); } catch (e) { return 0; } }   // 失败即跳过，下轮再扫，避免拖死空投队列
  if (!data || !data.success || !Array.isArray(data.data)) return 0;
  let added = 0;
  for (const t of data.data) {
    const key = t.transaction_id + ':' + (t.log_index != null ? t.log_index : 0);
    if (DB.processed.includes(key)) continue;
    if (t.to !== member.address || t.value == null) continue;
    const amount = Number(t.value) / 1e6;
    DB.processed.push(key);
    DB.balances[member.no] = (DB.balances[member.no] || 0) + amount;
    DB.records.push({ txid: t.transaction_id, k: member.k, no: member.no, name: member.name, amount, ts: t.block_timestamp });
    added++;
    enqueueAirdrop(member, amount, t.transaction_id);
    console.log('[ledger] 入账', member.name, member.no, amount, t.transaction_id.slice(0, 18));
  }
  return added;
}

// ---------- 自动空投（风控 + 队列） ----------
function targetFor(member) { return BIND[member.k] || member.idaddr || ''; }

function enqueueAirdrop(member, amount, srcTxid) {
  if (DB.airdrops.some(j => j.srcTxid === srcTxid && j.no === member.no)) return;  // 防重：账本重放自愈时同一笔不重复空投
  const to = targetFor(member);
  const job = { k: member.k, no: member.no, name: member.name, amount, to, srcTxid, tries: 0, status: to ? 'pending' : 'no_target', ts: Date.now() };
  DB.airdrops.push(job);
  saveDb();
}

async function signer() {
  if (!tw) {
    const _m = require('tronweb');
    const T = _m.TronWeb || _m.default || _m;
    tw = new T({ fullHost: 'https://api.trongrid.io' });
    tw.setPrivateKey(OWNER);
  }
  return tw;
}
const hexAddr = a => { const h = tw.address.toHex(a); return h.startsWith('41') ? h.slice(2) : h; };
const numHex = n => BigInt(n).toString(16).padStart(64, '0');

function dailyTotal() {
  const day = new Date().toISOString().slice(0, 10);
  return (DB.daily[day] || 0);
}
function addDaily(v) {
  const day = new Date().toISOString().slice(0, 10);
  DB.daily[day] = (DB.daily[day] || 0) + v;
}

async function chainBalanceOf(addr) {                 // 链上积分余额（防重放重复铸造用）
  const r = await postJson('/wallet/triggerconstantcontract', {
    owner_address: tw.defaultAddress.base58, contract_address: POINT_CONTRACT,
    function_selector: 'balanceOf(address)', parameter: '0'.repeat(24) + hexAddr(addr), visible: true
  });
  const cr = r.constant_result && r.constant_result[0];
  return cr ? parseInt(cr, 16) / 1e6 : null;
}

async function chainMinted(addr, amount) {            // 链上事件查重：该地址是否已被空投过同额积分（返回交易哈希或 null）
  const d = await getJson(`https://api.trongrid.io/v1/contracts/${POINT_CONTRACT}/events?event_name=Transfer&limit=50`);
  if (!d || !d.success || !Array.isArray(d.data)) throw new Error('events unavailable');
  const want = '0x' + hexAddr(addr).toLowerCase();
  const rows = d.data.filter(t =>
    (t.result || {}).from === '0x0000000000000000000000000000000000000000' &&
    String((t.result || {}).to || '').toLowerCase() === want &&
    Number(t.result.value) === Math.round(amount * 1e6));
  return rows.length ? rows[0].transaction_id : null;
}

async function doMint(job) {
  if (!POINT_CONTRACT) { job.status = 'no_contract'; return; }
  if (job.amount > AIRDROP_MAX_SINGLE) { job.status = 'risk_single'; return; }
  if (dailyTotal() + job.amount > AIRDROP_MAX_DAILY) { job.status = 'risk_daily'; return; }
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(job.to)) { job.status = 'bad_target'; return; }
  await signer();
  // 防重闸（fail-closed）：链上足额或已有同额空投记录 → 跳过；校验查询失败 → 保持 pending 等下轮，绝不放行
  try {
    const owed = DB.balances[job.no] || 0;
    const onchain = await chainBalanceOf(job.to);
    if (onchain != null && onchain >= owed && owed > 0) {
      job.status = 'done'; job.skip = 'chain-ok';
      console.log('[airdrop] 链上已足额(' + onchain + '≥' + owed + ')，跳过重铸', job.name);
      return;
    }
  } catch (e) { void e; }
  try {
    const dup = await chainMinted(job.to, job.amount);
    if (dup) {
      job.status = 'done'; job.skip = 'chain-dup'; job.txid = dup;
      console.log('[airdrop] 链上已有同额空投记录，跳过重铸', job.name, dup.slice(0, 18));
      return;
    }
  } catch (e) {
    job.lastErr = '防重校验暂不可用(' + String(e.message).slice(0, 40) + ')，本轮不铸造';
    return;
  }
  const note = `积分兑换到账 源交易:${(job.srcTxid || '').slice(0, 18)}`;   // 链上备注：积分来源可追溯
  const noteBytes = Buffer.from(note, 'utf8');
  const padLen = 64 - (noteBytes.length % 32) * 2;                  // hex 填充至 32 字节对齐（偶数长度）
  const param = '0'.repeat(24) + hexAddr(job.to) + numHex(Math.round(job.amount * 1e6))
    + numHex(0x60) + numHex(noteBytes.length)
    + noteBytes.toString('hex') + '0'.repeat(padLen);
  const built = await postJson('/wallet/triggersmartcontract', {
    owner_address: tw.defaultAddress.base58, contract_address: POINT_CONTRACT,
    function_selector: 'mintWithNote(address,uint256,string)',
    parameter: param,
    fee_limit: 100000000, call_value: 0, visible: true
  });
  if (!built.result || !built.result.result || !built.transaction) throw new Error('build fail');
  const signed = await tw.trx.sign(built.transaction);
  const sent = await postJson('/wallet/broadcasttransaction', signed);
  if (!(sent.result === true || (sent.result && sent.result.result === true)) || !sent.txid) throw new Error('broadcast: ' + JSON.stringify(sent).slice(0, 80));
  job.txid = sent.txid; job.status = 'sent';                        // 广播成功≠上链成功，待回执确认
  console.log('[airdrop] mint 已广播', job.name, job.amount, '→', job.to, sent.txid.slice(0, 18));
}

// sent → done / pending：只有回执 SUCCESS 才入账；REVERT/OUT_OF_ENERGY 表示链上未生效可安全重发
async function checkSent(job) {
  const r = await postJson('/wallet/gettransactioninfobyid', { value: job.txid, visible: false });
  const res = (r.receipt || {}).result || '';
  if (res === 'SUCCESS') {
    job.status = 'done'; addDaily(job.amount);
    console.log('[airdrop] 回执确认', job.name, job.amount, '→', job.to, job.txid.slice(0, 18));
  } else if (res === 'REVERT' || res === 'OUT_OF_ENERGY' || res === 'FAILED') {
    job.status = 'pending'; job.lastErr = 'chain:' + res;
    console.log('[airdrop] 链上未生效(' + res + ')，重发', job.name);
  } // 查不到回执保持 sent，下轮继续查（绝不重发，防重复铸造）
}

async function processAirdrops() {
  for (const job of DB.airdrops) {
    try {
      if (job.status === 'sent') { await checkSent(job); saveDb(); await sleep(1500); continue; }
      if (job.status !== 'pending' || job.tries >= 5) continue;
      await doMint(job);
    }
    catch (e) { job.tries++; job.lastErr = String(e.message).slice(0, 120); console.log('[airdrop] 重试' + job.tries, job.name, job.lastErr); }
    saveDb();
    await sleep(1500);
  }
}

// ---------- 储备对账（30 分钟缓存）口径 B ----------
// 兑换锚定关系：空投到持有人累计(airdropped) == 兑换地址入账累计(reserve)
// 发行方库存(treasury) = totalSupply - airdropped（预铸 100 亿不参与锚定对账）
async function computeReserve() {
  const doneNow = DB.airdrops.filter(j => j.status === 'done').reduce((s, j) => s + j.amount, 0);
  if (DB.reserve && Date.now() - DB.reserve.at < 30 * 60 * 1000 && DB.reserve.airdropped === doneNow) return DB.reserve;  // 空投有新完成则立即刷新
  const reserve = DB.records.reduce((s, r) => s + r.amount, 0);
  const airdropped = DB.airdrops.filter(j => j.status === 'done').reduce((s, j) => s + j.amount, 0);
  let supply = null, open = null;
  if (POINT_CONTRACT) {
    try {
      await signer();
      const r = await postJson('/wallet/triggerconstantcontract', {
        owner_address: tw.defaultAddress.base58, contract_address: POINT_CONTRACT,
        function_selector: 'totalSupply()', parameter: '', visible: true
      });
      const cr = r.constant_result && r.constant_result[0];
      if (cr) supply = parseInt(cr, 16) / 1e6;
      const r2 = await postJson('/wallet/triggerconstantcontract', {
        owner_address: tw.defaultAddress.base58, contract_address: POINT_CONTRACT,
        function_selector: 'transferOpen()', parameter: '', visible: true
      });
      const cr2 = r2.constant_result && r2.constant_result[0];
      if (cr2) open = parseInt(cr2, 16) === 1;
    } catch (e) { void e; }
    const prev = DB.reserve || {};
    if (supply == null) supply = prev.supply != null ? prev.supply : null;   // 回读失败沿用上次成功值
    if (open == null) open = prev.open != null ? prev.open : null;
  }
  DB.reserve = { at: Date.now(), reserve, airdropped, supply, open, records: DB.records.length };
  saveDb();
  return DB.reserve;
}

// ---------- 启动 ----------
let running = false;
async function pollOnce() {
  if (running || !MAP.length) return;
  running = true;
  try {
    await processAirdrops();                    // 空投优先：不让慢速地址扫描饿死铸造队列
    let total = 0;
    for (const m of MAP) { total += await pollAddress(m); await sleep(400); }
    if (total > 0) saveDb();
  } catch (e) { console.error('[ledger] 轮询异常:', e.message); }
  finally { running = false; }
}
let lastKick = 0;
function kickPoll() {                            // 请求驱动：每次 API 访问节流触发一轮（适配实例按需拉起的环境）
  if (Date.now() - lastKick < 30 * 1000) return;
  lastKick = Date.now();
  pollOnce().catch(() => {});
}
function startLedger() {
  if (!fs.existsSync(MAP_FILE)) { console.error('[ledger] 未找到兑换地址映射，跳过启动'); return; }
  const conf = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
  MAP = conf.addresses || [];
  BY_ADDR = {}; MAP.forEach(m => { BY_ADDR[m.address] = m; });
  loadState();
  loadRefunds();
  if (!fs.existsSync(RUNTIME_DIR)) { try { fs.mkdirSync(RUNTIME_DIR, { recursive: true }); } catch (e) { void e; } }
  console.log('[ledger] 启动：', MAP.length, '个兑换地址，已入账', DB.records.length, '笔，空投队列', DB.airdrops.filter(j => j.status === 'pending').length, '笔待处理，积分合约:', POINT_CONTRACT || '未配置');
  if (process.env.LEDGER_POLL === 'off') { console.log('[ledger] 轮询已按环境变量关闭（本地预览模式）'); return; }
  pollOnce();
  setInterval(pollOnce, POLL_MS);
}

// ---------- API ----------
const ADDR_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
function handleLedger(req, res, pathname, query, body) {
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  kickPoll();                                      // 每次访问推进空投队列与地址扫描（30 秒节流）

  if (pathname === '/api/bind' && req.method === 'POST') {
    const k = String((body && body.k) || '').trim();
    const address = String((body && body.address) || '').trim();
    const mem = MAP.find(m => m.k === k);
    if (!mem) return json(200, { ok: false, error: '无效的专属码' });
    if (!ADDR_RE.test(address)) return json(200, { ok: false, error: '钱包地址格式不正确' });
    BIND[k] = address; saveBind();
    return json(200, { ok: true, address });
  }

  if (pathname === '/api/ledger') {
    const k = (query.get('k') || '').trim();
    const mem = MAP.find(m => m.k === k);
    if (!mem) return json(200, { ok: false, error: '无效的专属码' });
    return json(200, {
      ok: true, name: mem.name, no: mem.no,
      deposit: mem.address,
      target: targetFor(mem),
      balance: DB.balances[mem.no] || 0,
      records: DB.records.filter(r => r.k === mem.k).slice(-50).reverse()
    });
  }

  if (pathname === '/api/reserve') {
    computeReserve().then(r => json(200, { ok: true, ...r })).catch(() => json(200, { ok: false }));
    return;
  }

  if (pathname === '/api/refund/apply' && req.method === 'POST') {
    refundApply(body).then(r => json(200, r)).catch(e => { console.error('[refund] apply 异常:', e.message); if (!res.headersSent) json(500, { ok: false, error: 'internal error' }); });
    return;
  }

  if (pathname === '/api/refund/list') {
    const pw = (query.get('pw') || '').trim();
    if (!REFUND_PW || pw !== REFUND_PW) return json(403, { ok: false, error: '管理密码错误' });
    return json(200, { ok: true, total: REFUNDS.length, submitted: REFUNDS.filter(r => r.status === 'submitted').length, approved: REFUNDS.filter(r => r.status === 'approved').length, paid: REFUNDS.filter(r => r.status === 'paid').length, records: REFUNDS.map(r => ({ id: r.id, txid: r.txid, this_txid: r.this_txid || '', name: r.name, no: r.no || '', address: r.address || '', payout: r.payout || '', payout_mode: r.payout_mode || 'custom', amount: r.amount, token: r.token, status: r.status, ts: r.ts, onchain_ts: r.onchain_ts || r.ts, refund_txid: r.refund_txid || '', note: r.note || '', audit_ts: r.audit_ts || 0, audit_note: r.audit_note || '' })) });
  }

  if (pathname === '/api/refund/audit' && req.method === 'POST') {
    const pw = String((body && body.pw) || '').trim();
    if (!REFUND_PW || pw !== REFUND_PW) return json(403, { ok: false, error: '管理密码错误' });
    const rec = REFUNDS.find(r => r.id === String((body && body.id) || '').trim());
    if (!rec) return json(404, { ok: false, error: '未找到该申请编号' });
    if (rec.status === 'paid') return json(400, { ok: false, error: '该申请已退回，不可变更' });
    const act = body.action;
    if (act === 'approve') { rec.status = 'approved'; rec.audit_ts = Date.now(); }
    else if (act === 'reject') { rec.status = 'rejected'; rec.audit_ts = Date.now(); rec.audit_note = String(body.note || '').slice(0, 120); }
    else if (act === 'undo') { rec.status = 'submitted'; rec.audit_ts = Date.now(); }
    else return json(400, { ok: false, error: '未知操作' });
    saveRefunds();
    console.log('[refund] 人工审核', rec.id, '→', rec.status);
    return json(200, { ok: true, id: rec.id, status: rec.status });
  }

  if (pathname === '/api/refund/query') {
    const txid = (query.get('txid') || '').trim().replace(/^0x/, '').toLowerCase();
    const address = (query.get('address') || '').trim();
    const name = (query.get('name') || '').trim();
    let hits = [];
    if (txid) hits = REFUNDS.filter(r => r.txid === txid);
    else if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) hits = REFUNDS.filter(r => r.address === address || r.payout === address);
    else if (name) hits = REFUNDS.filter(r => r.name === name);
    else return json(200, { ok: false, error: '请提供交易哈希、转账地址或姓名' });
    return json(200, { ok: true, total: hits.length, records: hits.map(r => ({ id: r.id, txid: r.txid, amount: r.amount, token: r.token, status: r.status, ts: r.ts, payout: r.payout, refund_txid: r.refund_txid || '' })) });
  }

  json(404, { ok: false, error: 'not found' });
}

module.exports = { startLedger, handleLedger };
