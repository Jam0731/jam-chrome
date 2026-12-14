// 配置目录、多 Profile 隔离与浏览器别名持久化 —— jam-chrome 桥和 MCP server 共用
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_PORT = Number(process.env.JAM_CHROME_PORT) || 8910;

const rawProfile = String(process.env.JAM_CHROME_PROFILE || '').trim();
export const PROFILE = /^[a-zA-Z0-9_-]{1,32}$/.test(rawProfile) ? rawProfile : '';

export const ROOT_HOME = process.env.JAM_CHROME_HOME || path.join(os.homedir(), '.jam-chrome');
export const HOME = PROFILE && PROFILE !== 'default'
  ? path.join(ROOT_HOME, 'profiles', PROFILE)
  : ROOT_HOME;

export const BRIDGE_FILE = path.join(HOME, 'bridge.json');
export const LOCK_FILE = path.join(HOME, 'bridge.lock');
export const AUDIT_FILE = path.join(HOME, 'audit.jsonl');
export const LOG_FILE = path.join(HOME, 'bridge.log');

// 以下文件跨 Profile 共享（白名单、浏览器永久别名、可信扩展列表）
export const ALLOWLIST_FILE = path.join(ROOT_HOME, 'allowlist.json');
export const BROWSER_NAMES_FILE = path.join(ROOT_HOME, 'browser-names.json');
export const TRUSTED_EXTENSIONS_FILE = path.join(ROOT_HOME, 'trusted-extensions.json');

export function ensureHome() {
  fs.mkdirSync(ROOT_HOME, { recursive: true, mode: 0o700 });
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  return HOME;
}

// 桥启动时写：端口、token、pid、profile。token 每次启动轮换。
export function writeBridgeInfo(info) {
  ensureHome();
  const tmp = BRIDGE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ profile: PROFILE || 'default', ...info }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, BRIDGE_FILE);
}

export function readBridgeInfo() {
  try {
    return JSON.parse(fs.readFileSync(BRIDGE_FILE, 'utf8'));
  } catch {
    return null;
  }
}

export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function tokenEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function audit(entry) {
  try {
    ensureHome();
    fs.appendFileSync(AUDIT_FILE, JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n');
  } catch {
    // 审计失败不能拖垮主流程
  }
}

// ---------- 持久化浏览器别名与使用说明（instanceId → { name, note, lastPort, lastProfile, lastChrome, updatedAt }） ----------
function normalizeMetaEntry(v) {
  if (typeof v === 'string') {
    const name = v.trim().slice(0, 40);
    return name ? { name, note: '' } : null;
  }
  if (!v || typeof v !== 'object') return null;
  const name = typeof v.name === 'string' ? v.name.trim().slice(0, 40) : '';
  const note = typeof v.note === 'string' ? v.note.trim().slice(0, 240) : '';
  const out = { name, note };
  if (Number.isInteger(Number(v.lastPort)) && Number(v.lastPort) > 0) out.lastPort = Number(v.lastPort);
  if (typeof v.lastProfile === 'string' && v.lastProfile) out.lastProfile = v.lastProfile;
  if (typeof v.lastChrome === 'string' && v.lastChrome) out.lastChrome = v.lastChrome;
  if (typeof v.updatedAt === 'string' && v.updatedAt) out.updatedAt = v.updatedAt;
  return out;
}

export function readBrowserMeta() {
  try {
    const obj = JSON.parse(fs.readFileSync(BROWSER_NAMES_FILE, 'utf8'));
    if (!obj || typeof obj !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      const norm = normalizeMetaEntry(v);
      if (norm) out[k] = norm;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeBrowserMeta(instanceId, patch = {}) {
  if (!instanceId) return null;
  ensureHome();
  const map = readBrowserMeta();
  const prev = map[instanceId] || { name: '', note: '' };
  const next = { ...prev };
  if (patch.name !== undefined) next.name = String(patch.name || '').trim().slice(0, 40);
  if (patch.note !== undefined) next.note = String(patch.note || '').trim().slice(0, 240);
  if (patch.lastPort !== undefined && Number(patch.lastPort) > 0) next.lastPort = Number(patch.lastPort);
  if (patch.lastProfile !== undefined && patch.lastProfile) next.lastProfile = String(patch.lastProfile);
  if (patch.lastChrome !== undefined && patch.lastChrome) next.lastChrome = String(patch.lastChrome);
  next.updatedAt = new Date().toISOString();

  if (!next.name && !next.note) {
    delete map[instanceId];
  } else {
    map[instanceId] = next;
  }
  const tmp = BROWSER_NAMES_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, BROWSER_NAMES_FILE);
  return map[instanceId] || null;
}

export function readBrowserNames() {
  const meta = readBrowserMeta();
  const out = {};
  for (const [k, v] of Object.entries(meta)) if (v.name) out[k] = v.name;
  return out;
}

export function writeBrowserName(instanceId, name) {
  return writeBrowserMeta(instanceId, { name });
}

// ---------- 桥只认自己的扩展（向下兼容原版商店扩展与本地扩展） ----------
export const STORE_EXTENSION_ID = 'foiljmaplphdfimfcnfdpekhdnfbgfbf';
export const LEGACY_UNPACKED_EXTENSION_ID = 'jmhgdchbmnppmgnkjbphomihijnjbiaj';
const EXT_ID_RE = /^[a-p]{32}$/;

export function manifestExtensionId() {
  try {
    const manifest = new URL('../../extension/manifest.json', import.meta.url);
    const key = JSON.parse(fs.readFileSync(manifest, 'utf8')).key;
    if (!key) return null;
    const hex = crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
    return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
  } catch {
    return null;
  }
}

export function trustedExtensionIds() {
  const ids = new Set([STORE_EXTENSION_ID, LEGACY_UNPACKED_EXTENSION_ID]);
  const fromManifest = manifestExtensionId();
  if (fromManifest) ids.add(fromManifest);
  const envList = [
    process.env.JAM_CHROME_TRUSTED_EXTENSION_IDS || '',
    process.env.HUASHU_CHROME_TRUSTED_EXTENSION_IDS || '',
  ].join(',');
  for (const id of envList.split(',')) {
    if (EXT_ID_RE.test(id.trim())) ids.add(id.trim());
  }
  const files = [
    TRUSTED_EXTENSIONS_FILE,
    path.join(os.homedir(), '.huashu-chrome', 'trusted-extensions.json'),
  ];
  for (const f of files) {
    try {
      const extra = JSON.parse(fs.readFileSync(f, 'utf8')).ids;
      if (Array.isArray(extra)) for (const id of extra) if (EXT_ID_RE.test(id)) ids.add(id);
    } catch {
      // 没有这个文件是常态
    }
  }
  return ids;
}
