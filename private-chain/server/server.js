/**
 * USDT 转账实时通知服务（TRON / TRC20）
 * - WebSocket /ws 实时推送
 * - REST /api/accounts /api/transfers /api/transfer
 * - 轮询 TronGrid 获取 TRC20 转账
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { TronWeb } = require('tronweb');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const FULL_HOST = process.env.TRON_FULL_HOST || 'https://api.trongrid.io';
const USDT_CONTRACT = process.env.USDT_CONTRACT || 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const API_KEY = process.env.TRONGRID_API_KEY || '';
const POLL_MS = Number(process.env.POLL_MS || 5000);
const SCAN_API = 'https://apilist.tronscanapi.com';
const HISTORY_LIMIT = 200;

const PUBLIC_DIR = path.join(__dirname, 'public');
const ACCOUNTS_FILE = path.join(__dirname, 'accounts.json');

const queryTron = new TronWeb({ fullHost: FULL_HOST });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/** 读取可选的账户配置（私钥只留在服务端，不下发） */
function loadAccounts() {
  if (!fs.existsSync(ACCOUNTS_FILE)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((a) => a && typeof a.privateKey === 'string' && /^[0-9a-fA-F]{64}$/.test(a.privateKey))
      .map((a) => {
        const privateKey = a.privateKey.replace(/^0x/, '');
        let address = a.address;
        if (!address) {
          try {
            address = queryTron.address.fromPrivateKey(privateKey);
          } catch (e) {
            address = '';
          }
        }
        return { name: String(a.name || '未命名'), address, privateKey };
      })
      .filter((a) => a.address);
  } catch (e) {
    console.error('[accounts] 解析失败:', e.message);
    return [];
  }
}

const accounts = loadAccounts();
console.log(`[accounts] 已加载 ${accounts.length} 个账户`);

/** 转账历史（内存） */
const history = [];
/** 去重集合 */
const seen = new Set();
const SEEN_LIMIT = 8000;
/** 数据源首次初始化标记，避免订阅瞬间推送历史旧数据 */
const sourceReady = new Map();

function remember(key) {
  if (seen.has(key)) return false;
  seen.add(key);
  if (seen.size > SEEN_LIMIT) {
    const it = seen.values();
    for (let i = 0; i < 500; i++) {
      const v = it.next();
      if (v.done) break;
      seen.delete(v.value);
    }
  }
  return true;
}

function pushHistory(t) {
  history.unshift(t);
  if (history.length > HISTORY_LIMIT) history.length = HISTORY_LIMIT;
}

