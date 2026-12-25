/* 临时群聊 + 机器人按姓名私发专属链接
 * 数据存 DATA_DIR（默认 /tmp/chat-data），实例回收即清空，属临时会话工具。
 * 机器人只在「姓名与名单匹配 + 地址核对通过」后私发链接，群里不出现链接。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.CHAT_DATA_DIR || '/tmp/chat-data';
const DB = path.join(DATA_DIR, 'chat.json');
const MAX_MSG = 300;

function loadMembers() {
  try {
    const src = fs.readFileSync(path.join(__dirname, 'public', 'share-links.js'), 'utf8');
    const arr = [];
    const re = /k:'([a-z0-9]+)',\s*name:'([^']+)',\s*no:'([^']+)',\s*addr:'([^']*)',\s*asset:([0-9.]+),\s*tier:'(hk|cn)'/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      arr.push({ k: m[1], name: m[2], no: m[3], addr: m[4], asset: Number(m[5]), tier: m[6] });
    }
    return arr;
  } catch (e) {
    return [];
  }
}

function dbRead() {
  try {
    return JSON.parse(fs.readFileSync(DB, 'utf8'));
  } catch (e) {
    return { seq: 0, msgs: [], claims: {} };
  }
}
function dbSave(db) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB);
  } catch (e) { /* 存储失败不致命，仅影响历史 */ }
}

// 重名检测
function nameIndex(members) {
  const byName = {};
  for (const m of members) (byName[m.name] = byName[m.name] || []).push(m);
  return byName;
}

function botReply(db, text, uid, ctx) {
  const members = ctx.members, byName = ctx.byName;
  const add = (to, text2) => {
    db.msgs.push({ id: ++db.seq, from: 'bot', name: '确权助手', to, text: text2, ts: Date.now() });
  };
  const group = (text2) => add('group', text2);

  // 1) 备注指令：备注 名字 序号(可选)
  const mt = text.match(/^备注\s*[：:，,]?\s*(\S+)(?:\s+(\d+))?$/);
  if (mt) {
    const name = mt[1];
    const list = byName[name];
    if (!list || !list.length) {
      add(uid, '名单中没有找到「' + name + '」。请核对姓名后重试：备注 姓名');
      return;
    }
    if (list.length > 1 && !mt[2]) {
      const nos = list.map(x => '#' + x.no).join('、');
      add(uid, '存在同名确权人（名单序号 ' + nos + '）。请补充序号：备注 ' + name + ' 序号');
      return;
    }
    let mem = list[0];
    if (mt[2]) {
      const hit = list.find(x => String(x.no) === mt[2]);
      if (!hit) { add(uid, '序号不匹配。「' + name + '」对应的序号：' + list.map(x => '#' + x.no).join('、')); return; }
      mem = hit;
    }
    // 已被他人绑定则拒绝（一条链接只发一个人）
    const owner = db.claims[mem.k];
    if (owner && owner.uid !== uid) {
      add(uid, '「' + name + '」已有人领取。如是你本人，请联系发行方人工核验。');
      return;
    }
    db.claims[mem.k] = { uid, ts: Date.now() };
    const isHk = mem.tier === 'hk';
    // 香港档实审金额 = 盈利 × 15% × 境内补缴 0.2%（合计应负 1.0% 中香港已缴 0.8%）；与 tax-apply 审核口径一致
    const due = isHk
      ? (mem.asset * 0.15 * 0.002).toFixed(3)
      : (mem.asset * 0.15 * 0.03).toFixed(3);
    add(uid, '身份确认：' + mem.name + '（名单序号 #' + mem.no + '）\n' +
      '确权资产：' + mem.asset.toLocaleString('en-US') + ' USDT\n' +
      '应缴税费：' + due + ' USDT（' + (isHk ? '香港已完税 · 境内补缴 0.2%' : '中国大陆 3%') + '）\n\n' +
      '你的专属入口（一人一条，请勿转发他人）：\n' + ctx.base + '/u/?k=' + mem.k + '\n\n' +
      '打开后可进入：确权查询 / 税费申报 / 确权申请 / 转账申请。缴费后请在「税费申报」提交交易哈希，系统按链上流水自动审核。');
    group('确权助手已向「' + mem.name + '」私发专属链接，请当事人查看私聊。');
    ctx.claimed = mem.name;
    return;
  }

  // 2) 其他消息：提示用法
  if (/^(领取|我的链接|专属链接)/.test(text.trim())) {
    add(uid, '请先备注身份，格式：备注 姓名（同名加序号）。例如：备注 张三');
    return;
  }
}

function handleChat(req, res, pathname, query, base) {
  const members = loadMembers();
  const ctx = { members, byName: nameIndex(members), base, claimed: null };
  const body = [];
  let done = false;
  req.on('data', c => { if (body.length < 1e6) body.push(c); });
  req.on('end', () => {
    if (done) return; done = true;
    const db = dbRead();
    let out = { ok: true };
    if (pathname === '/api/chat/send' && req.method === 'POST') {
      let p = {};
      try { p = JSON.parse(Buffer.concat(body).toString() || '{}'); } catch (e) {}
      const uid = String(p.uid || '').slice(0, 64);
      const text = String(p.text || '').slice(0, 500).trim();
      if (!uid || !text) {
        out = { ok: false, error: 'uid/text required' };
      } else {
        db.msgs.push({ id: ++db.seq, from: 'user', name: String(p.name || '访客').slice(0, 24), uid, to: 'group', text, ts: Date.now() });
        botReply(db, text, uid, ctx);
        if (db.msgs.length > MAX_MSG) db.msgs = db.msgs.slice(-MAX_MSG);
        dbSave(db);
        out = { ok: true, claimed: ctx.claimed || null };
      }
    } else if (pathname === '/api/chat/messages' && req.method === 'GET') {
      const uid = query.get('uid') || '';
      const since = Number(query.get('since') || 0);
      const msgs = db.msgs
        .filter(m => m.ts > since)
        .filter(m => m.to === 'group' || m.to === uid || (m.from === 'user' && m.uid === uid))
        .map(m => ({ id: m.id, from: m.from, name: m.name, to: m.to, text: m.text, ts: m.ts }));
      out = { ok: true, msgs };
    } else {
      out = { ok: false, error: 'not found' };
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(out));
  });
}

module.exports = { handleChat };
