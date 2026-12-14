#!/usr/bin/env node
// jam-chrome CLI —— 支持多端口物理隔离（--profile / --port）与单桥多浏览器路由
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set(['--profile', '--port', '--client', '--browser', '--since', '--only']);
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE_FLAGS.has(a)) { i++; continue; }
  if (a.startsWith('--')) continue;
  positional.push(a);
}
const cmd = positional[0];
const flag = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? (argv[i + 1]?.startsWith('--') ? true : argv[i + 1]) : d;
};
const has = (k) => argv.includes(k);

// 全局 profile / port 必须在导入 paths.js 之前写入环境变量，确保全模块口径一致
const cliProfile = flag('--profile', '');
const cliPort = flag('--port', '');
if (cliProfile && cliProfile !== true) process.env.JAM_CHROME_PROFILE = String(cliProfile);
if (cliPort && cliPort !== true) process.env.JAM_CHROME_PORT = String(cliPort);

const {
  readBridgeInfo,
  DEFAULT_PORT,
  PROFILE,
  HOME,
  AUDIT_FILE,
  LOG_FILE,
  manifestExtensionId,
} = await import('./lib/paths.js');
const { VERSION } = await import('./lib/version.js');
const { compat, compatNote } = await import('../extension/compat.js');

switch (cmd) {
  case 'mcp': {
    const { startMcpServer } = await import('./mcp-server.js');
    await startMcpServer({ client: flag('--client', 'unknown'), port: DEFAULT_PORT, profile: PROFILE });
    break;
  }

  case 'bridge': {
    const { startBridge } = await import('./bridge.js');
    startBridge({
      port: DEFAULT_PORT,
      profile: PROFILE,
      foreground: has('--foreground'),
      keepAlive: has('--keepalive'),
      logToFile: has('--log-file'),
    });
    break;
  }

  case 'call': {
    const toolName = positional[1];
    const rawJson = positional[2] || '{}';
    if (!toolName) {
      console.error('用法：jam-chrome call <工具名> [JSON参数] [--profile <名>] [--port <端口>] [--browser <浏览器>]');
      process.exit(1);
    }
    if (toolName === 'learnings') {
      const { getLearnings, saveLearnings } = await import('./lib/learnings.js');
      const p = JSON.parse(rawJson);
      console.log(p.save != null ? saveLearnings(p.domain, p.save) : getLearnings(p.domain));
      break;
    }
    const { BridgeClient } = await import('./lib/rpc.js');
    const c = new BridgeClient({ client: 'cli', port: DEFAULT_PORT, profile: PROFILE });
    await c.connect();
    const params = JSON.parse(rawJson);
    const browser = flag('--browser', params.browser);
    if (toolName === 'upload' && params.path) {
      const buf = fs.readFileSync(params.path);
      const ext = path.extname(params.path).toLowerCase();
      params.type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[ext] || 'application/octet-stream';
      params.name = path.basename(params.path);
      params.base64 = buf.toString('base64');
      delete params.path;
    }
    try {
      const data = await c.call(toolName, params, { tabId: params.tabId, browser });
      if (data?.path && params.savePath) {
        fs.mkdirSync(path.dirname(params.savePath), { recursive: true });
        fs.renameSync(data.path, params.savePath);
        console.log(`${Math.round((data.bytes || 0) / 1024)}KB → ${params.savePath}`);
        process.exit(0);
      }
      if (data?.base64) {
        const out = params.savePath || path.join(process.cwd(), `download-${Date.now()}`);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, Buffer.from(data.base64, 'base64'));
        console.log(`${Math.round(data.bytes / 1024)}KB ${data.ct} → ${out}`);
        process.exit(0);
      }
      if (data?.dataUrl) {
        const out = params.savePath || path.join(process.cwd(), `screenshot-${Date.now()}.png`);
        fs.writeFileSync(out, Buffer.from(data.dataUrl.split(',')[1], 'base64'));
        console.log(out);
        process.exit(0);
      }
      const text = typeof data === 'string' ? data : (data.text ?? JSON.stringify(data, null, 2));
      process.stdout.write(text + '\n', () => process.exit(0));
      break;
    } catch (e) {
      console.error(`[${e.code || 'INTERNAL'}] ${e.message}`);
      process.exit(1);
    }
  }

  case 'install': {
    const { install } = await import('./install.js');
    await install({ yes: !has('--dry-run'), only: flag('--only', null), port: DEFAULT_PORT });
    break;
  }

  case 'doctor':
    await doctor();
    break;

  case 'extension':
    printExtension();
    if (has('--reveal')) revealExtensionDir();
    break;

  case 'audit': {
    const n = Number(flag('-n', 30));
    const lines = fs.existsSync(AUDIT_FILE) ? fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').slice(-n) : [];
    if (!lines.length) console.log('还没有审计记录。');
    for (const l of lines) {
      const e = JSON.parse(l);
      console.log(`${e.t.slice(11, 19)}  ${(e.ev + '        ').slice(0, 8)} ${e.browser ? `[${e.browser}] ` : ''}${e.cmd || ''} ${e.ok === false ? '✗ ' + (e.error || '') : ''}`);
    }
    break;
  }

  default:
    console.log(`jam-chrome v${VERSION} — 支持多浏览器并发会话绑定、用途说明标注与多端口隔离的 Chrome/Edge MCP

  jam-chrome install [--dry-run] [--only <client>]     自动探测并写入本机 Agent 的 MCP 配置（先备份）
  jam-chrome mcp [--profile <名>] [--port 8910]        启动 MCP server
  jam-chrome bridge [--profile <名>] [--port 8910]     启动本地桥（默认端口 ${DEFAULT_PORT}）
  jam-chrome doctor [--profile <名>] [--port 8910]     诊断连接与所有在线浏览器
  jam-chrome call browsers '{"action":"list"}'         查看当前连入桥的全部浏览器与用途说明
  jam-chrome extension [--reveal]                      打印 jam-chrome 扩展目录
  jam-chrome audit [-n 30]                             查看最近浏览器操作记录

当前 Profile: ${PROFILE || 'default'} · 端口: ${DEFAULT_PORT} · 配置目录: ${HOME}`);
}

