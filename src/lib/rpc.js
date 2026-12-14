// MCP server 侧的桥客户端：支持多 Profile / 多端口隔离 + browser 实例路由参数
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DEFAULT_PORT, PROFILE, LOCK_FILE, LOG_FILE, BRIDGE_FILE, readBridgeInfo, ensureHome } from './paths.js';
import { VERSION } from './version.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.js');

function makeSessionId(client) {
  const ppid = process.ppid;
  if (!ppid || ppid <= 1) return `${client}:r${Math.random().toString(36).slice(2, 10)}`;
  return `${client}:p${ppid}`;
}

export class BridgeClient {
  constructor({ client = 'unknown', sessionId, label, port = DEFAULT_PORT, profile = PROFILE, token, autoStart = true } = {}) {
    this.client = client;
    this.label = label;
    this.port = Number(port) || DEFAULT_PORT;
    this.profile = profile || '';
    this.directToken = token || null;
    this.autoStart = autoStart;
    this.pinnedSid = !!sessionId;
    this.sessionId = sessionId || makeSessionId(client);
    this.ws = null;
    this.seq = 0;
    this.waiting = new Map();
    this.extensionOnline = false;
    this.extensions = [];
    this.onEvent = () => {};
  }

  identify(client, label) {
    if (this.ws) return false;
    this.client = client;
    this.label = label;
    if (!this.pinnedSid) this.sessionId = makeSessionId(client);
    return true;
  }

  async connect({ timeoutMs = 15000 } = {}) {
    // 测试模式直接用显式 port + token 连指定桥
    if (this.directToken) {
      await this.#open({ port: this.port, token: this.directToken });
      return this;
    }
    const deadline = Date.now() + timeoutMs;
    let spawned = false;
    while (Date.now() < deadline) {
      const info = readBridgeInfo();
      const portMismatch = info && info.port && Number(info.port) !== this.port;
      if (info && !spawned && ((info.version && info.version !== VERSION) || portMismatch)) {
        stopBridge(info);
        if (this.autoStart) spawned = tryStartBridge({ port: this.port, profile: this.profile });
        await sleep(400);
        continue;
      }
      if (info) {
        try {
          await this.#open(info);
          return this;
        } catch {
          /* 桥信息陈旧，往下走去拉一个新的 */
        }
      }
      if (!spawned && this.autoStart) spawned = tryStartBridge({ port: this.port, profile: this.profile });
      await sleep(250);
    }
    const hintCmd = `node "${CLI}" doctor${this.profile ? ` --profile ${this.profile}` : ''} --port ${this.port}`;
    throw new Error(`连不上 jam-chrome 桥（端口 ${this.port}）。运行 ${hintCmd} 排查`);
  }

  #open(info) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port || this.port}`);
      const fail = (e) => reject(e instanceof Error ? e : new Error('桥连接失败'));
      const t = setTimeout(() => { ws.close(); fail(new Error('握手超时')); }, 4000);

      ws.onerror = fail;
      ws.onopen = () => ws.send(JSON.stringify({
        type: 'hello',
        role: 'agent',
        token: info.token,
        client: this.client,
        label: this.label,
        sessionId: this.sessionId,
        v: 1,
      }));
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'welcome') {
          clearTimeout(t);
          this.ws = ws;
          this.extensionOnline = !!msg.extensionOnline;
          this.extensionVersion = msg.extensionVersion;
          this.versionMismatch = !!msg.versionMismatch;
          this.extensionProtocol = msg.extensionProtocol;
          this.extensions = msg.extensions || [];
          ws.onmessage = (e2) => this.#dispatch(JSON.parse(e2.data));
          ws.onclose = () => { this.ws = null; this.#failAll('桥连接已断开'); };
          ws.onerror = () => {};
          return resolve(this);
        }
        clearTimeout(t);
        fail(new Error('握手被拒：' + (msg.error?.message || JSON.stringify(msg))));
      };
    });
  }

  #dispatch(msg) {
    if (msg.type === 'res') {
      const w = this.waiting.get(msg.id);
      if (!w) return;
      this.waiting.delete(msg.id);
      clearTimeout(w.timer);
      msg.ok
        ? w.resolve(msg.data ?? {})
        : w.reject(Object.assign(new Error(msg.error?.message || '命令失败'), { code: msg.error?.code || 'INTERNAL' }));
      return;
    }
    if (msg.type === 'event') {
      if (msg.event === 'extension_online') this.extensionOnline = true;
      if (msg.event === 'extension_offline') this.extensionOnline = false;
      this.onEvent(msg);
    }
  }

  close() {
    this.#failAll('客户端主动关闭');
    try { this.ws?.close(1000, 'bye'); } catch {}
    this.ws = null;
  }

  #failAll(reason) {
    for (const [, w] of this.waiting) {
      clearTimeout(w.timer);
      w.reject(Object.assign(new Error(reason), { code: 'INTERNAL' }));
    }
    this.waiting.clear();
  }

  async call(cmd, params = {}, { tabId, browser, timeoutMs = 35000 } = {}) {
    if (!this.ws) await this.connect();
    const id = 'c' + ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(Object.assign(new Error('桥无响应'), { code: 'TIMEOUT' }));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({
        type: 'cmd',
        id,
        cmd,
        params,
        tabId,
        browser,
        timeout: timeoutMs - 3000,
      }));
    });
  }
}

export function stopBridge(info) {
  if (!info?.pid) return false;
  try {
    process.kill(info.pid, 'SIGTERM');
  } catch {
    return false;
  }
  try { fs.unlinkSync(BRIDGE_FILE); } catch {}
  return true;
}

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function tryStartBridge({ port = DEFAULT_PORT, profile = PROFILE } = {}) {
  ensureHome();
  let fd;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fd = fs.openSync(LOCK_FILE, 'wx');
      break;
    } catch {
      let stale = false;
      try {
        const age = Date.now() - (fs.statSync(LOCK_FILE).mtimeMs || 0);
        const lockPid = Number(fs.readFileSync(LOCK_FILE, 'utf8').trim());
        if (age > 10000 || (lockPid > 0 && !isPidAlive(lockPid))) stale = true;
      } catch {
        stale = true;
      }
      if (stale) {
        try { fs.unlinkSync(LOCK_FILE); } catch {}
        continue;
      }
      return false;
    }
  }
  if (fd === undefined) return false;
  try {
    const out = fs.openSync(LOG_FILE, 'a');
    const args = [CLI, 'bridge', '--port', String(port)];
    if (profile) args.push('--profile', profile);
    const child = spawn(process.execPath, args, {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', out, out],
      env: {
        ...process.env,
        JAM_CHROME_PORT: String(port),
        ...(profile ? { JAM_CHROME_PROFILE: profile } : {}),
      },
    });
    try { fs.writeSync(fd, String(child.pid || process.pid)); } catch {}
    child.unref();
    return true;
  } finally {
    try { fs.closeSync(fd); } catch {}
    setTimeout(() => { try { fs.unlinkSync(LOCK_FILE); } catch {} }, 3000).unref?.();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
