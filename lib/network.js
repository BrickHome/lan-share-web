// 网络工具 — 多网卡 IPv4 检测
'use strict';
const os = require('os');
const net = require('net');

function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const result = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const addr of addrs) {
      if (!addr.internal && addr.family === 'IPv4') {
        result.push({ name, address: addr.address });
      }
    }
  }
  return result;
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '0.0.0.0', () => {
      server.close();
      resolve(true);
    });
  });
}

async function findAvailablePort(startPort) {
  let port = startPort;
  while (port < startPort + 100) {
    if (await isPortAvailable(port)) return port;
    port++;
  }
  throw new Error('无法找到可用端口 (尝试范围: ' + startPort + ' - ' + (port - 1) + ')');
}

module.exports = { getLocalIPs, isPortAvailable, findAvailablePort };
