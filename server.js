#!/usr/bin/env node
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { URL } = require('url');
const { getLocalIPs, findAvailablePort } = require('./lib/network');
const { getSettings, saveSettings, getShareDir, DEFAULT_PORT } = require('./lib/settings');
const { encryptBuffer, decryptBuffer } = require('./lib/encrypt');

// ==================== 常量 ====================
const ENC_META_EXT = '.share-enc.json';
const SESSION_TTL = 24 * 60 * 60 * 1000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ==================== 运行时状态 ====================
const sessions = new Map();
let connections = new Set();
let server = null;

// ==================== MIME ====================
function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
    '.ico': 'image/x-icon', '.bmp': 'image/bmp', '.pdf': 'application/pdf',
    '.zip': 'application/zip', '.rar': 'application/x-rar-compressed',
    '.7z': 'application/x-7z-compressed', '.tar': 'application/x-tar',
    '.gz': 'application/gzip', '.bz2': 'application/x-bzip2',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4',
    '.webm': 'video/webm', '.avi': 'video/x-msvideo', '.mov': 'video/quicktime',
    '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
    '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  return types[ext] || 'application/octet-stream';
}

function getReadableSize(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + units[i];
}

function getFileEmoji(name) {
  const ext = path.extname(name).toLowerCase();
  const m = { '.png': '🖼', '.jpg': '🖼', '.jpeg': '🖼', '.gif': '🖼', '.svg': '🖼',
    '.mp4': '🎬', '.avi': '🎬', '.mov': '🎬', '.mp3': '🎵', '.wav': '🎵',
    '.pdf': '📕', '.doc': '📘', '.docx': '📘', '.xls': '📗', '.xlsx': '📗',
    '.ppt': '📙', '.txt': '📄', '.md': '📄', '.zip': '📦', '.rar': '📦',
    '.7z': '📦', '.gz': '📦', '.js': '💛', '.py': '🐍', '.html': '🌐', '.css': '🎨',
    '.exe': '⚙', '.apk': '📱', '.enc': '🔒' };
  return m[ext] || '📁';
}

// ==================== Session ====================
function createSession() {
  const id = crypto.randomBytes(32).toString('hex');
  sessions.set(id, { createdAt: Date.now() });
  return id;
}
function validateSession(id) {
  if (!id) return false;
  const s = sessions.get(id);
  if (!s) return false;
  if (Date.now() - s.createdAt > SESSION_TTL) { sessions.delete(id); return false; }
  return true;
}
function getSessionId(req) {
  const c = req.headers['cookie'] || '';
  const m = c.match(/lan_share_sid=([^;]+)/);
  return m ? m[1] : null;
}

// ==================== 加密文件辅助 ====================
function isEncryptedFile(filename, dir) {
  return filename.endsWith('.enc') && fs.existsSync(path.join(dir, filename + ENC_META_EXT));
}
function getOriginalName(encName) {
  return encName.endsWith('.enc') ? encName.slice(0, -4) : encName;
}

// ==================== 文件列表 ====================
function listFiles(dir) {
  try {
    return fs.readdirSync(dir)
      .filter(n => !n.endsWith(ENC_META_EXT))
      .map(name => {
        const fp = path.join(dir, name);
        const stat = fs.statSync(fp);
        const enc = isEncryptedFile(name, dir);
        return { name, size: stat.size, sizeReadable: getReadableSize(stat.size),
          mtime: stat.mtime.toISOString(), type: path.extname(name).toLowerCase(),
          emoji: enc ? '🔒' : getFileEmoji(name), encrypted: enc,
          originalName: enc ? getOriginalName(name) : name };
      }).sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
  } catch (e) { return []; }
}

// ==================== multipart 解析 ====================
function parseMultipartBody(buffer, boundary) {
  const marker = Buffer.from('--' + boundary);
  const parts = [];
  let start = buffer.indexOf(marker) + marker.length;
  while (start < buffer.length) {
    let pos = start;
    if (buffer[pos] === 13) pos += 2;
    const headerEnd = buffer.indexOf('\r\n\r\n', pos);
    if (headerEnd === -1) break;
    const headerStr = buffer.slice(pos, headerEnd).toString();
    const bodyStart = headerEnd + 4;
    const next = buffer.indexOf(marker, bodyStart);
    if (next === -1) {
      const endB = buffer.indexOf(Buffer.from('--' + boundary + '--'), bodyStart);
      if (endB !== -1) {
        let end = endB; if (buffer[end - 2] === 13) end -= 2;
        parts.push({ h: headerStr, d: buffer.slice(bodyStart, end) });
      }
      break;
    }
    let end = next; if (buffer[end - 2] === 13) end -= 2;
    parts.push({ h: headerStr, d: buffer.slice(bodyStart, end) });
    start = next + marker.length;
  }
  return parts.map(p => {
    const disp = p.h.match(/Content-Disposition:[^\n]+/i)?.[0] || '';
    const nm = disp.match(/name="([^"]*)"/);
    const fn = disp.match(/filename="([^"]*)"/);
    const ct = (p.h.match(/Content-Type:\s*([^\r\n]+)/i) || [])[1] || 'application/octet-stream';
    return { name: nm?.[1] || '', data: p.d, filename: fn?.[1], contentType: ct };
  });
}

