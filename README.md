# 📡 LAN Share

> 把电脑变成局域网文件服务器 · 浏览器扫码即传 · 零依赖纯 Node.js

[![Version](https://img.shields.io/badge/version-1.0.0-blue)](https://github.com)
[![Node](https://img.shields.io/badge/node-%3E%3D14-green)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-brightgreen)](LICENSE)

---

<p align="center"><img src="https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=https%3A%2F%2Fgithub.com" width="200" alt="QR"><br><em>手机扫码即可访问 — 无需安装 App</em></p>

## ✨ 功能

| | |
|---|---|
| 🚀 **一键启动** | `node server.js` 跑起来，同一 WiFi 下所有设备立即可访问 |
| 📁 **目录映射** | 指定任意文件夹作为共享根目录，实时同步文件变化 |
| 🔐 **AES-256 加密** | PBKDF2 密钥派生 + GCM 认证加密，密码错误拒绝解密 |
| 🔑 **密码保护** | 美观的登录页面，Session 保持 24 小时 |
| 📱 **文件二维码** | 每个文件独立二维码，手机扫码直达下载 |
| 🔗 **一键复制链接** | 文件下载链接一键复制到剪贴板 |
| 📝 **文本分享** | 粘贴即分享代码、日志、纯文本 |
| 🔍 **模糊搜索** | 文件列表即时过滤 |
| 📱 **响应式** | 手机 / 平板 / PC 均可流畅访问 |

## 🎬 快速开始

```bash
# 克隆项目
git clone https://github.com/your-username/lan-share-web.git
cd lan-share-web

# 启动（无需 npm install — 零依赖！）
node server.js
```

启动后终端输出：

```
  📡  LAN Share Web  v1.0.0

  ✅ 端口: 21520
  📁 共享目录: /path/to/data/files

  ┌──────────────────────────────────────────┐
  │  🌐 局域网访问地址                         │
  ├──────────────────────────────────────────┤
  │  http://192.168.1.5:21520/share           │
  ├──────────────────────────────────────────┤
  │  ⚙  管理后台                              │
  │  http://192.168.1.5:21520/admin           │
  └──────────────────────────────────────────┘

  按 Ctrl+C 停止服务
```

浏览器打开 `http://localhost:21520/admin` 进入管理后台，配置端口、密码、共享目录。

## 🏗 项目结构

```
lan-share-web/
├── server.js              # 主入口，HTTP 服务器 + 路由 + API
├── package.json           # npm 配置，零依赖
├── lib/
│   ├── encrypt.js         # AES-256-GCM 加密引擎
│   ├── settings.js        # 配置管理（JSON 持久化）
│   └── network.js         # IP 检测 + 端口检测
├── public/
│   ├── admin.html         # 管理后台（配置端口/密码/目录）
│   ├── share.html         # 访客分享页（浏览/上传/下载/搜索）
│   └── login.html         # 密码登录页
├── data/
│   ├── settings.json      # 运行时配置（自动创建）
│   └── files/             # 默认共享目录（自动创建）
└── README.md
```

## 📡 API 文档

所有端点以 `http://IP:PORT` 为基础路径：

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/status` | 服务器状态（IPs、端口、版本） |
| `GET` | `/api/files` | 文件列表（JSON） |
| `DELETE` | `/api/files?name=FILENAME` | 删除文件 |
| `POST` | `/api/upload` | 上传文件（multipart/form-data） |
| `POST` | `/api/upload-text` | 上传文本 `{ text, encrypt? }` |
| `GET` | `/api/download?name=FILENAME` | 下载文件 |
| `GET` | `/api/download?name=FILENAME&decrypt=PW` | 下载加密文件并解密 |
| `POST` | `/api/login` | 登录 `{ password }` → Set-Cookie |
| `POST` | `/api/logout` | 登出 |
| `GET` | `/api/settings` | 获取配置 |
| `POST` | `/api/settings` | 更新配置 |
| `GET` | `/api/qr?text=URL` | 生成二维码 URL |

### 加密文件下载流程

```
GET /api/download?name=report.pdf.enc
  → 403 { error: "需要解密密码", encrypted: true }

GET /api/download?name=report.pdf.enc&decrypt=mypassword
  → 200 (解密后流式返回原始文件)
  → 403 { error: "密码错误或文件损坏" }  ← 密码错误
```

## 🔐 安全设计

- **传输加密**：AES-256-GCM，每次加密独立随机生成 32 字节 Salt + 16 字节 IV
- **密钥派生**：PBKDF2-SHA256，210,000 次迭代
- **认证标签**：GCM 模式自带 16 字节 Auth Tag，防篡改
- **密码验证**：解密时 GCM 自动校验，密码错误直接抛异常，不做明文比对
- **Session 管理**：`crypto.randomBytes(32)` 生成 Session ID，24h 过期，HttpOnly Cookie

## ⚙ 配置

配置文件 `data/settings.json`（自动创建）：

```json
{
  "port": 21520,
  "password": "",
  "shareDir": "",
  "autoOpenBrowser": true
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `port` | number | 监听端口（被占用自动 +1 寻找可用） |
| `password` | string | 访问密码（空 = 无密码） |
| `shareDir` | string | 共享目录（空 = `data/files/`） |
| `autoOpenBrowser` | bool | 启动时自动打开浏览器 |

## 📄 License

MIT © 2024

---

<p align="center"><sub>Built with ❤️ using only Node.js built-in modules · No dependencies</sub></p>
