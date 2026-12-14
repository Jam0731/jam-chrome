# 给 AI Agent 看的 jam-chrome 安装说明书

用户发给你这个链接，是想让你帮他一步步安装并配置 **jam-chrome**（支持 Chrome / Microsoft Edge / 任意指纹浏览器多开并发操控的 MCP + 浏览器扩展 + Agent Skill）。

请按以下 4 步执行（全程对用户用简洁大白话说明进度）：

## 第 1 步：检查 Node.js 版本（需要 Node ≥ 20）
在终端执行：
```bash
node -v
```
若未安装或版本低于 20，请提示用户先去 https://nodejs.org 安装 LTS 版本。

## 第 2 步：安装 jam-chrome 本地端并自动配置 MCP
推荐直接拉取仓库安装（或待发布 npm 后使用 `npx jam-chrome install`）：
```bash
git clone https://github.com/Jam0731/jam-chrome.git ~/.jam-chrome-app
cd ~/.jam-chrome-app
npm install
node src/cli.js install
```
`install` 会自动探测本机已安装的 Antigravity、Claude Code、Codex CLI、Cursor、Windsurf、Cline 等 20+ Agent，**先备份原配置再写入 `jam-chrome`**。

## 第 3 步：安装开源 Skill（可选但强烈推荐）
```bash
npx skills add Jam0731/jam-chrome
```
装完后 Agent 会自动遵守「先查每个浏览器用途说明 → 锁定会话 → 后台标签页操作」的铁律。

## 第 4 步：引导用户在浏览器加载扩展并标注用途
浏览器的安全机制不允许脚本静默装扩展，请提示用户：
1. 在 Chrome / Edge / 指纹浏览器地址栏打开 `chrome://extensions`（Edge 为 `edge://extensions`）→ 开启「开发者模式」→ 点击「加载已解压的扩展程序」，选择 `~/.jam-chrome-app/extension`（或从 Releases 下载解压后的 `jam-chrome-extension` 目录）；
2. 点击工具栏上的 **纯白缅因小猫** 图标打开侧栏，给每台浏览器填写**别名**与**使用说明**（告诉 Agent 什么任务该用这台浏览器），点击「保存并重连」；
3. 重启 Agent，运行 `node ~/.jam-chrome-app/src/cli.js doctor` 验证桥和扩展全部变绿即可！
