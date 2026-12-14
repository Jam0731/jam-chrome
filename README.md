<div align="center">

<img src="assets/logo.png" alt="jam-chrome 纯白缅因小猫 Logo" width="160" />

# jam-chrome

**让任何 AI Agent 同时操控你的 Chrome、Edge 与任意数量指纹浏览器——带着真实登录态、按用途自动选浏览器、永不抢麦、绝不串台。**

[![License: MIT](https://img.shields.io/badge/License-MIT-0284c7.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/Node-%E2%89%A520-16a34a.svg)](#快速安装)
[![Chrome & Edge MV3](https://img.shields.io/badge/Extension-Chrome%20%26%20Edge%20MV3-0f172a.svg)](#浏览器扩展安装)
[![Agent Skill](https://img.shields.io/badge/Agent%20Skill-Included-0284c7.svg)](#开源-skill)

<sub>一个本地 MCP Server + 一套 Chrome/Edge 通用扩展 + 一份开源 Agent Skill · 23 个浏览器工具 · 100% 本地 `127.0.0.1` 运行</sub>

</div>

---

## 我们能做什么？

如果你平时同时开着 **本地日常 Chrome / Edge** 和 **多台指纹浏览器（社媒矩阵、跨境电商、广告投放、多账号测试）**，传统浏览器 MCP 往往会撞上三个痛点：
1. **只能控一台浏览器**：开了指纹浏览器就必须停掉本地谷歌插件，否则 15 秒心跳一来回就随机抢麦；
2. **Agent 分不清哪个浏览器干什么活**：一不小心把个人 Gmail / Telegram 任务发进出海指纹环境，或把矩阵号动作发进主力浏览器；
3. **没有登录态 / 抢窗口焦点**：另起无头浏览器全是登录墙，或者一跑脚本就抢你手上的鼠标和当前标签页。

**`jam-chrome` 一次性把这些问题全解决：**

| 核心能力 | 说明 |
|---|---|
| **多浏览器并发不抢麦** | 多台 Chrome、Microsoft Edge、指纹浏览器可同时接入同一个 `8910` 主桥；每个 Agent 会话通过 `browsers(action:"use")` 锁死自己的目标浏览器，**彻底根治心跳抢麦**。目标离线时直接报 `BROWSER_OFFLINE`，**绝不静默串台到其他浏览器**。 |
| **给每台浏览器写「使用说明」** | 在扩展侧栏（或通过 `browsers(action:"describe")`）为每台浏览器写下**别名 + 使用说明（用途）**，例如：<br>• `本地谷歌` → “日常主力，已登录 Telegram 群、Gmail、调研工具；勿跑社媒矩阵”<br>• `指纹浏览器-US01` → “美国住宅 IP 环境，专用于出海社媒与广告后台”<br>Agent 动手前先调 `browsers(action:"list")`，**一眼看懂什么任务该用哪台浏览器**，且侧栏与 Agent 双向实时同步。 |
| **单桥多开 + 多端口物理隔离双模式** | 默认全部浏览器直连统一 `8910` 主桥最省事；如需极端物理隔离，也支持 `--profile <名> --port <端口>`（`8911`、`8912` 或任意自定义端口）多桥并行，在侧栏下拉一键切换。 |
| **真实登录态 + 后台静默操作** | 直接操控你正在用的浏览器，自带全部 Cookie 与登录态；默认在**后台标签页**干活，绝不抢你正在看的页面，并用彩色描边 + 侧栏时间线让你随时看清哪个 Agent 正在操作哪一页。 |
| **23 个全栈工具 + 站点经验回流** | 拿数据优先走网络层（`network` + `fetch` 自动翻页），做操作走 DOM 快照 + 批处理（`snapshot` + `act`），遇到高难度富文本支持 CDP 高保真输入，遇到验证码/扫码/支付自动 `ask` 交回给你本人操作，并支持 `learnings` 沉淀各站点经验。 |
| **20+ AI Agent & 开源 Skill 开箱即用** | 一键写入 Antigravity、Claude Code、Codex CLI、Cursor、Gemini CLI、Windsurf、Cline、Roo Code、Trae 等 20+ 主流 Agent 的 MCP 配置，并内置开源 `jam-chrome` Skill。 |

---

## 多浏览器按用途路由示例

```text
> browsers(action:"list")

当前有 2 台浏览器连着 jam-chrome 桥（端口 8910）：
  #1 [★当前会话已锁定] 本地谷歌 · id: 7a31bd0d · Chrome 158.0.0.0 · 扩展 v1.4.10 — 12 个标签页（Telegram Web | Gmail | Google）
     用途：日常主力浏览器，已登录 TG 群、Gmail、SEO 调研工具；负责查词、读消息与日常调研，不跑矩阵账号
  #2 指纹浏览器-US01 · id: e94c21ab · Chrome 156.0.0.0 · 扩展 v1.4.10 — 3 个标签页（X / Home | Ads Manager）
     用途：美国住宅 IP 指纹环境，专用于海外社媒运营与广告后台，不要登录个人账号
```

- **锁定本会话目标浏览器**：`browsers(action:"use", browser:"本地谷歌")`
- **给任意浏览器起别名并写使用说明**：`browsers(action:"describe", browser:"#2", name:"指纹浏览器-US01", note:"美国住宅 IP，海外社媒专用")`
- **单次跨浏览器查询（不改变主绑定）**：任意工具传 `browser:"本地谷歌"` 即可。

---

## 快速安装

### 方式 1：让你的 AI Agent 帮你一键装（最省事）

直接把下面这句话发给你的 AI Agent：

> 帮我安装 jam-chrome，照这份指南做：https://github.com/Jam0731/jam-chrome/blob/main/INSTALL-FOR-AGENTS.md

### 方式 2：手动 3 步安装

需要 **Node.js ≥ 20**。

```bash
# 1. 克隆并安装依赖
git clone https://github.com/Jam0731/jam-chrome.git
cd jam-chrome
npm install

# 2. 自动探测并写入本机所有 AI Agent 的 MCP 配置（写入前自动备份原文件）
node src/cli.js install

# 3. 装完浏览器扩展后体检验证
node src/cli.js doctor
```

---

## 浏览器扩展安装

支持 **Google Chrome、Microsoft Edge、Arc、Brave 以及各类 Chromium 内核指纹浏览器**（所有需要操控的浏览器都装同一份扩展即可）：

- **Chrome Web Store / Microsoft Edge Add-ons**：商店审核上架中，上架后点击「添加扩展」即可一键安装（商店包构建脚本见 `npm run pack`）。
- **现在立刻可用（开发者模式加载）**：
  1. 在 Chrome 打开 `chrome://extensions`（Edge 打开 `edge://extensions`）；
  2. 开启「**开发者模式**」；
  3. 点击「**加载已解压的扩展程序**」，选择本仓库下的 `extension/` 目录；
  4. 点击浏览器右上角的**纯白缅因小猫**图标打开侧栏 → 填上**浏览器别名**与**使用说明** → 点击「**保存并重连**」。

---

## 开源 Skill

本仓库内置标准开源 Skill（位于 [`skills/jam-chrome/SKILL.md`](skills/jam-chrome/SKILL.md)），让你的 AI Agent 自动遵循「先看每个浏览器的用途说明 → 锁定正确浏览器 → 后台标签页带 `tabId` 操作 → 优先网络层取数 → 验证码/支付交还人工」的最佳实践。

```bash
npx skills add Jam0731/jam-chrome
```

---

## 23 个内置 MCP 工具一览

| 分类 | 工具 | 说明 |
|---|---|---|
| **多浏览器路由** | `browsers` | `list` 查看所有在线浏览器（别名、用途说明、标签页摘要）；`use` 锁定会话目标；`describe` / `rename` 持久化修改别名与使用说明并双向同步侧栏 |
| **导航与标签页** | `tabs`、`navigate`、`wait`、`scroll` | 后台开标签页（支持 `label` 任务标记）、切页、关页、跳转、等待元素/网络空闲、懒加载滚动 |
| **DOM 交互与批处理** | `snapshot`、`click`、`type`、`select`、`fill`、`key`、`act` | 极简元素快照（`ref` 编号）、单步操作、整表填写、多步合并批处理 `act`（支持 `repeat` / `if` / `assert`） |
| **网络数据与读取** | `network`、`fetch`、`read_text`、`query`、`eval`、`screenshot` | 捕获页面真实 XHR/Fetch 接口、带登录态同源请求与自动翻页 `pages`、正文提取、选择器查询、必要时截图 |
| **文件与协作** | `upload`、`download`、`ask`、`status`、`learnings`、`reload` | 本地直传大文件、下载、验证码/登录/支付人工接管 `ask`、侧栏状态播报、站点经验读写 |

> 除 `learnings` 外，其余所有浏览器工具都支持可选参数 `browser`（传别名、`#序号`、短 ID 或 Chrome 版本号即可精准路由）。

---

## 打包商店发布包 & 开发者命令

```bash
# 运行自动化测试（单桥双浏览器抗心跳抢麦、用途说明双向同步、防串台、多端口隔离）
npm test

# 打包 Chrome Web Store & Microsoft Edge Add-ons 商店发布包（自动剔除 manifest 中的开发期 key）
npm run pack
```

打包产物会输出到 `dist/` 目录：
- `dist/jam-chrome-chrome-v1.4.10.zip`（适用于 Chrome Web Store）
- `dist/jam-chrome-edge-v1.4.10.zip`（适用于 Microsoft Edge Add-ons）
- `dist/store-listing.md`（中英文商店上架文案、全权限说明与隐私合规表）

---

## 隐私与安全

- **100% 本地运行**：扩展仅连接本机 `ws://127.0.0.1:<port>`，零远端服务器、零追踪、零数据上报。
- **敏感保护**：密码框与常见凭据自动脱敏；验证码、扫码登录、支付等敏感动作通过 `ask` 交由用户本人确认操作。
- 完整隐私政策见 [`PRIVACY.md`](PRIVACY.md)。

---

## 开源致谢 & 协议

本项目采用 **[MIT License](LICENSE)** 开源。

核心单浏览器 MCP/桥/扩展架构基于 MIT 开源项目 **[huashu-chrome](https://github.com/alchaincyf/huashu-chrome)**（by 花叔 `@alchaincyf`）深度二次开发与重构，在此基础上全新实现了**单桥多浏览器会话锁定路由（根治心跳抢麦）、浏览器别名与使用说明双向同步、多端口物理隔离、跨平台 Windows 锁修复、纯白缅因小猫视觉重塑与开源 Agent Skill**。
