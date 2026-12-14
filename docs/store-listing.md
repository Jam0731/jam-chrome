# jam-chrome 商店上架素材与权限说明（Chrome Web Store & Microsoft Edge Add-ons）

> 所有商店包由 `npm run pack` 自动生成（已自动剔除开发期 `manifest.json` 的 `"key"` 字段）：
> - Chrome 包：`dist/jam-chrome-chrome-v1.4.10.zip`
> - Edge 包：`dist/jam-chrome-edge-v1.4.10.zip`
> - Chrome 图标：`extension/icons/icon128.png`（128×128）
> - Edge 商店图标：`assets/store-icon-300.png`（300×300）
> - 商店主截图：`assets/promo-1280x800.png`（1280×800）
> - 商店小宣传图：`assets/promo-440x280.png`（440×280）
> - 隐私政策链接：`https://github.com/Jam0731/jam-chrome/blob/main/PRIVACY.md`
> - 官网 / 支持链接：`https://github.com/Jam0731/jam-chrome`

---

## 一、商品名称与简介

### 中文（zh_CN）
- **扩展名称**：`jam-chrome — 多浏览器 AI Agent 并发控制扩展`
- **简短说明（≤132 字）**：让 AI Agent 带着真实登录态并发操控多台 Chrome、Edge 与指纹浏览器，支持按用途说明自动选浏览器、后台静默操作与 100% 本地回环通信。
- **详细说明**：
  jam-chrome 是一款开源、完全运行于本机 `127.0.0.1` 的多浏览器 MCP 配套扩展，适用于 Antigravity、Claude Code、Codex CLI、Cursor、Windsurf、Cline 等 20+ 主流 AI Agent。

  核心特性：
  1. 多浏览器并发不抢麦：支持同时连接本地 Chrome、Microsoft Edge 与多台指纹浏览器，按 Agent 会话锁定目标浏览器，目标离线直接提醒，绝不误串台。
  2. 浏览器别名与使用说明（用途标注）：在侧栏给每台浏览器写清楚别名与用途说明（如“主力日常浏览器：TG/Gmail/调研”或“出海社媒专用环境”），Agent 动手前自动读取用途说明挑对浏览器。
  3. 后台静默运行、不抢焦点：默认在独立后台标签页完成网页读取、接口分析、表单填写与批处理，并用彩色描边与侧栏时间线透明展示每一步操作。
  4. 隐私与人工接管保障：仅连接本机回环桥，零远端服务器、零数据收集；密码框自动脱敏，遇到登录、验证码或支付步骤自动暂停并交由用户本人操作。

### English（en）
- **Name**: `jam-chrome — Multi-Browser AI Agent Bridge`
- **Short description (≤132 chars)**: Let AI agents control multiple Chrome, Edge & fingerprint browsers concurrently with real logins, purpose notes, and 100% local privacy.
- **Detailed description**:
  jam-chrome is an open-source, 100% local-first browser extension paired with the jam-chrome MCP server for Antigravity, Claude Code, Codex CLI, Cursor, Windsurf, Cline, and 20+ AI coding agents.

  Key Features:
  - Concurrent Multi-Browser Routing: Connect Chrome, Microsoft Edge, and multiple isolated browser profiles to one local bridge. Each agent session pins its target browser without heartbeat hijacking or cross-account mistakes.
  - Browser Alias & Purpose Notes: Label each browser in the side panel (e.g. "Main Browser: Gmail, research" vs. "Isolated Profile: Social Ops") so agents always pick the right browser for the job.
  - Non-Intrusive Background Tabs: Agents work in labeled background tabs without stealing window focus, with transparent visual borders and a live side-panel activity timeline.
  - Local-Only & Privacy-First: Communicates exclusively with `ws://127.0.0.1` on your machine. Zero remote servers, zero telemetry, credential redaction, and interactive human handoff for logins, CAPTCHAs, and payments.

---

## 二、审核必答：单用途说明 & 逐项权限理由（Single Purpose & Permission Justifications）

- **Single Purpose（单用途说明）**：
  Bridge the user's local Chromium browser(s) with a local-only MCP server (`127.0.0.1`) so user-authorized local AI agents can inspect pages, automate multi-step web workflows in background tabs, and route tasks across multiple labeled browser profiles.

| 权限 | 审核填写理由（English — Chrome & Edge 审核通用） |
|---|---|
| `tabs` | Required to list open tabs, create/manage labeled background tabs per agent session, and read tab titles/URLs without interrupting the user's active tab. |
| `tabGroups` | Used to color-group agent-controlled tabs visually so the user can clearly see which tabs are managed by local AI sessions. |
| `scripting` | Required to inject the lightweight snapshot/action helper and visual control overlay into user-authorized tabs when executing local MCP commands. |
| `storage` | Stores user preferences locally in the browser: browser alias, usage purpose note, local bridge port (`8910` default), controlled tab slots, and visual indicator toggles. |
| `alarms` | Keeps the MV3 service worker healthy and automatically recovers the local WebSocket link to `127.0.0.1` after browser sleep or idle suspension. |
| `offscreen` | Hosts the persistent local WebSocket connection to `ws://127.0.0.1` so MV3 service worker 30-second idle termination does not drop ongoing agent workflows. |
| `downloads` | Enables explicit user-requested file download commands when a page asset cannot be retrieved via in-page fetch. |
| `sidePanel` | Displays the jam-chrome dashboard: live agent activity timeline, online sessions, connection status, browser alias/purpose editor, and bridge port selector. |
| `notifications` | Sends a desktop notification when an agent calls `ask` to hand back a sensitive step (such as CAPTCHA, login, or payment confirmation) to the user. |
| `debugger` | Optional high-fidelity input mode (toggleable in the side panel, auto-detaches immediately after use) used only for strict rich-text editors, canvas clicks, or local file input attachment via CDP. |
| `<all_urls>` | Users automate diverse workflows across arbitrary self-hosted tools, dashboards, and websites they choose; host access is strictly triggered by local `127.0.0.1` MCP commands and supports user site allowlisting. |
| **Remote Code** | **No** — No remotely hosted code is executed; all scripts are bundled directly inside the extension package. |

---

## 三、上架后唯一需要补回源码的一行（重要！）

Chrome Web Store 和 Microsoft Edge Add-ons 审核通过后，会各自生成一个**正式 32 位商店扩展 ID**（例如 `abcdefghijklmnop...`）。
请把那两个正式 ID 填进 `src/lib/paths.js` 的 `trustedExtensionIds()` 数组里并提交推送，这样全球用户从 Chrome / Edge 商店装完扩展后，本地桥无需任何额外配置就会自动信任它！
