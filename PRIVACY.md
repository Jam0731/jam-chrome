# Privacy Policy — jam-chrome

_Last updated: 2026-12-14_

**jam-chrome** is an open-source, 100% local-first browser extension and MCP bridge for Chrome, Microsoft Edge, and Chromium-based browsers.

## 1. Local-Only Communication
- The extension connects **exclusively** to the local loopback bridge running on your own machine (`ws://127.0.0.1:<port>`, default `8910`).
- It **never** sends browsing history, page content, cookies, credentials, screenshots, or telemetry to any remote server operated by the authors or third parties.

## 2. Data Stored Locally
All preferences and operational metadata are stored solely on your own device:
- **Browser Extension Storage (`chrome.storage.local` / `chrome.storage.session`)**: Your chosen browser alias, browser usage description (`note`), bridge port configuration, controlled tab slots, and temporary UI status indicators.
- **Local User Directory (`~/.jam-chrome/`)**: Local bridge runtime info (`bridge.json`), browser alias/purpose registry (`browser-names.json`), local audit log (`audit.jsonl`), and user-maintained site learnings (`learnings/`).

## 3. Sensitive Information & Human-in-the-Loop Protection
- Sensitive fields (such as password inputs and credential headers) are redacted before logging or returning to local AI agents.
- High-risk operations (CAPTCHAs, logins, OTPs, payments) are handed back to the user via an interactive confirmation prompt rather than automated silently.

## 4. Third-Party Sharing & Monetization
- We do **not** collect, sell, rent, or transfer any user data to third parties.
- We do **not** embed analytics, trackers, or advertising SDKs.

## 5. Contact & Source Code
jam-chrome is open-source under the MIT License. You can inspect every line of code or report privacy issues at:
https://github.com/Jam0731/jam-chrome

---

# 隐私政策（中文）

**jam-chrome** 是一款开源、完全本地运行的 Chrome / Edge 浏览器扩展与 MCP 本地桥接工具。

1. **仅限本机回环通信**：扩展只与你本机 `127.0.0.1` 端口上的本地桥通信，不向开发者或任何第三方服务器上传浏览历史、网页正文、Cookie、账号密码、截图或遥测数据。
2. **数据仅存于本地**：你设置的浏览器别名、使用说明、绑定端口、受控标签页信息及站点经验笔记全部仅保存在你本机浏览器存储和 `~/.jam-chrome/` 目录中。
3. **敏感信息保护与人工接管**：扩展对密码框及常见凭据字段做脱敏处理；遇到登录、验证码、支付等高风险步骤时交回用户本人操作。
4. **零广告、零追踪、零数据出售**：不包含任何统计 SDK、广告代码或第三方数据共享。