async function doctor() {
  const ok = (s) => console.log(`  ✅ ${s}`);
  const bad = (s, fix) => { console.log(`  ❌ ${s}`); if (fix) console.log(`     → ${fix}`); };

  console.log(`\njam-chrome v${VERSION} 体检（Profile: ${PROFILE || 'default'} · 目标端口: ${DEFAULT_PORT}）\n`);

  console.log('配置目录');
  fs.existsSync(HOME) ? ok(HOME) : bad(`${HOME} 不存在`, '首次运行 mcp 或 bridge 会自动创建');

  console.log('\n桥');
  let info = readBridgeInfo();
  let alive = false;
  if (info && Number(info.port) === DEFAULT_PORT) {
    try { process.kill(info.pid, 0); alive = true; } catch {}
  }
  if (!alive) {
    console.log(`  ·  桥没在跑（端口 ${DEFAULT_PORT}），先拉起来再探…`);
    const { tryStartBridge } = await import('./lib/rpc.js');
    tryStartBridge({ port: DEFAULT_PORT, profile: PROFILE });
    const until = Date.now() + 6000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 300));
      info = readBridgeInfo();
      if (info?.pid && Number(info.port) === DEFAULT_PORT) {
        try { process.kill(info.pid, 0); alive = true; break; } catch {}
      }
    }
    if (!alive) {
      bad('桥拉不起来', `检查 ${LOG_FILE} 或端口 ${DEFAULT_PORT} 是否被占用`);
    }
  }
  if (alive) {
    ok(`pid ${info.pid} · 端口 ${info.port} · 起于 ${info.startedAt ? new Date(info.startedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '?'}`);
    const r = await probe(info);
    r.ok ? ok(`握手正常${r.extensionOnline ? ` · 已在线浏览器 ${r.extensions.length} 台` : ''}`) : bad('握手失败：' + r.error);
    if ((r.extensions || []).length) {
      console.log(`  ℹ️  已连入本桥的浏览器列表（端口 ${info.port}）：`);
      for (const e of r.extensions) {
        console.log(`       #${e.index} ${e.primary ? '→' : ' '} ${e.name} (id:${e.id} · Chrome ${e.chrome} · 扩展 v${e.version}${e.headless ? ' · headless' : ''})`);
        if (e.note) console.log(`          用途：${e.note}`);
      }
    }
    if (r.ok && !r.extensionOnline) {
      bad(`暂无浏览器扩展连到端口 ${info.port}`,
        `请在目标浏览器中加载 jam-chrome 扩展（目录见下方），点工具栏 jam-chrome 图标，确认端口设为 ${info.port} 后点「保存并重连」。`);
    }
  }

  console.log('\njam-chrome 扩展');
  const mf = path.join(ROOT, 'extension', 'manifest.json');
  fs.existsSync(mf)
    ? ok(`${path.join(ROOT, 'extension')}（固定扩展 ID: ${manifestExtensionId() || '?'}）`)
    : bad('扩展目录缺失');

  console.log('\n日志');
  console.log(`  桥日志   ${LOG_FILE}`);
  console.log(`  操作审计 ${AUDIT_FILE}\n`);
}

function probe(info) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${info.port}`);
    const t = setTimeout(() => { ws.close(); resolve({ ok: false, error: '超时' }); }, 3000);
    ws.onerror = () => { clearTimeout(t); resolve({ ok: false, error: '连接被拒' }); };
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', role: 'agent', token: info.token, client: 'doctor', v: 1 }));
    ws.onmessage = (ev) => {
      clearTimeout(t);
      const m = JSON.parse(ev.data);
      ws.close();
      resolve(m.type === 'welcome'
        ? { ok: true, extensionOnline: m.extensionOnline, extensionVersion: m.extensionVersion, extensionProtocol: m.extensionProtocol, versionMismatch: m.versionMismatch, extensions: m.extensions || [] }
        : { ok: false, error: JSON.stringify(m) });
    };
  });
}

function printExtension() {
  const dir = path.join(ROOT, 'extension');
  console.log(`
jam-chrome 扩展加载步骤：
  1. 在目标浏览器打开 chrome://extensions，开启右上角「开发者模式」
  2. 点击「加载已解压的扩展程序」，选择目录：
     ${dir}
  3. 点浏览器工具栏 jam-chrome 图标打开侧栏，按需设置「浏览器别名」与「桥端口」（默认 8910，不与指纹浏览器 8899 冲突）
`);
}

function revealExtensionDir() {
  const dir = path.join(ROOT, 'extension');
  try {
    if (process.platform === 'win32') spawn('explorer', ['/select,' + dir], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', ['-R', dir], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [path.dirname(dir)], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}
