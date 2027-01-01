// USDT 积分账本：监听 101 个兑换地址的确权结算代币转入 → 自动入账（内部账本）
// 设计要点：私钥绝不部署（线上只有地址）；账本可从链上全量重放自愈；txid 防重复入账
const https = require('https');
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.LEDGER_DATA_DIR || path.join(__dirname, 'data');
const MAP_FILE = path.join(DATA_DIR, 'redeem-addresses.json');
const DB_FILE = path.join(DATA_DIR, 'ledger.json');

const CONTRACT = 'TUfrSxMdGiipE8yM7JMfXsNfdSPdQ8JjYM';   // 确权结算代币
const POLL_MS = 60 * 1000;

let MAP = [];        // [{k,no,name,address}]
let BY_ADDR = {};    // address -> member
let DB = null;       // {processed:[], balances:{}, records:[]}

function loadDb() {
  try { DB = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch (e) { DB = { processed: [], balances: {}, records: [] }; }
}
function saveDb() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(DB));
  fs.renameSync(tmp, DB_FILE);
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 25000 }, res => {
      let buf = '';
      res.on('data', d => { buf += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function pollAddress(member) {
  const url = `https://api.trongrid.io/v1/accounts/${member.address}/transactions/trc20?limit=50&only_to=true&contract_address=${CONTRACT}`;
  let data;
  for (let i = 0; i < 3; i++) {
    try { data = await getJson(url); break; } catch (e) { if (i === 2) return 0; await sleep(3000); }
  }
  if (!data || !data.success || !Array.isArray(data.data)) return 0;
  let added = 0;
  for (const t of data.data) {
    const key = t.transaction_id + ':' + (t.log_index != null ? t.log_index : 0);
    if (DB.processed.includes(key)) continue;
    if (t.to !== member.address || t.value == null) continue;
    const amount = Number(t.value) / 1e6;
    const rec = {
      txid: t.transaction_id, k: member.k, no: member.no, name: member.name,
      amount, block: t.block_timestamp, ts: t.block_timestamp
    };
    DB.processed.push(key);
    DB.balances[member.no] = (DB.balances[member.no] || 0) + amount;
    DB.records.push(rec);
    added++;
    console.log('[ledger] 入账', member.name, member.no, amount, t.transaction_id.slice(0, 18));
  }
  return added;
}

let running = false;
async function pollOnce() {
  if (running || !MAP.length) return;
  running = true;
  try {
    let total = 0;
    for (const m of MAP) {
      total += await pollAddress(m);
      await sleep(400);          // 控制请求节奏，避免触发限流
    }
    if (total > 0) saveDb();
  } catch (e) {
    console.error('[ledger] 轮询异常:', e.message);
  } finally {
    running = false;
  }
}

function startLedger() {
  if (!fs.existsSync(MAP_FILE)) { console.error('[ledger] 未找到兑换地址映射，跳过启动'); return; }
  const conf = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
  MAP = conf.addresses || [];
  BY_ADDR = {};
  MAP.forEach(m => { BY_ADDR[m.address] = m; });
  loadDb();
  console.log('[ledger] 启动：', MAP.length, '个兑换地址，已入账', DB.records.length, '笔');
  pollOnce();
  setInterval(pollOnce, POLL_MS);
}

function handleLedger(req, res, pathname, query) {
  if (pathname === '/api/ledger') {
    const k = (query.get('k') || '').trim();
    const mem = MAP.find(m => m.k === k);
    if (!mem) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: '无效的专属码' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      ok: true,
      name: mem.name, no: mem.no,
      deposit: mem.address,
      balance: DB.balances[mem.no] || 0,
      records: DB.records.filter(r => r.k === mem.k).slice(-50).reverse()
    }));
  }
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, error: 'not found' }));
}

module.exports = { startLedger, handleLedger };
