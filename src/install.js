// jam-chrome 一键安装器：自动探测本机 AI Agent（Antigravity / Claude Code / Codex / Cursor 等），
// 备份原配置后写入 jam-chrome MCP 配置，并打开本地安装引导页。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const H = os.homedir();
const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';

const REPO = 'https://github.com/Jam0731/jam-chrome';
const FROM_NPM = ROOT.includes(`${path.sep}node_modules${path.sep}`);

function appData() {
  if (WIN) return process.env.APPDATA || path.join(H, 'AppData', 'Roaming');
  if (MAC) return path.join(H, 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || path.join(H, '.config');
}

const SPEC = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'agents.json'), 'utf8'));

const expand = (p) => p
  .replace(/^~/, H)
  .replace(/^\$APPDATA/, appData())
  .split('/').join(path.sep);

function knownAgents() {
  return SPEC.agents.map((a) => ({
    ...a,
    file: a.paths.map(expand).find((f) => fs.existsSync(f)) || null,
  }));
}

function discover(knownFiles) {
  const out = [];
  const claimed = new Set();
  for (const a of SPEC.agents) {
    for (const f of a.paths.map(expand)) {
      claimed.add(f);
      claimed.add(path.dirname(f));
    }
  }
  let entries = [];
  try { entries = fs.readdirSync(H, { withFileTypes: true }); } catch { return out; }

  for (const e of entries) {
    if (!e.isDirectory() || !e.name.startsWith('.')) continue;
    if (SPEC._discovery.skipDirs.includes(e.name)) continue;
    for (const fname of SPEC._discovery.filenames) {
      const f = path.join(H, e.name, ...fname.split('/'));
      if (knownFiles.has(f) || claimed.has(f) || claimed.has(path.dirname(f))) continue;
      if (!fs.existsSync(f) || out.some((o) => o.file === f)) continue;
      if (!looksLikeMcp(f)) continue;
      out.push({
        name: e.name.replace(/^\./, ''),
        client: e.name.replace(/^\./, ''),
        kind: f.endsWith('.toml') ? 'toml' : 'json',
        file: f,
        discovered: true,
      });
    }
  }
  return out;
}

function pad(s, width) {
  let w = 0;
  for (const ch of s) w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  return s + ' '.repeat(Math.max(0, width - w));
}

