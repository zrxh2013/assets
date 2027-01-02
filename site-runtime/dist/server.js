const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { handleWx } = require('./wx');
const { handleChat } = require('./chatbot');
const ledgerMod = require(fs.existsSync(path.join(__dirname, 'ledger.bundle.js')) ? './ledger.bundle' : './ledger');
const { startLedger, handleLedger } = ledgerMod;

const ROOT = path.join(__dirname, 'public');
const PORT = process.env.PORT || 8000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf'
};

function send(res, code, type, body, extra) {
  const headers = Object.assign({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' }, extra || {});
  res.writeHead(code, headers);
  res.end(body);
}

function send404(res) {
  fs.readFile(path.join(ROOT, '404.html'), (err, buf) => {
    if (err) return send(res, 404, 'text/plain; charset=utf-8', 'Not Found');
    send(res, 404, 'text/html; charset=utf-8', buf, { 'Cache-Control': 'no-store' });
  });
}

function serveFile(res, filePath, ext) {
  fs.readFile(filePath, (err, buf) => {
    if (err) return send404(res);
    send(res, 200, MIME[ext] || 'application/octet-stream', buf, {
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300'
    });
  });
}

http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
  } catch (e) {
    return send(res, 400, 'text/plain; charset=utf-8', 'Bad Request');
  }
  if (pathname.indexOf('\0') !== -1 || pathname.split('/').indexOf('..') !== -1) {
    return send(res, 400, 'text/plain; charset=utf-8', 'Bad Request');
  }
  if (pathname === '/api/dev/verify' && req.method === 'POST') {
    let buf = '';
    req.on('data', d => { buf += d; if (buf.length > 300000) req.destroy(); });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(buf); } catch (e) { return send(res, 400, 'application/json', JSON.stringify({ ok: false, error: 'bad json' })); }
      if (body.pw !== 'VRFY-temp-0771') return send(res, 403, 'application/json', JSON.stringify({ ok: false, error: 'forbidden' }));
      const payload = JSON.stringify(body.payload || {});
      const up = https.request({
        hostname: 'verify-api.tronscan.org', path: '/api/v1/verify', method: 'POST', timeout: 50000,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'User-Agent': 'Mozilla/5.0' }
      }, ur => {
        let ub = '';
        ur.on('data', d => { ub += d; });
        ur.on('end', () => send(res, ur.statusCode || 502, 'application/json', JSON.stringify({ ok: ur.statusCode === 200, status: ur.statusCode, upstream: ub.slice(0, 2000) })));
      });
      up.on('timeout', () => up.destroy(new Error('upstream timeout')));
      up.on('error', e => { if (!res.headersSent) send(res, 502, 'application/json', JSON.stringify({ ok: false, error: e.message })); });
      up.write(payload); up.end();
    });
    return;
  }
  if (pathname.startsWith('/api/wx/')) {
    const query = new URL(req.url || '/', 'http://localhost').searchParams;
    handleWx(req, res, pathname, query).catch(() => {
      if (!res.headersSent) send(res, 500, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'internal error' }));
      else res.end();
    });
    return;
  }
  if (pathname.startsWith('/api/chat/')) {
    const query = new URL(req.url || '/', 'http://localhost').searchParams;
    const base = (req.headers['x-forwarded-proto'] || 'http') + '://' + (req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
    try { handleChat(req, res, pathname, query, base); }
    catch (e) {
      if (!res.headersSent) send(res, 500, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'internal error' }));
    }
    return;
  }
  if (pathname.startsWith('/api/ledger') || pathname.startsWith('/api/bind') || pathname.startsWith('/api/reserve') || pathname.startsWith('/api/refund')) {
    const query = new URL(req.url || '/', 'http://localhost').searchParams;
    if (req.method === 'POST') {
      let buf = '';
      req.on('data', d => { buf += d; if (buf.length > 10000) req.destroy(); });
      req.on('end', () => {
        let body = {};
        try { body = JSON.parse(buf || '{}'); } catch (e) { void e; }
        try { handleLedger(req, res, pathname, query, body); }
        catch (e) { if (!res.headersSent) send(res, 500, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'internal error' })); }
      });
      return;
    }
    try { handleLedger(req, res, pathname, query, null); }
    catch (e) {
      if (!res.headersSent) send(res, 500, 'application/json; charset=utf-8', JSON.stringify({ ok: false, error: 'internal error' }));
    }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed');
  }
  const raw = req.url || '';
  const query = raw.indexOf('?') !== -1 ? raw.slice(raw.indexOf('?')) : '';
  const target = path.join(ROOT, pathname);

  fs.stat(target, (err, st) => {
    if (!err && st.isDirectory()) {
      if (!pathname.endsWith('/')) {
        return send(res, 301, 'text/plain; charset=utf-8', 'Moved Permanently', {
          Location: pathname + '/' + query
        });
      }
      const idx = path.join(target, 'index.html');
      return fs.stat(idx, (e2, s2) => {
        if (!e2 && s2.isFile()) return serveFile(res, idx, '.html');
        return send404(res);
      });
    }
    if (!err && st.isFile()) {
      let ext = path.extname(target).toLowerCase();
      if (!ext) ext = '.html';
      return serveFile(res, target, ext);
    }
    return send404(res);
  });
}).listen(PORT, '0.0.0.0', () => {
  console.log('listening on ' + PORT);
  startLedger();
});
