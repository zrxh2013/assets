const HOSTS = { nile: 'https://nile.trongrid.io', main: 'https://api.trongrid.io' };
const CONTRACTS = {
  nile: { addr: 'TUeYpEy1W1UdD7tEq92DStUqADkqXjYAA9', name: 'USDT(确权结算) · 带确权标记', hasMark: true },
  main: { addr: 'TUfrSxMdGiipE8yM7JMfXsNfdSPdQ8JjYM', name: 'USDT(确权结算) · 主网', hasMark: true }
};
const LOGGER = { nile: 'TRZWMGGizvK23ST6Mg9fTUk4QHmwy7e7fY', main: 'TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy' };
const BROADCASTS = { nile: 'TQQQEyMbePEU219pLNugwzrTSMq9bF7dTo', main: 'TQQQcKC7Fq4gCxVGF3RH83o6bWcBmP6R2Z' };
const SELECTORS = {
  'a9059cbb': 'transfer 转账', '2f6c493c': 'unlock 解除确权标记', 'f435f5a7': 'lock 加回确权标记',
  '769c9226': 'setLockAll 全局开关', 'b448c440': 'resetMark 恢复跟随全局',
  'f2fde38b': 'transferOwnership 移交合约权限', '095ea7b3': 'approve 授权',
  '23b872dd': 'transferFrom 代扣转账', 'da72c1e8': 'adminTransfer 发行者划转',
  '0be0f677': 'log 链上明文存证'
};
let net = 'main';
const $ = id => document.getElementById(id);
const TWClass = TronWeb.TronWeb || TronWeb;
const TWAddr = TronWeb.address || TWClass.address;
const tw = () => new TWClass({ fullHost: HOSTS[net] });

function setNet() {
  net = $('net').value;
  $('contractName').value = CONTRACTS[net].name;
  $('markResult').innerHTML = ''; $('txResult').innerHTML = '';
  const scan = `https://${net === 'nile' ? 'nile.' : ''}tronscan.org/#`;
  const entries = [
    ['lnkOwner', BROADCASTS[net], 'address'],
    ['lnkLogger', LOGGER[net], 'contract']
  ];
  for (const [id, addr, kind] of entries) {
    const el = $(id);
    if (!el) continue;
    el.href = `${scan}/${kind}/${addr}`;
    $(id + 'Addr').textContent = addr.slice(0, 8) + '…' + addr.slice(-6);
  }
}
$('net').onchange = setNet; setNet();

