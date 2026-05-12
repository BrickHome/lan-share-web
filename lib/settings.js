// 配置管理 — JSON 文件持久化
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_PORT = 21520;
const SETTINGS_FILE = path.join(__dirname, '..', 'data', 'settings.json');

function getDefaultSettings() {
  return {
    port: DEFAULT_PORT,
    password: '',
    shareDir: '',
    autoOpenBrowser: true,
  };
}

function getSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = fs.readFileSync(SETTINGS_FILE, 'utf-8');
      return Object.assign(getDefaultSettings(), JSON.parse(raw));
    }
  } catch (e) {
    console.error('[LanShare] 读取配置失败:', e.message);
  }
  return getDefaultSettings();
}

function saveSettings(settings) {
  const dir = path.dirname(SETTINGS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf-8');
}

function getShareDir() {
  const settings = getSettings();
  if (settings.shareDir && fs.existsSync(settings.shareDir)) {
    return settings.shareDir;
  }
  const defaultDir = path.join(__dirname, '..', 'data', 'files');
  if (!fs.existsSync(defaultDir)) fs.mkdirSync(defaultDir, { recursive: true });
  return defaultDir;
}

module.exports = { getDefaultSettings, getSettings, saveSettings, getShareDir, DEFAULT_PORT };