async function getJson(url) {
  const headers = { Accept: 'application/json' };
  if (API_KEY) headers['TRON-PRO-API-KEY'] = API_KEY;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** TronScan 记录转统一结构 */
function mapScanRecord(it) {
  const decimals = Number(it.tokenInfo?.tokenDecimal ?? 6);
  const raw = BigInt(it.quant || '0');
  return {
    _k: `${it.transaction_id}:${it.from_address}:${it.to_address}:${it.quant}`,
    txHash: it.transaction_id,
    from: it.from_address,
    to: it.to_address,
    amount: formatUnits(raw, decimals),
    timestamp: it.block_ts,
    token: it.tokenInfo?.tokenAbbr || 'USDT',
    contract: it.contract_address,
    block: it.block,
  };
}

/** 某地址相关的 USDT 转账（双向） */
async function fetchAccountTransfers(address) {
  const url =
    `${SCAN_API}/api/filter/trc20/transfers?limit=20&start=0&relatedAddress=${encodeURIComponent(address)}`;
  const json = await getJson(url);
  const list = Array.isArray(json.token_transfers) ? json.token_transfers : [];
  return list
    .filter((it) => it.contract_address === USDT_CONTRACT && it.event_type === 'Transfer')
    .map(mapScanRecord);
}

/** 全链最新 USDT 转账 */
async function fetchGlobalTransfers() {
  const url = `${SCAN_API}/api/token_trc20/transfers?limit=20&start=0`;
  const json = await getJson(url);
  const list = Array.isArray(json.token_transfers) ? json.token_transfers : [];
  return list
    .filter((it) => it.contract_address === USDT_CONTRACT && it.event_type === 'Transfer')
    .map(mapScanRecord);
}

function formatUnits(raw, decimals) {
  const base = 10n ** BigInt(decimals);
  const whole = raw / base;
  const frac = (raw % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/* ---------------- WebSocket ---------------- */
const server = http.createServer(handleHttp);
const wss = new WebSocketServer({ server, path: '/ws' });

/** ws -> { addrs:Set<string>, all:boolean } */
const clients = new Map();

wss.on('connection', (ws) => {
  clients.set(ws, { addrs: new Set(), all: false });
  ws.send(JSON.stringify({ type: 'connected', message: '已连接到 USDT 转账通知服务' }));

  ws.on('message', (buf) => {
    let msg;
    try {
      msg = JSON.parse(buf.toString());
    } catch (e) {
      return;
    }
    const state = clients.get(ws);
    if (!state) return;

    if (msg.type === 'subscribe' && typeof msg.address === 'string') {
      const addr = msg.address.trim();
      if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr)) {
        ws.send(JSON.stringify({ type: 'error', message: '地址格式不正确' }));
        return;
      }
      state.addrs.add(addr);
      ws.send(JSON.stringify({ type: 'subscribed', address: addr }));
    } else if (msg.type === 'unsubscribe' && typeof msg.address === 'string') {
      state.addrs.delete(msg.address.trim());
    } else if (msg.type === 'subscribe_all') {
      state.all = true;
      ws.send(JSON.stringify({ type: 'subscribed_all' }));
    }
  });

  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
});

function broadcastTransfer(t) {
  pushHistory(t);
  const payload = JSON.stringify({ type: 'transfer', data: t });
  for (const [ws, state] of clients) {
    if (ws.readyState !== 1) continue;
    const match = state.all || state.addrs.has(t.from) || state.addrs.has(t.to);
    if (match) ws.send(payload);
  }
}

/* ---------------- 轮询 ---------------- */
let polling = false;
async function pollOnce() {
  if (polling) return;
  polling = true;
  try {
    const watched = new Set();
    let wantAll = false;
    for (const state of clients.values()) {
      if (state.all) wantAll = true;
      for (const a of state.addrs) watched.add(a);
    }

    for (const address of watched) {
      const key = `a:${address}`;
      const first = !sourceReady.get(key);
      let list = [];
      try {
        list = await fetchAccountTransfers(address);
      } catch (e) {
        console.error(`[poll] ${address} 失败:`, e.message);
        continue;
      }
      // 接口按时间倒序，先反转再逐条入队
      list.reverse();
      for (const t of list) {
        if (!remember(t._k)) continue;
        const rec = { ...t };
        delete rec._k;
        if (!first) broadcastTransfer(rec);
        else pushHistory(rec);
      }
      sourceReady.set(key, true);
      await sleep(350);
    }

    if (wantAll) {
      const key = 'g:all';
      const first = !sourceReady.get(key);
      try {
        const list = (await fetchGlobalTransfers()).reverse();
        for (const t of list) {
          if (!remember(t._k)) continue;
          const rec = { ...t };
          delete rec._k;
          if (!first) broadcastTransfer(rec);
          else pushHistory(rec);
        }
        sourceReady.set(key, true);
      } catch (e) {
        console.error('[poll] 全链事件失败:', e.message);
      }
    }
  } finally {
    polling = false;
  }
}

setInterval(pollOnce, POLL_MS);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ---------------- HTTP ---------------- */
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function handleHttp(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  if (url.pathname === '/api/accounts' && req.method === 'GET') {
    return sendJson(res, 200, {
      success: true,
      data: accounts.map((a) => ({ name: a.name, address: a.address })),
    });
  }

  if (url.pathname === '/api/transfers' && req.method === 'GET') {
    return sendJson(res, 200, { success: true, data: history });
  }

  if (url.pathname === '/api/transfer' && req.method === 'POST') {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const result = await sendUsdt(body);
      return sendJson(res, 200, result);
    } catch (e) {
      return sendJson(res, 200, { success: false, error: e.message || '转账失败' });
    }
  }

  // 静态文件
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

/* ---------------- 转账 ---------------- */
async function sendUsdt(body) {
  const to = String(body.to || '').trim();
  const amount = String(body.amount ?? '').trim();

  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(to)) throw new Error('接收地址格式不正确');
  if (!/^\d+(\.\d{1,6})?$/.test(amount)) throw new Error('金额格式不正确（最多 6 位小数）');

  let privateKey = '';
  if (typeof body.privateKey === 'string' && body.privateKey) {
    privateKey = body.privateKey.replace(/^0x/, '');
  } else if (body.account) {
    const acc = accounts.find((a) => a.name === body.account);
    if (!acc) throw new Error(`未找到账户: ${body.account}`);
    privateKey = acc.privateKey;
  }
  if (!/^[0-9a-fA-F]{64}$/.test(privateKey)) throw new Error('缺少可用的私钥');

  const tw = new TronWeb({ fullHost: FULL_HOST, privateKey });
  const from = tw.address.fromPrivateKey(privateKey);
  const sun = toSun(amount);

  const { transaction } = await tw.transactionBuilder.triggerSmartContract(
    USDT_CONTRACT,
    'transfer(address,uint256)',
    { feeLimit: 100_000_000, callValue: 0 },
    [
      { type: 'address', value: tw.address.toHex(to) },
      { type: 'uint256', value: sun.toString() },
    ],
    from
  );

  const signed = await tw.trx.sign(transaction, privateKey);
  const res = await tw.trx.sendRawTransaction(signed);
  if (!res.result) {
    throw new Error(res.code ? `${res.code}: ${res.message || ''}` : '广播失败');
  }
  return { success: true, txid: res.txid || signed.txID };
}

function toSun(v) {
  const [i, f = ''] = v.split('.');
  return BigInt(i) * 1000000n + BigInt((f + '000000').slice(0, 6));
}

server.listen(PORT, HOST, () => {
  console.log(`USDT 转账实时通知: http://${HOST}:${PORT}`);
  console.log(`链: ${FULL_HOST}  USDT: ${USDT_CONTRACT}`);
});