function looksLikeMcp(f) {
  try {
    const raw = fs.readFileSync(f, 'utf8');
    if (!/"mcpServers"|\[mcp_servers/.test(raw)) return false;
    if (f.endsWith('.json')) JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

function nodeBin() {
  try {
    const out = execFileSync(WIN ? 'where' : 'which', ['node'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
    if (first && fs.existsSync(first) && !/[\\/]v?\d+\.\d+\.\d+[\\/]/.test(first)) return first;
  } catch {}
  return process.execPath;
}

function launcher(client, port = 8910) {
  if (FROM_NPM) return { command: WIN ? 'npx.cmd' : 'npx', args: ['-y', 'jam-chrome', 'mcp', '--port', String(port), '--client', client] };
  return { command: nodeBin(), args: [path.join(ROOT, 'src', 'cli.js'), 'mcp', '--port', String(port), '--client', client] };
}

export async function install({ yes = true, only = null, port = 8910 } = {}) {
  console.log('\n🐱 jam-chrome 安装\n');

  const all = knownAgents().filter((a) => a.file);
  const discovered = discover(new Set(all.map((a) => a.file)));
  let found = [...all, ...discovered];

  if (only) {
    found = found.filter((a) => a.client === only);
    if (!found.length) {
      console.log(`  这台机器上没找到 ${only}。检测到的有：${[...all, ...discovered].map((a) => a.client).join(' / ') || '（无）'}\n`);
      return;
    }
  }

  if (!found.length) {
    console.log('  没在这台机器上找到任何 agent 的 MCP 配置。\n');
    console.log('  请把下面这段手动填进你的 agent MCP 配置文件：\n');
    console.log('    ' + JSON.stringify({ mcpServers: { 'jam-chrome': launcher('custom', port) } }, null, 2).split('\n').join('\n    '));
    console.log('');
    printExtensionStep();
    const g = writeGuide([]);
    console.log(`  引导页：${g}`);
    openInBrowser(g);
    return;
  }

  console.log('检测到这些 agent：');
  const plan = [];
  const rows = [];
  for (const t of found) {
    const done = alreadyConfigured(t);
    const tag = t.discovered ? ' (自动发现)' : '';
    console.log(`  ${done ? '·' : '+'} ${pad(t.name + tag, 26)} ${done ? '已配置，跳过' : '将写入 MCP 配置'}`);
    if (!done) plan.push(t);
    else rows.push({ name: t.name, ok: true, written: false, status: '已配置 · 未改动' });
  }

  if (!plan.length) {
    console.log('\n所有检测到的 agent 都已经配好了。');
  } else {
    console.log(`\n将修改 ${plan.length} 个配置文件，每个都会先备份成 <文件名>.bak-<时间戳>。`);
    if (!yes) {
      console.log('\n（--dry-run：只看不写。去掉它重跑就会写入）\n');
      printExtensionStep();
      return;
    }
    let ok = 0;
    for (const t of plan) {
      try {
        const backup = `${t.file}.bak-${Date.now()}`;
        fs.copyFileSync(t.file, backup);
        t.kind === 'json' ? writeJson(t, port) : writeToml(t, port);
        console.log(`  ✅ ${t.name}（原文件已备份为 ${path.basename(backup)}）`);
        rows.push({ name: t.name, ok: true, written: true, status: '已写入 · 已备份' });
        ok++;
      } catch (e) {
        console.log(`  ❌ ${t.name}：${e.message}`);
        rows.push({ name: t.name, ok: false, written: false, status: '写入失败 · 见终端' });
      }
    }
    if (ok) console.log(`\n${ok} 个 agent 配好了。重启 agent 后即可加载 jam-chrome MCP。`);
  }

  printExtensionStep();
  const guide = writeGuide(rows);
  console.log(`  引导页已生成：${guide}`);
  openInBrowser(guide);
  console.log('\n装完扩展后跑 `jam-chrome doctor` 验证；安装开源 Skill 可运行：npx skills add Jam0731/jam-chrome');
  console.log(`开源仓库：${REPO}\n`);
}

function printExtensionStep() {
  console.log('\n还差一步：在 Chrome / Edge / 指纹浏览器里加载 jam-chrome 扩展（开发者模式）');
  console.log(`  • 扩展目录：${path.join(ROOT, 'extension')}`);
  console.log('  • 打开 chrome://extensions（或 edge://extensions）→ 开启「开发者模式」→「加载已解压的扩展程序」选中上方目录');
  console.log('  • 装好后点纯白缅因小猫图标打开侧栏，给每台浏览器写上「别名」和「使用说明」即可。');
}

function alreadyConfigured(t) {
  try {
    return fs.readFileSync(t.file, 'utf8').includes('jam-chrome');
  } catch {
    return false;
  }
}

function writeJson(t, port) {
  const raw = fs.readFileSync(t.file, 'utf8');
  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (e) {
    throw new Error(`这个文件不是合法 JSON（${e.message}），不敢动它`);
  }
  cfg.mcpServers = cfg.mcpServers || {};
  cfg.mcpServers['jam-chrome'] = launcher(t.client, port);
  fs.writeFileSync(t.file, JSON.stringify(cfg, null, 2) + '\n');
}

function writeToml(t, port) {
  const l = launcher(t.client, port);
  const block = [
    '',
    '# --- jam-chrome (由 jam-chrome install 添加) ---',
    '[mcp_servers.jam-chrome]',
    `command = ${JSON.stringify(l.command)}`,
    `args = [${l.args.map((a) => JSON.stringify(a)).join(', ')}]`,
    '',
  ].join('\n');
  const prev = fs.readFileSync(t.file, 'utf8');
  fs.writeFileSync(t.file, prev + (prev.endsWith('\n') ? '' : '\n') + block);
}

export function extensionId() {
  try {
    const key = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension', 'manifest.json'), 'utf8')).key;
    if (!key) return null;
    const hex = crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
    return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
  } catch {
    return null;
  }
}

function writeGuide(rows = []) {
  const dir = path.join(os.tmpdir(), 'jam-chrome');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'install.html');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const icon = fs.readFileSync(path.join(ROOT, 'extension', 'icons', 'icon128.png')).toString('base64');
  const ok = rows.filter((r) => r.ok).length;
  const agentRows = rows.length
    ? rows.map((r) => `<div class="agent"><span class="dot ${r.ok ? 'ok' : 'bad'}"></span><span class="nm">${esc(r.name)}</span><span class="st">${esc(r.status)}</span></div>`).join('\n')
    : '<div class="agent"><span class="dot bad"></span><span class="nm">未自动检测到 Agent 配置</span><span class="st">请查看终端手动配置片段</span></div>';

  const html = fs.readFileSync(path.join(ROOT, 'src', 'guide.html'), 'utf8')
    .replaceAll('{{ICON}}', icon)
    .replaceAll('{{VERSION}}', esc(version))
    .replaceAll('{{EXT_ID}}', esc(extensionId() || '（商店签名 ID）'))
    .replaceAll('{{AGENT_COUNT}}', `${ok} / ${rows.length}`)
    .replaceAll('{{AGENT_ROWS}}', agentRows)
    .replaceAll('{{REPO}}', REPO);
  fs.writeFileSync(file, html);
  return file;
}

function openInBrowser(target) {
  try {
    if (WIN) spawn('cmd', ['/c', 'start', '', target], { detached: true, stdio: 'ignore' }).unref();
    else if (MAC) spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}