// ==================== 路由 ====================
function handleRequest(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Cookie');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const reqUrl = new URL(req.url, 'http://localhost');
  const pathname = reqUrl.pathname;
  const dir = getShareDir();
  const settings = getSettings();

  // 公开路径
  const pub = ['/api/status', '/api/health', '/api/qr', '/api/login', '/api/logout'];
  const isPub = pub.includes(pathname);

  if (!isPub && settings.password && !validateSession(getSessionId(req))) {
    if (pathname.startsWith('/api/')) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'Unauthorized' }));
    }
    return serveFile(req, res, 'login.html');
  }

  // 静态文件
  if (pathname === '/' || pathname === '') { res.writeHead(302, { Location: '/share' }); return res.end(); }
  if (pathname.startsWith('/admin')) { return serveFile(req, res, 'admin.html'); }
  if (pathname === '/share' || pathname === '/share.html') { return serveFile(req, res, 'share.html'); }

  // API 路由
  try {
    if (pathname === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({
        status: 'running', name: os.hostname() + ' 的文件共享',
        ips: getLocalIPs(), port: settings.port, hasPassword: !!settings.password,
        shareDir: dir, version: '1.0.0',
      }));
    }

    if (pathname === '/api/files') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(listFiles(dir)));
      }
      if (req.method === 'DELETE') {
        const name = reqUrl.searchParams.get('name');
        if (!name) { res.writeHead(400); return res.end(JSON.stringify({ error: '缺少文件名' })); }
        const fp = path.join(dir, path.basename(name));
        let ok = false;
        if (fs.existsSync(fp)) { fs.unlinkSync(fp); ok = true; }
        if (fs.existsSync(fp + ENC_META_EXT)) { fs.unlinkSync(fp + ENC_META_EXT); ok = true; }
        res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(ok ? { success: true } : { error: '文件不存在' }));
      }
    }

    if (pathname === '/api/settings') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(getSettings()));
      }
      if (req.method === 'POST') {
        let body = ''; req.on('data', c => { body += c; });
        req.on('end', () => {
          try {
            const s = JSON.parse(body);
            const old = getSettings();
            const updated = Object.assign({}, old, s);
            saveSettings(updated);
            if (updated.port !== old.port) {
              console.log('[LanShare] 端口变更，请手动重启服务生效');
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true }));
          } catch (e) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      }
    }

    if (pathname === '/api/upload' && req.method === 'POST') {
      const ct = req.headers['content-type'] || '';
      const encrypt = reqUrl.searchParams.get('encrypt');
      if (ct.includes('multipart/form-data')) {
        const bm = ct.match(/boundary=(.+)$/);
        if (!bm) { res.writeHead(400); return res.end(JSON.stringify({ error: '无效请求' })); }
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
          const parts = parseMultipartBody(Buffer.concat(chunks), bm[1].replace(/^"|"$/g, ''));
          const uploaded = [];
          for (const p of parts) {
            if (p.filename) {
              if (encrypt) {
                const r = encryptBuffer(p.data, encrypt);
                const encName = path.basename(p.filename) + '.enc';
                fs.writeFileSync(path.join(dir, encName), r.encrypted);
                fs.writeFileSync(path.join(dir, encName + ENC_META_EXT), JSON.stringify(r.meta));
                uploaded.push(encName);
              } else {
                fs.writeFileSync(path.join(dir, path.basename(p.filename)), p.data);
                uploaded.push(path.basename(p.filename));
              }
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ success: true, files: uploaded }));
        });
        return;
      }
      const name = reqUrl.searchParams.get('name') || ('file_' + Date.now());
      const fp = path.join(dir, path.basename(name));
      const ws = fs.createWriteStream(fp);
      req.pipe(ws);
      ws.on('finish', () => {
        if (encrypt) {
          try {
            const data = fs.readFileSync(fp);
            const r = encryptBuffer(data, encrypt);
            fs.writeFileSync(fp + '.enc', r.encrypted);
            fs.writeFileSync(fp + '.enc' + ENC_META_EXT, JSON.stringify(r.meta));
            fs.unlinkSync(fp);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true, file: name + '.enc', encrypted: true }));
          } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: e.message }));
          }
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ success: true, file: name }));
        }
      });
      return;
    }

    if (pathname === '/api/upload-text' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const { text, encrypt } = JSON.parse(body);
          if (!text || !text.trim()) { res.writeHead(400); return res.end(JSON.stringify({ error: '文本为空' })); }
          const name = 'shared-text-' + Date.now() + '.txt';
          if (encrypt) {
            const r = encryptBuffer(Buffer.from(text, 'utf-8'), encrypt);
            const encName = name + '.enc';
            fs.writeFileSync(path.join(dir, encName), r.encrypted);
            fs.writeFileSync(path.join(dir, encName + ENC_META_EXT), JSON.stringify(r.meta));
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true, file: encName }));
          } else {
            fs.writeFileSync(path.join(dir, name), text, 'utf-8');
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true, file: name }));
          }
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }

    if (pathname === '/api/download') {
      const filename = reqUrl.searchParams.get('name');
      const decryptPass = reqUrl.searchParams.get('decrypt');
      if (!filename) { res.writeHead(400); return res.end(JSON.stringify({ error: '缺少文件名' })); }
      const fp = path.join(dir, path.basename(filename));
      if (!fs.existsSync(fp)) { res.writeHead(404); return res.end(JSON.stringify({ error: '文件不存在' })); }
      if (isEncryptedFile(filename, dir)) {
        if (!decryptPass) { res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: '需要解密密码', encrypted: true })); }
        try {
          const meta = JSON.parse(fs.readFileSync(fp + ENC_META_EXT, 'utf-8'));
          const decrypted = decryptBuffer(fs.readFileSync(fp), meta, decryptPass);
          const orig = getOriginalName(filename);
          res.writeHead(200, { 'Content-Type': getMimeType(orig), 'Content-Length': decrypted.length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(orig)}` });
          return res.end(decrypted);
        } catch (e) {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: '密码错误或文件损坏', encrypted: true }));
        }
      }
      const stat = fs.statSync(fp);
      res.writeHead(200, { 'Content-Type': getMimeType(filename), 'Content-Length': stat.size, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}` });
      return fs.createReadStream(fp).pipe(res);
    }

    if (pathname === '/api/login' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const { password } = JSON.parse(body);
          if (password === getSettings().password) {
            const sid = createSession();
            res.setHeader('Set-Cookie', `lan_share_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}`);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true }));
          } else {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: '密码错误' }));
          }
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '请求格式错误' }));
        }
      });
      return;
    }

    if (pathname === '/api/logout') {
      const sid = getSessionId(req);
      if (sid) sessions.delete(sid);
      res.setHeader('Set-Cookie', 'lan_share_sid=; Path=/; HttpOnly; Max-Age=0');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ success: true }));
    }

    if (pathname === '/api/qr') {
      const text = reqUrl.searchParams.get('text') || '';
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ qrUrl: `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(text)}` }));
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  } catch (e) {
    console.error('[LanShare]', e);
    if (!res.headersSent) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
  }
}

