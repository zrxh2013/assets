// 微信服务号接入：回调验证、地址绑定、订阅通知发送
// 所需环境变量：WX_APPID / WX_SECRET / WX_TOKEN / WX_TEMPLATE_ID / WX_INTERNAL_KEY
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ADDRESS_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const DATA_FILE = process.env.WX_DATA_FILE || path.join(os.tmpdir(), 'wx-bindings.json');

let tokenCache = { token: '', expiresAt: 0 };

function configured() {
  return Boolean(process.env.WX_APPID && process.env.WX_SECRET && process.env.WX_TOKEN);
}

function loadBindings() {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch (e) {
    return {};
  }
}

function saveBindings(data) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data));
    return true;
  } catch (e) {
    return false;
  }
}

function sha1(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

function xmlValue(xml, tag) {
  const match = xml.match(new RegExp('<' + tag + '>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</' + tag + '>'));
  return match ? match[1].trim() : '';
}

function xmlTextReply(to, from, content) {
  return '<xml><ToUserName><![CDATA[' + to + ']]></ToUserName>' +
    '<FromUserName><![CDATA[' + from + ']]></FromUserName>' +
    '<CreateTime>' + Math.floor(Date.now() / 1000) + '</CreateTime>' +
    '<MsgType><![CDATA[text]]></MsgType>' +
    '<Content><![CDATA[' + content + ']]></Content></xml>';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 65536) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function getAccessToken() {
  if (tokenCache.token && Date.now() < tokenCache.expiresAt) return tokenCache.token;
  const url = 'https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=' +
    encodeURIComponent(process.env.WX_APPID) + '&secret=' + encodeURIComponent(process.env.WX_SECRET);
  const response = await fetch(url);
  const data = await response.json();
  if (!data.access_token) throw new Error('获取 access_token 失败：' + (data.errmsg || '未知错误'));
  tokenCache = { token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in || 7200) - 300) * 1000 };
  return tokenCache.token;
}

async function sendSubscribe(openid, payload) {
  const token = await getAccessToken();
  const response = await fetch('https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=' + token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      touser: openid,
      template_id: process.env.WX_TEMPLATE_ID,
      data: {
        amount1: { value: String(payload.amount).slice(0, 30) },
        thing2: { value: String(payload.from).slice(0, 20) },
        time3: { value: String(payload.time).slice(0, 30) },
        character_string4: { value: String(payload.txid).slice(0, 32) }
      }
    })
  });
  return response.json();
}

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

// 返回 true 表示已处理该请求
async function handleWx(req, res, pathname, query) {
  if (!pathname.startsWith('/api/wx/')) return false;

  if (pathname === '/api/wx/status' && req.method === 'GET') {
    const bindings = loadBindings();
    return sendJson(res, 200, {
      configured: configured(),
      templateReady: Boolean(process.env.WX_TEMPLATE_ID),
      boundAddresses: Object.keys(bindings).length,
      persistentStorage: Boolean(process.env.WX_DATA_FILE)
    });
  }

  if (pathname === '/api/wx/callback') {
    if (!configured()) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('wechat not configured');
      return true;
    }
    const signature = query.get('signature') || '';
    const timestamp = query.get('timestamp') || '';
    const nonce = query.get('nonce') || '';
    const expected = sha1([process.env.WX_TOKEN, timestamp, nonce].sort().join(''));
    if (expected !== signature) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('invalid signature');
      return true;
    }
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(query.get('echostr') || '');
      return true;
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const from = xmlValue(body, 'FromUserName');
      const to = xmlValue(body, 'ToUserName');
      const content = xmlValue(body, 'Content');
      const type = xmlValue(body, 'MsgType');
      let reply = '请发送你的 TRON 钱包地址（T 开头 34 位）完成绑定；发送「解绑 地址」可解除绑定。';
      if (type === 'event' && xmlValue(body, 'Event') === 'subscribe') {
        reply = '关注成功。请直接发送你的 TRON 钱包地址完成绑定，之后可在公众号内接收确权结算入账通知。';
      } else if (type === 'text') {
        const unbind = content.match(/^解绑\s*(T[1-9A-HJ-NP-Za-km-z]{33})$/);
        const address = (content.match(ADDRESS_RE) || [])[0];
        const bindings = loadBindings();
        if (unbind) {
          delete bindings[unbind[1]];
          saveBindings(bindings);
          reply = '已解绑地址：' + unbind[1];
        } else if (address) {
          bindings[address] = { openid: from, boundAt: new Date().toISOString() };
          reply = saveBindings(bindings)
            ? '绑定成功：' + address + '\n该地址收到 USDT（确权结算）时将推送通知。'
            : '绑定暂存失败，请稍后重试或联系客服。';
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(xmlTextReply(from, to, reply));
      return true;
    }
  }

  if (pathname === '/api/wx/notify' && req.method === 'POST') {
    if ((req.headers['x-internal-key'] || '') !== (process.env.WX_INTERNAL_KEY || '')) {
      return sendJson(res, 403, { ok: false, error: 'forbidden' });
    }
    if (!configured() || !process.env.WX_TEMPLATE_ID) {
      return sendJson(res, 503, { ok: false, error: 'wechat not configured' });
    }
    const payload = JSON.parse(await readBody(req));
    const address = String(payload.address || '');
    if (!ADDRESS_RE.test(address)) return sendJson(res, 400, { ok: false, error: 'invalid address' });
    const binding = loadBindings()[address];
    if (!binding) return sendJson(res, 200, { ok: true, delivered: 0, reason: 'address not bound' });
    const result = await sendSubscribe(binding.openid, {
      amount: payload.amount,
      from: payload.from,
      time: payload.time || new Date().toLocaleString('zh-CN', { hour12: false }),
      txid: payload.txid
    });
    return sendJson(res, 200, { ok: result.errcode === 0, delivered: result.errcode === 0 ? 1 : 0, wechat: result });
  }

  sendJson(res, 404, { ok: false, error: 'not found' });
  return true;
}

module.exports = { handleWx };