async function post(path, body) {
  const r = await fetch(HOSTS[net] + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  return r.json();
}
const addrHex = h => TWAddr.fromHex('41' + h.slice(-40));
const esc = s => String(s).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const short = a => a.slice(0, 8) + '…' + a.slice(-6);
// 把文本里的 http(s) 链接渲染成可点击（先转义防注入）
const linkify = s => esc(s).replace(/(https?:\/\/[^\s<>"']+)/g,
  u => `<a href="${u}" target="_blank" rel="noopener" style="word-break:break-all">${u}</a>`);

/* ---------- 1. 标记查询 ---------- */
$('btnMark').onclick = async () => {
  const a = $('addr').value.trim();
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) { $('markResult').innerHTML = '<p class="bad">地址格式不正确</p>'; return; }
  $('loading').style.display = 'block'; $('markResult').innerHTML = '';
  const cfg = CONTRACTS[net];
  const hex = r => (r && r.constant_result && r.constant_result[0]) || '';
  const BROADCAST = { nile: 'TQQQEyMbePEU219pLNugwzrTSMq9bF7dTo', main: 'TQQQcKC7Fq4gCxVGF3RH83o6bWcBmP6R2Z' }[net];
  const isBroadcaster = a === BROADCAST;
  try {
    const p = TWAddr.toHex(a).replace(/^0x/, '').slice(-40).padStart(64, '0');
    const c = cfg.addr;
    const cHex = TWAddr.toHex(c);
    const ownerHexAddr = TWAddr.toHex(a);
    const call = sel => post('/wallet/triggerconstantcontract', {
      owner_address: ownerHexAddr, contract_address: cHex, function_selector: sel, parameter: p, visible: false });
    const bal = await call('balanceOf(address)');
    if (!hex(bal)) throw new Error('节点未返回数据（字段：' + Object.keys(bal || {}).join(',') + '；返回：' + JSON.stringify(bal).slice(0, 160) + '）');
    const balance = Number(BigInt('0x' + hex(bal))) / 1e6;

    if (!cfg.hasMark) {
      const ownerHex = hex(await post('/wallet/triggerconstantcontract', {
        owner_address: ownerHexAddr, contract_address: cHex, function_selector: 'owner()', parameter: '', visible: false }));
      const owner = ownerHex ? TWAddr.fromHex('41' + ownerHex.slice(-40)) : '';
      const canSend = owner && a === owner;
      $('markResult').innerHTML = `
        <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
          <span class="badge ${canSend ? 'unlocked' : 'locked'}">${canSend ? '🔓 owner 地址，可发起转账' : '🔒 非 owner，转账会被拒绝'}</span>
          ${isBroadcaster ? '<span class="badge gold">📣 确权广播地址</span>' : ''}
          <span class="badge gold">USDT(确权结算)</span>
        </div>
        ${isBroadcaster ? '<p class="note">该地址为合约 owner，负责确权标记解除与代币发放。</p>' : ''}
        <table>
          <tr><td>地址</td><td class="mono">${a}<br><a href="https://${net === 'nile' ? 'nile.' : ''}tronscan.org/#/address/${a}" target="_blank" rel="noopener">TronScan 查看此地址 ↗</a></td></tr>
          <tr><td>代币余额</td><td><b>${balance.toLocaleString()}</b> USDT</td></tr>
          <tr><td>能否自行转账</td><td class="${canSend ? 'ok' : 'bad'}">${canSend ? '是（owner 专属）' : '否，仅 owner 地址可转账'}</td></tr>
          <tr><td>合约 owner</td><td class="mono">${owner || '-'}</td></tr>
        </table>
        <p class="note">主网合约为 v2 版，不含 mark / lockAll 字段，转账权限由 owner 控制：非 owner 调用 transfer 会直接 REVERT（only deployer signature）。权限变更需 owner 执行 transferOwnership。</p>`;
      return;
    }

    const [locked, mark] = await Promise.all([
      call('isLocked(address)'), call('mark(address)').catch(() => null)]);
    const g = await post('/wallet/triggerconstantcontract', {
      owner_address: ownerHexAddr, contract_address: cHex, function_selector: 'lockAll()', parameter: '', visible: false }).catch(() => null);
    if (!hex(locked)) throw new Error('节点未返回 isLocked 数据（返回：' + JSON.stringify(locked).slice(0, 160) + '）');
    const isLocked = parseInt(hex(locked), 16) === 1;
    const markVal = mark && hex(mark) ? parseInt(hex(mark), 16) : null;
    const lockAll = g && hex(g) ? parseInt(hex(g), 16) === 1 : null;
    const markText = { 0: '跟随全局', 1: '强制锁定', 2: '已解除' };
    $('markResult').innerHTML = `
      <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
        <span class="badge ${isLocked ? 'locked' : 'unlocked'}">${isLocked ? '🔒 确权标记锁定中' : '🔓 标记已解除，可转账'}</span>
        ${isBroadcaster ? '<span class="badge gold">📣 确权广播地址</span>' : ''}
        <span class="badge gold">USDT(确权结算)</span>
      </div>` + (isBroadcaster ? '<p class="note">该地址为合约 owner，负责确权标记解除与代币发放。</p>' : '') + `
      <table>
        <tr><td>地址</td><td class="mono">${a}<br><a href="https://${net === 'nile' ? 'nile.' : ''}tronscan.org/#/address/${a}" target="_blank" rel="noopener">TronScan 查看此地址 ↗</a></td></tr>
        <tr><td>代币余额</td><td><b>${balance.toLocaleString()}</b> USDT</td></tr>
        <tr><td>能否自行转账</td><td class="${isLocked ? 'bad' : 'ok'}">${isLocked ? '否，转账会被合约拒绝' : '是'}</td></tr>
        ${markVal !== null ? `<tr><td>mark 值</td><td>${markVal}（${markText[markVal] || '未知'}）</td></tr>` : ''}
        ${lockAll !== null ? `<tr><td>全局锁定</td><td>${lockAll}</td></tr>` : ''}
      </table>
      <p class="note">解除标记需由合约 owner（确权广播地址）签名执行 unlock。${isLocked ? '此地址目前需等待发行方解除标记。' : ''}</p>`;
  } catch (e) {
    $('markResult').innerHTML = '<p class="bad">查询失败：' + esc(e.message || e) + '</p>';
  } finally { $('loading').style.display = 'none'; }
};

/* ---------- 2. 交易核验 ---------- */
function decodeCall(v) {
  const sel = (v.data || '').slice(0, 8);
  const out = { selector: sel, name: SELECTORS[sel] || '未知调用', extra: '' };
  const d = v.data || '';
  try {
    if (['2f6c493c', 'f435f5a7', 'b448c440', 'f2fde38b'].includes(sel)) {
      out.extra = '目标地址：' + addrHex(d.slice(8, 72));
    } else if (sel === 'da72c1e8') {
      out.extra = '转出地址：' + addrHex(d.slice(8, 72)) + '\n收款地址：' + addrHex(d.slice(72, 136)) +
        '\n数量：' + (Number(BigInt('0x' + d.slice(136, 200))) / 1e6).toLocaleString() + ' USDT';
    } else if (sel === 'a9059cbb') {
      out.extra = '收款地址：' + addrHex(d.slice(8, 72)) + '\n数量：' + (Number(BigInt('0x' + d.slice(72, 136))) / 1e6).toLocaleString() + ' USDT';
    } else if (sel === '769c9226') {
      out.extra = '全局锁定设置为：' + (parseInt(d.slice(8, 72), 16) === 1);
    } else if (v.contract_address && TWAddr.fromHex(v.contract_address) === LOGGER[net]) {
      out.name = 'log 链上明文存证';
      const ref = d.slice(8, 72);
      const len = parseInt(d.slice(136, 200), 16);
      const hexStr = d.slice(200, 200 + len * 2);
      let text = '';
      try { text = decodeURIComponent(hexStr.match(/.{2}/g).map(b => '%' + b).join('')); } catch (e) { text = '(解码失败)'; }
      out.extra = 'ref 锚定哈希：' + ref + '\n存证内容：' + text;
    }
  } catch (e) { out.extra += '（参数解析失败）'; }
  return out;
}

$('btnTx').onclick = async () => {
  const h = $('txid').value.trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(h)) { $('txResult').innerHTML = '<p class="bad">交易哈希应为 64 位十六进制字符</p>'; return; }
  $('txLoading').style.display = 'block'; $('txResult').innerHTML = '';
  try {
    const [tx, info] = await Promise.all([
      post('/wallet/gettransactionbyid', { value: h }),
      post('/wallet/gettransactioninfobyid', { value: h })]);
    if (!tx || !tx.txID) { $('txResult').innerHTML = '<p class="bad">节点中未找到该交易，请核对哈希与网络是否一致</p>'; return; }
    const confirmed = info && info.blockNumber;
    const status = confirmed ? ((info.receipt && info.receipt.result) || info.result || 'SUCCESS') : '待确认';
    const ok = status === 'SUCCESS';
    const c = tx.raw_data.contract[0];
    const v = c.parameter.value;
    let rows = `
      <tr><td>交易哈希</td><td class="mono">${h}</td></tr>
      <tr><td>链上状态</td><td class="${ok ? 'ok' : 'bad'}">${status}${ok ? '（真实上链，可核验）' : ''}</td></tr>
      <tr><td>区块</td><td>${confirmed ? '#' + info.blockNumber : '未确认'}</td></tr>
      <tr><td>手续费</td><td>${((info.fee || 0) / 1e6).toFixed(4)} TRX</td></tr>
      <tr><td>交易类型</td><td>${c.type}</td></tr>`;
    let extra = '';
    if (c.type === 'TriggerSmartContract') {
      const dec = decodeCall(v);
      rows += `<tr><td>调用合约</td><td class="mono">${TWAddr.fromHex(v.contract_address)}</td></tr>
               <tr><td>调用函数</td><td>${esc(dec.name)}</td></tr>
               <tr><td>发起地址</td><td class="mono">${TWAddr.fromHex(v.owner_address)}</td></tr>`;
      extra = dec.extra;
    } else if (c.type === 'TransferContract') {
      rows += `<tr><td>转出</td><td class="mono">${TWAddr.fromHex(v.owner_address)}</td></tr>
               <tr><td>转入</td><td class="mono">${TWAddr.fromHex(v.to_address)}</td></tr>
               <tr><td>金额</td><td>${(v.amount / 1e6).toFixed(6)} TRX</td></tr>`;
      if (tx.raw_data.data) {
        try { extra = 'memo：' + decodeURIComponent(tx.raw_data.data.match(/.{2}/g).map(b => '%' + b).join('')); } catch (e) {}
      }
    } else if (c.type === 'CreateSmartContract') {
      rows += `<tr><td>部署者</td><td class="mono">${TWAddr.fromHex(v.owner_address)}</td></tr>
               <tr><td>合约地址</td><td class="mono">${info.contract_address ? TWAddr.fromHex(info.contract_address) : '-'}</td></tr>`;
    }
    $('txResult').innerHTML = `<table>${rows}</table>` +
      (extra ? `<div class="dataBox">${linkify(extra)}</div>` : '') +
      `<p class="note">TronScan 链接（若提示未找到，为其索引延迟，不影响链上真实性）：<br>
       <a href="https://${net === 'nile' ? 'nile.' : ''}tronscan.org/#/transaction/${h}" target="_blank">查看交易</a>
       ${confirmed ? ` · <a href="https://${net === 'nile' ? 'nile.' : ''}tronscan.org/#/block/${info.blockNumber}" target="_blank">查看区块</a>` : ''}</p>`;
  } catch (e) {
    $('txResult').innerHTML = '<p class="bad">核验失败：' + esc(e.message || e) + '</p>';
  } finally { $('txLoading').style.display = 'none'; }
};

/* ---------- 3. 受控入口：需完税凭证哈希 ---------- */
$('btnGate').onclick = () => {
  const h = $('taxHash').value.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(h)) {
    $('gateMsg').innerHTML = '<p class="bad" style="margin-top:10px">请输入完税凭证的 SHA-256（64 位十六进制）</p>';
    $('gateBox').style.display = 'none';
    return;
  }
  $('gateMsg').innerHTML = '<p class="ok" style="margin-top:10px">哈希格式校验通过，已展开申请入口。请把完税凭证与哈希一并提交发行方核验。</p>';
  $('gateBox').style.display = 'block';
};

$('taxHash').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnGate').click(); });