// ==================== 静态文件服务 ====================
function serveFile(req, res, filename) {
  const fp = path.join(PUBLIC_DIR, filename);
  if (!fs.existsSync(fp)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<h1>404</h1>');
  }
  res.writeHead(200, { 'Content-Type': getMimeType(filename) });
  fs.createReadStream(fp).pipe(res);
}

// ==================== 启动 ====================
async function main() {
  console.log('\n  📡  LAN Share Web  v1.0.0\n');

  let settings = getSettings();
  let targetPort = settings.port;

  // 检查端口，不可用则自动寻找
  const { isPortAvailable } = require('./lib/network');
  if (!(await isPortAvailable(targetPort))) {
    console.log('  ⚠  端口 ' + targetPort + ' 被占用，自动寻找可用端口...');
    targetPort = await findAvailablePort(targetPort);
    settings.port = targetPort;
    saveSettings(settings);
  }

  console.log('  ✅ 端口: ' + targetPort);

  const shareDir = getShareDir();
  console.log('  📁 共享目录: ' + shareDir);

  if (settings.password) {
    console.log('  🔐 密码保护: 已启用');
  }

  // 创建服务器
  server = http.createServer(handleRequest);
  connections = new Set();
  server.on('connection', c => { connections.add(c); c.on('close', () => connections.delete(c)); });
  server.on('error', e => { console.error('  ❌', e.message); process.exit(1); });

  server.listen(targetPort, '0.0.0.0', () => {
    const ips = getLocalIPs();
    console.log('\n  ┌──────────────────────────────────────────┐');
    console.log('  │  🌐 局域网访问地址                         │');
    console.log('  ├──────────────────────────────────────────┤');
    for (const ip of ips) {
      console.log(`  │  http://${ip.address}:${targetPort}/share`.padEnd(48) + '│');
    }
    console.log('  ├──────────────────────────────────────────┤');
    console.log('  │  ⚙  管理后台                              │');
    for (const ip of ips) {
      console.log(`  │  http://${ip.address}:${targetPort}/admin`.padEnd(48) + '│');
    }
    console.log('  ├──────────────────────────────────────────┤');
    console.log('  │  📱 手机扫码访问 (share页有二维码)          │');
    console.log('  └──────────────────────────────────────────┘');
    console.log('\n  按 Ctrl+C 停止服务\n');
  });
}

// 优雅退出
process.on('SIGINT', () => {
  console.log('\n  正在关闭服务...');
  connections.forEach(c => c.destroy());
  if (server) server.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  connections.forEach(c => c.destroy());
  if (server) server.close();
  process.exit(0);
});

main().catch(e => { console.error(e); process.exit(1); });
