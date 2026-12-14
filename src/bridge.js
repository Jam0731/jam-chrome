// jam-chrome 桥 Daemon —— 同时支持：
//   1) 多 Profile / 多端口物理隔离（--profile local --port 8910 等）
//   2) 单桥多浏览器会话绑定路由（browsers list/use/rename + browser 参数，彻底根治心跳抢麦）
//   3) 向下兼容原版 huashu-chrome 商店扩展 v1.4.x，老扩展连入也能被识别、命名与独立绑定
import { WebSocketServer } from 'ws';
import fs from 'node:fs';
import {
  DEFAULT_PORT,
  PROFILE,
  LOCK_FILE,
  LOG_FILE,
  writeBridgeInfo,
  newToken,
  tokenEquals,
  audit,
  ensureHome,
  ALLOWLIST_FILE,
  trustedExtensionIds,
  readBrowserMeta,
  writeBrowserMeta,
} from './lib/paths.js';
import { VERSION } from './lib/version.js';
import { scrubProse } from '../extension/redact.js';
import { PROTOCOL, compat, compatNote } from '../extension/compat.js';

export { VERSION };

export function effectOf(data) {
  const t = typeof data === 'string' ? data : data?.text;
  if (typeof t !== 'string') return undefined;
  const head = t.slice(0, 1200);
  if (/^act 停在/m.test(head)) return 'act-stopped';
  if (/^act 完成/m.test(head)) return data?.recipe ? 'act-done+draft' : 'act-done';
  if (/操作已发出，但页面完全没有反应/.test(head)) return 'none';
  if (/没有可归因于这次操作的变化/.test(head)) return 'unattributable';
  if (/发出了请求：/.test(head)) return 'request-only';
  if (/^效果：/m.test(head)) return /^请求：/m.test(head) ? 'changed+request' : 'changed';
  return undefined;
}

const HELLO_TIMEOUT = 5000;
const CMD_TIMEOUT = 30000;
const IDLE_EXIT_MS = 30 * 60 * 1000;
const EXT_SILENCE_MS = 50000;
const EXT_PROBE_MS = 15000;
const ORPHAN_GRACE_MS = 15000;

export function startBridge({
  port = DEFAULT_PORT,
  profile = PROFILE,
  token = newToken(),
  writeInfo = true,
  orphanGraceMs = ORPHAN_GRACE_MS,
  silenceMs = EXT_SILENCE_MS,
  probeMs = EXT_PROBE_MS,
  tickMs = 20000,
  extensionIds,
  persistNames = writeInfo,
  keepAlive = false,
  logToFile = false,
} = {}) {
  ensureHome();

  const agents = new Set();
  const extensions = new Set();
  const pending = new Map();
  // 会话级浏览器绑定：sid -> { instanceId, pinned }
  // 彻底解决原版 primary() 按 15 秒心跳 lastRx 随机抢麦的问题
  const sessionTargets = new Map();
  // 仅当同一桥下有 ≥2 台浏览器且会话尚未显式绑定时提示一次
  const multiWarnedSids = new Set();
  // 测试隔离用的内存元数据覆盖（当 persistNames=false 时不污染磁盘）
  const memMeta = new Map();

  let connSeq = 0;
  let internalSeq = 0;

  const waiting = [];
  const WAIT_CAP = 64;
  const WAIT_MAX = 40000;
  const NO_EXT_MSG = `扩展没连上 jam-chrome 桥（端口 ${port}）。桥已经替你等过一轮`
    + `（最多 ${WAIT_MAX / 1000}s），它还没回来。请点浏览器工具栏的 jam-chrome 图标 → 检查端口是否为 ${port} 并点「重连」`
    + '；Chrome 没开就先开；改过扩展代码才需要去 chrome://extensions 重载。';

  let lastActivity = Date.now();

  const liveSessions = () => [...new Set([...agents].map((a) => a.sid).filter(Boolean))];

  // 稳定排序：有窗口浏览器优先，同档按连接时间升序（绝不因 15s 心跳 lastRx 来回跳动！）
  const orderedLiveExtensions = () => [...extensions]
    .filter((e) => e.readyState === 1)
    .sort((a, b) => {
      if (!!a.headless !== !!b.headless) return a.headless ? 1 : -1;
      return (a.connectedAt || 0) - (b.connectedAt || 0);
    });

  const shortId = (ws) => String(ws?.instanceId || '').replace(/^ext:/, '').slice(0, 8) || '?';

  function getAllSavedMeta() {
    if (!persistNames) return Object.fromEntries(memMeta.entries());
    return readBrowserMeta();
  }

  function getSavedMeta(instanceId) {
    if (!instanceId) return { name: '', note: '' };
    if (!persistNames) return memMeta.get(instanceId) || { name: '', note: '' };
    return readBrowserMeta()[instanceId] || { name: '', note: '' };
  }

  function saveBrowserMeta(instanceId, patch = {}) {
    if (!instanceId) return null;
    if (!persistNames) {
      const prev = memMeta.get(instanceId) || { name: '', note: '' };
      const next = { ...prev };
      if (patch.name !== undefined) next.name = String(patch.name || '').trim().slice(0, 40);
      if (patch.note !== undefined) next.note = String(patch.note || '').trim().slice(0, 240);
      if (patch.lastPort !== undefined && Number(patch.lastPort) > 0) next.lastPort = Number(patch.lastPort);
      if (patch.lastProfile !== undefined && patch.lastProfile) next.lastProfile = String(patch.lastProfile);
      if (patch.lastChrome !== undefined && patch.lastChrome) next.lastChrome = String(patch.lastChrome);
      next.updatedAt = new Date().toISOString();
      if (!next.name && !next.note) memMeta.delete(instanceId);
      else memMeta.set(instanceId, next);
      return memMeta.get(instanceId) || null;
    }
    return writeBrowserMeta(instanceId, patch);
  }

  function displayName(ws) {
    const saved = getSavedMeta(ws.instanceId).name;
    if (saved) return saved;
    if (ws.browserName) return ws.browserName;
    return `Chrome ${ws.chromeVersion || '?'}${ws.headless ? ' (headless)' : ''}`;
  }

  function displayNote(ws) {
    const saved = getSavedMeta(ws.instanceId).note;
    if (saved) return saved;
    if (ws.browserNote) return ws.browserNote;
    return '';
  }

  function defaultPrimary() {
    const live = orderedLiveExtensions();
    return live[0] || null;
  }

  const extLabel = (ws) => `${displayName(ws)} [${shortId(ws)} · Chrome ${ws.chromeVersion || '?'}${ws.headless ? ' · headless' : ''} · v${ws.extVersion}]`;

  function formatOnlineSummary(live, boundId = null, withNote = false) {
    return live.map((e, i) => {
      const tag = e.instanceId === boundId ? '★' : '';
      const note = withNote ? displayNote(e) : '';
      const notePart = note ? `｜用途:${note.slice(0, 48)}${note.length > 48 ? '…' : ''}` : '';
      return `#${i + 1}${tag} ${displayName(e)} (id:${shortId(e)}, Chrome ${e.chromeVersion || '?'}${notePart})`;
    }).join('；');
  }

  function matchBrowser(query, live) {
    const raw = String(query ?? '').trim();
    if (!raw) return { match: null, ambiguous: [] };
    const q = raw.toLowerCase();

    // 1. 序号匹配：#1 / #2 或纯数字 1 / 2（且 <= live.length）
    const idxMatch = /^#?(\d+)$/.exec(q);
    if (idxMatch) {
      const idx = Number(idxMatch[1]);
      if (idx >= 1 && idx <= live.length) return { match: live[idx - 1], ambiguous: [] };
    }

    // 2. 精确别名匹配
    const exactName = live.filter((e) => displayName(e).toLowerCase() === q);
    if (exactName.length === 1) return { match: exactName[0], ambiguous: [] };
    if (exactName.length > 1) return { match: null, ambiguous: exactName };

    // 3. instanceId 精确或前缀匹配
    const byId = live.filter((e) => {
      const full = String(e.instanceId || '').toLowerCase();
      const stripped = full.replace(/^ext:/, '');
      return full === q || stripped === q || full.startsWith(q) || stripped.startsWith(q);
    });
    if (byId.length === 1) return { match: byId[0], ambiguous: [] };
    if (byId.length > 1) return { match: null, ambiguous: byId };

    // 4. Chrome 版本号匹配（例如 "158" 或 "chrome 158"）
    const verQ = q.replace(/^chrome\s*/i, '');
    const byVer = live.filter((e) => {
      const v = String(e.chromeVersion || '').toLowerCase();
      return v && (v === verQ || v.startsWith(verQ + '.') || v.startsWith(verQ));
    });
    if (byVer.length === 1) return { match: byVer[0], ambiguous: [] };
    if (byVer.length > 1) return { match: null, ambiguous: byVer };

    // 5. 别名子串匹配（例如 "本地"、"指纹"）
    const bySub = live.filter((e) => displayName(e).toLowerCase().includes(q));
    if (bySub.length === 1) return { match: bySub[0], ambiguous: [] };
    if (bySub.length > 1) return { match: null, ambiguous: bySub };

    return { match: null, ambiguous: [] };
  }

  function resolveTarget(ws, requestedBrowser) {
    const live = orderedLiveExtensions();
    if (!live.length) return { target: null };

    // 显式传了 browser 参数
    if (requestedBrowser !== undefined && requestedBrowser !== null && String(requestedBrowser).trim() !== '') {
      const { match, ambiguous } = matchBrowser(requestedBrowser, live);
      if (match) return { target: match, explicit: true };
      if (ambiguous.length) {
        return {
          error: {
            code: 'BROWSER_AMBIGUOUS',
            message: `「${requestedBrowser}」匹配到多台浏览器：${formatOnlineSummary(ambiguous)}。请改用短 id（如 id 前 8 位）或序号（#1/#2），或先用 browsers(action:"rename") 起区分别名。`,
          },
        };
      }
      return {
        error: {
          code: 'BROWSER_NOT_FOUND',
          message: `找不到在线浏览器「${requestedBrowser}」。当前连着端口 ${port} 的浏览器：${formatOnlineSummary(live)}。`,
        },
      };
    }

    // 会话已绑定浏览器
    const bound = sessionTargets.get(ws.sid);
    if (bound) {
      const hit = live.find((e) => e.instanceId === bound.instanceId);
      if (hit) return { target: hit };
      if (bound.pinned) {
        const name = getSavedMeta(bound.instanceId).name || bound.instanceId.slice(0, 8);
        return {
          error: {
            code: 'BROWSER_OFFLINE',
            message: `本会话绑定的浏览器「${name}」已离线（绝不自动串台到其他浏览器）。当前在线：${formatOnlineSummary(live)}。请恢复该浏览器连接，或调用 browsers(action:"use", browser:"...") 显式切换。`,
          },
        };
      }
      // 非强绑定的旧默认目标断开了，平滑切到当前在线的第一台
    }

    // 默认绑定第一台有窗口浏览器（确定性顺序，绝不因心跳乱切）
    const target = live[0];
    sessionTargets.set(ws.sid, { instanceId: target.instanceId, pinned: false });
    const needWarn = live.length > 1 && !multiWarnedSids.has(ws.sid);
    if (needWarn) multiWarnedSids.add(ws.sid);
    return { target, warnMulti: needWarn ? live : null };
  }

  // 向单个扩展轻量探测其打开的标签页摘要（用于 browsers list 一眼分辨各浏览器）
  function probeExtensionTabs(ext, timeoutMs = 2500) {
    return new Promise((resolve) => {
      if (ext.readyState !== 1) return resolve({ count: null, sample: '' });
      const key = `__probe:${++internalSeq}`;
      const timer = setTimeout(() => {
        pending.delete(key);
        resolve({ count: null, sample: '' });
      }, timeoutMs);
      pending.set(key, {
        ext,
        cmd: 'tabs',
        timer,
        startedAt: Date.now(),
        id: key,
        internalResolve: (msg) => {
          if (!msg.ok) return resolve({ count: null, sample: '' });
          const text = typeof msg.data === 'string' ? msg.data : (msg.data?.text || '');
          const lines = String(text).split('\n').filter(Boolean);
          const countMatch = /共\s*(\d+)\s*个标签页/.exec(lines[0] || '');
          const tabLines = lines.slice(1).filter((l) => /^\[\d+\]/.test(l));
          const titles = tabLines.slice(0, 3).map((l) => {
            const m = /^\[(\d+)\]\s*(?:[*+×]\s*)?(?:「[^」]*」\s*)?(.+?)\s*—\s*(.+)$/.exec(l);
            if (!m) return l.slice(0, 40);
            return m[2].trim().slice(0, 28);
          });
          resolve({
            count: countMatch ? Number(countMatch[1]) : tabLines.length,
            sample: titles.join(' | '),
          });
        },
      });
      send(ext, { type: 'cmd', id: key, __k: key, cmd: 'tabs', params: { action: 'list' }, sid: '', live: liveSessions() });
    });
  }

  async function handleBrowsersCmd(ws, msg) {
    const params = msg.params || {};
    const action = params.action || 'list';
    const live = orderedLiveExtensions();

    if (action === 'list') {
      const allSaved = getAllSavedMeta();
      const onlineIds = new Set(live.map((e) => e.instanceId));
      const others = Object.entries(allSaved).filter(([id, m]) => !onlineIds.has(id) && (m.name || m.note));

      const lines = [];
      if (!live.length) {
        lines.push(`当前没有浏览器连着 jam-chrome 桥（端口 ${port}${profile ? ` · profile: ${profile}` : ''}）。请确认目标浏览器已启用 jam-chrome（或原版 huashu-chrome）扩展并指向端口 ${port}。`);
      } else {
        const boundId = sessionTargets.get(ws.sid)?.instanceId || null;
        const boundPinned = !!sessionTargets.get(ws.sid)?.pinned;
        const probes = await Promise.all(live.map((e) => probeExtensionTabs(e)));
        lines.push(`当前有 ${live.length} 台浏览器连着 jam-chrome 桥（端口 ${port}${profile ? ` · profile: ${profile}` : ''}）：`);
        live.forEach((e, i) => {
          const isBound = e.instanceId === boundId;
          const badge = isBound ? (boundPinned ? ' [★当前会话已锁定]' : ' [★当前会话默认]') : '';
          const p = probes[i];
          const tabSummary = p.count != null
            ? ` — ${p.count} 个标签页${p.sample ? `（${p.sample}）` : ''}`
            : '';
          lines.push(`  #${i + 1}${badge} ${displayName(e)} · id: ${shortId(e)} · Chrome ${e.chromeVersion || '?'}${e.headless ? ' · headless' : ''} · 扩展 v${e.extVersion}${tabSummary}`);
          const note = displayNote(e);
          lines.push(`     用途：${note || '（未标注，可在扩展侧栏填写或调 browsers(action:"describe", browser:"#' + (i + 1) + '", note:"...")）'}`);
        });
      }

      if (others.length) {
        lines.push('');
        lines.push(`已登记但当前未连到本桥（端口 ${port}）的浏览器（可能在别的端口或未打开）：`);
        for (const [id, m] of others) {
          const sidShort = String(id).replace(/^ext:/, '').slice(0, 8);
          const metaBits = [
            `id: ${sidShort}`,
            m.lastPort ? `最近端口: ${m.lastPort}` : '',
            m.lastProfile ? `profile: ${m.lastProfile}` : '',
            m.lastChrome ? `Chrome ${m.lastChrome}` : '',
          ].filter(Boolean).join(' · ');
          lines.push(`  • ${m.name || `Chrome ${m.lastChrome || '?'}`}（${metaBits}）`);
          if (m.note) lines.push(`     用途：${m.note}`);
        }
      }

      lines.push('');
      lines.push('常用操作：');
      lines.push('  • 锁定本会话目标浏览器：browsers(action:"use", browser:"#1" 或 别名 或 Chrome版本如 "158")');
      lines.push('  • 起别名/标注使用说明：browsers(action:"describe", browser:"#1", name:"本地谷歌", note:"已登录 TG 群与 Gmail，用于日常调研")');
      lines.push('  • 单次跨浏览器调用：任意工具传 browser:"本地谷歌" 即可，互不干扰。');
      return send(ws, { type: 'res', id: msg.id, ok: true, data: { text: lines.join('\n') } });
    }

    if (action === 'use') {
      if (!live.length) {
        return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'NO_EXTENSION', message: NO_EXT_MSG } });
      }
      const query = params.browser ?? params.id ?? params.name;
      if (!query) {
        return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'INVALID_PARAMS', message: 'use 需要传 browser 参数（序号 #1/#2、别名、id 前缀或 Chrome 版本号）。' } });
      }
      const { match, ambiguous } = matchBrowser(query, live);
      if (ambiguous.length) {
        return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'BROWSER_AMBIGUOUS', message: `「${query}」匹配到多台浏览器：${formatOnlineSummary(ambiguous)}。请改用序号 #1/#2 或短 id。` } });
      }
      if (!match) {
        return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'BROWSER_NOT_FOUND', message: `找不到在线浏览器「${query}」。当前在线：${formatOnlineSummary(live)}。` } });
      }
      sessionTargets.set(ws.sid, { instanceId: match.instanceId, pinned: true });
      multiWarnedSids.add(ws.sid);
      const idx = live.indexOf(match) + 1;
      const note = displayNote(match);
      audit({ ev: 'browser_use', sid: ws.sid, client: ws.client, target: match.instanceId, name: displayName(match) });
      return send(ws, {
        type: 'res',
        id: msg.id,
        ok: true,
        data: {
          text: `已将本会话锁定到浏览器 #${idx}「${displayName(match)}」(id: ${shortId(match)} · Chrome ${match.chromeVersion || '?'})。`
            + (note ? `\n用途说明：${note}` : '')
            + '\n后续命令将稳定发往此浏览器，绝不被其他浏览器心跳抢走。',
        },
      });
    }

    if (action === 'rename' || action === 'describe') {
      const hasName = params.name !== undefined && String(params.name).trim() !== '';
      const hasNote = params.note !== undefined;
      if (action === 'rename' && !hasName && !hasNote) {
        return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'INVALID_PARAMS', message: 'rename 需要提供 name（也可同时附带 note 使用说明）。' } });
      }
      if (action === 'describe' && !hasName && !hasNote) {
        return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'INVALID_PARAMS', message: 'describe 需要提供 note（使用说明）或 name（别名）。' } });
      }
      const query = params.browser ?? params.id;
      let target = null;
      if (live.length) {
        if (query) {
          const { match, ambiguous } = matchBrowser(query, live);
          if (ambiguous.length) {
            return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'BROWSER_AMBIGUOUS', message: `「${query}」匹配到多台浏览器：${formatOnlineSummary(ambiguous)}。请用序号 #1/#2 或短 id 指定。` } });
          }
          target = match;
        } else {
          const boundId = sessionTargets.get(ws.sid)?.instanceId;
          target = live.find((e) => e.instanceId === boundId) || live[0];
        }
      }

      if (target) {
        const patch = { lastPort: port, lastProfile: profile || 'default', lastChrome: target.chromeVersion };
        if (hasName) patch.name = String(params.name).trim().slice(0, 40);
        if (hasNote) patch.note = String(params.note ?? '').trim().slice(0, 240);
        saveBrowserMeta(target.instanceId, patch);
        if (patch.name !== undefined) target.browserName = patch.name;
        if (patch.note !== undefined) target.browserNote = patch.note;
        // 同步回扩展侧栏（原版商店扩展 v1.4.0 会自动忽略非 sessions 事件，完全兼容）
        send(target, { type: 'event', event: 'browser_meta', browserName: displayName(target), browserNote: displayNote(target) });
        audit({ ev: 'browser_meta', sid: ws.sid, target: target.instanceId, name: displayName(target), note: displayNote(target) });
        const finalName = displayName(target);
        const finalNote = displayNote(target);
        return send(ws, {
          type: 'res',
          id: msg.id,
          ok: true,
          data: {
            text: `已保存浏览器配置（id: ${shortId(target)} · Chrome ${target.chromeVersion || '?'}）：\n`
              + `  别名：${finalName}\n`
              + `  用途：${finalNote || '（已清空）'}\n`
              + `以后可直接传 browser:"${finalName}" 或先看 browsers(action:"list") 按用途挑选浏览器。`,
          },
        });
      }

      // 若目标不在线，尝试按已登记的离线浏览器匹配（支持提前补充或修改其他端口浏览器的说明）
      if (query) {
        const allSaved = getAllSavedMeta();
        const q = String(query).trim().toLowerCase();
        const hits = Object.entries(allSaved).filter(([id, m]) => {
          const full = id.toLowerCase();
          const stripped = full.replace(/^ext:/, '');
          return full === q || stripped === q || full.startsWith(q) || stripped.startsWith(q)
            || (m.name && m.name.toLowerCase() === q);
        });
        if (hits.length === 1) {
          const [id, oldMeta] = hits[0];
          const patch = {};
          if (hasName) patch.name = String(params.name).trim().slice(0, 40);
          if (hasNote) patch.note = String(params.note ?? '').trim().slice(0, 240);
          const saved = saveBrowserMeta(id, patch) || { name: oldMeta.name, note: '' };
          return send(ws, {
            type: 'res',
            id: msg.id,
            ok: true,
            data: {
              text: `已更新已登记浏览器（id: ${id.replace(/^ext:/, '').slice(0, 8)}，当前未连到端口 ${port}）：\n`
                + `  别名：${saved.name || '（未命名）'}\n`
                + `  用途：${saved.note || '（已清空）'}`,
            },
          });
        }
      }

      if (!live.length) {
        return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'NO_EXTENSION', message: NO_EXT_MSG } });
      }
      return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'BROWSER_NOT_FOUND', message: `找不到在线浏览器「${query}」。当前在线：${formatOnlineSummary(live)}。` } });
    }

    return send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'INVALID_PARAMS', message: `未知 browsers action: ${action}（支持 list / use / rename / describe）` } });
  }

  const rejectedExt = new Set();
  const wss = new WebSocketServer({
    host: '127.0.0.1',
    port,
    verifyClient: (info, done) => {
      const origin = info.req.headers.origin;
      if (origin === undefined) return done(true);
      if (origin.startsWith('chrome-extension://')) {
        const id = origin.slice('chrome-extension://'.length);
        const trusted = extensionIds === '*' || (extensionIds ? new Set(extensionIds) : trustedExtensionIds()).has(id);
        if (trusted) return done(true);
        audit({ ev: 'reject_origin', origin });
        if (!rejectedExt.has(id)) {
          rejectedExt.add(id);
          log(`拒绝了未认可的扩展 ${id}。把该 id 加进 ~/.jam-chrome/trusted-extensions.json 的 ids 数组即可放行`);
        }
        return done(false, 403, 'untrusted extension');
      }
      audit({ ev: 'reject_origin', origin });
      done(false, 403, 'forbidden origin');
    },
  });

  wss.on('connection', (ws, req) => {
    const origin = req.headers.origin;
    ws.isExtension = typeof origin === 'string' && origin.startsWith('chrome-extension://');
    ws.helloed = false;
    ws.connId = ++connSeq;
    ws.lastRx = Date.now();
    ws.connectedAt = Date.now();

    const helloTimer = setTimeout(() => {
      if (!ws.helloed) ws.close(4008, 'hello timeout');
    }, HELLO_TIMEOUT);

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return send(ws, { type: 'res', ok: false, error: { code: 'INTERNAL', message: '非法 JSON' } });
      }
      lastActivity = Date.now();
      ws.lastRx = lastActivity;

      if (!ws.helloed) {
        clearTimeout(helloTimer);
        return handleHello(ws, msg);
      }
      route(ws, msg);
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (agents.delete(ws)) {
        for (let i = waiting.length - 1; i >= 0; i--) {
          if (waiting[i].ws === ws) { clearTimeout(waiting[i].timer); waiting.splice(i, 1); }
        }
        for (const e of orderedLiveExtensions()) {
          send(e, { type: 'event', event: 'sessions', live: liveSessions() });
        }
      }
      if (extensions.delete(ws)) {
        log(`扩展断开（${extLabel(ws)}）`);
        for (const [k, p] of pending) {
          if (p.ext !== ws || p.orphanTimer) continue;
          if (p.internalResolve) {
            clearTimeout(p.timer);
            pending.delete(k);
            p.internalResolve({ ok: false });
            continue;
          }
          p.orphanTimer = setTimeout(() => {
            if (!pending.has(k)) return;
            clearTimeout(p.timer);
            pending.delete(k);
            send(p.agent, {
              type: 'res',
              id: p.id,
              ok: false,
              error: {
                code: 'NO_EXTENSION',
                message: `扩展（${displayName(ws)}）在命令执行中断开，${orphanGraceMs / 1000} 秒内没回来。这条命令可能已经在页面上生效了——重试前先 snapshot 看一眼。`,
              },
            });
          }, orphanGraceMs);
        }
        if (!orderedLiveExtensions().length) broadcast({ type: 'event', event: 'extension_offline' });
      }
    });

    ws.on('error', () => {});
  });

  function handleHello(ws, msg) {
    if (msg.type !== 'hello') return ws.close(4000, 'expected hello');

    if (msg.role === 'extension') {
      if (!ws.isExtension) return ws.close(4003, 'role/origin mismatch');
      ws.helloed = true;
      ws.extId = msg.extId || '';
      ws.extVersion = msg.version || '?';
      ws.extProtocol = msg.v ?? PROTOCOL;
      ws.chromeVersion = msg.chrome || '?';
      ws.headless = !!msg.headless;
      ws.instanceId = msg.instanceId || `ext:${msg.extId || '?'}`;
      ws.browserName = typeof msg.browserName === 'string' ? msg.browserName.trim().slice(0, 40) : '';
      ws.browserNote = typeof msg.browserNote === 'string' ? msg.browserNote.trim().slice(0, 240) : '';
      const existing = getSavedMeta(ws.instanceId);
      if (msg.browserMetaUpdated || msg.browserNameUpdated) {
        const patch = { lastPort: port, lastProfile: profile || 'default', lastChrome: ws.chromeVersion };
        if (msg.browserName !== undefined) patch.name = ws.browserName;
        if (msg.browserNote !== undefined) patch.note = ws.browserNote;
        saveBrowserMeta(ws.instanceId, patch);
      } else if (existing.name || existing.note || ws.browserName || ws.browserNote) {
        saveBrowserMeta(ws.instanceId, {
          name: existing.name || ws.browserName,
          note: existing.note || ws.browserNote,
          lastPort: port,
          lastProfile: profile || 'default',
          lastChrome: ws.chromeVersion,
        });
      }

      for (const old of extensions) {
        if (old.instanceId === ws.instanceId && old !== ws) {
          ws.connectedAt = old.connectedAt; // 保留原连接序号，断线重连不改变 #1/#2 顺序
          extensions.delete(old);
          if (old.readyState === 1) old.close(4009, 'replaced');
        }
      }
      extensions.add(ws);

      const level = compat({ ext: ws.extVersion, cli: VERSION, extProtocol: ws.extProtocol });
      if (level !== 'same' && level !== 'patch') log(`⚠️  ${compatNote(level, { ext: ws.extVersion, cli: VERSION })}`);
      log(`扩展已连接（${extLabel(ws)}）`);
      const live = orderedLiveExtensions();
      if (live.length > 1) {
        log(`ℹ️  当前有 ${live.length} 台浏览器并行在线：${formatOnlineSummary(live)}（按会话独立路由，互不抢麦）`);
      }
      send(ws, {
        type: 'welcome', bridge: VERSION, v: PROTOCOL, port, profile: profile || 'default',
        browserName: displayName(ws), browserNote: displayNote(ws),
      });
      broadcast({ type: 'event', event: 'extension_online', instanceId: ws.instanceId, name: displayName(ws) });
      flushWaiting();
      return;
    }

    if (msg.role === 'agent') {
      if (ws.isExtension) return ws.close(4003, 'role/origin mismatch');
      if (!tokenEquals(msg.token || '', token)) {
        audit({ ev: 'reject_token', client: msg.client });
        return ws.close(4001, 'bad token');
      }
      agents.add(ws);
      ws.helloed = true;
      ws.client = msg.client || 'unknown';
      ws.label = typeof msg.label === 'string' && msg.label ? msg.label.slice(0, 40) : undefined;
      ws.sid = msg.sessionId || `conn:${ws.connId}`;
      log(`agent 已连接：${ws.label || ws.client}（${ws.client}，会话 ${ws.sid}）`);
      const live = orderedLiveExtensions();
      const ext = defaultPrimary();
      send(ws, {
        type: 'welcome',
        bridge: VERSION,
        v: PROTOCOL,
        port,
        profile: profile || 'default',
        extensionOnline: !!ext,
        extensionVersion: ext?.extVersion,
        versionMismatch: !!ext && !['same', 'patch'].includes(compat({ ext: ext.extVersion, cli: VERSION, extProtocol: ext.extProtocol })),
        extensionProtocol: ext?.extProtocol,
        extensions: live.map((e, i) => ({
          index: i + 1,
          id: shortId(e),
          instanceId: e.instanceId,
          name: displayName(e),
          note: displayNote(e),
          chrome: e.chromeVersion,
          version: e.extVersion,
          headless: e.headless,
          primary: e === ext,
        })),
      });
      return;
    }

    ws.close(4000, 'unknown role');
  }

  function route(ws, msg) {
    if (msg.type === 'cmd') {
      if (!agents.has(ws)) return;
      if (msg.cmd === 'browsers') {
        void handleBrowsersCmd(ws, msg);
        return;
      }
      const res = resolveTarget(ws, msg.browser);
      if (res.error) {
        audit({ ev: 'route_error', cmd: msg.cmd, client: ws.client, sid: ws.sid, browser: msg.browser, error: res.error.code });
        return send(ws, { type: 'res', id: msg.id, ok: false, error: res.error });
      }
      if (!res.target) return enqueue(ws, msg);
      return dispatch(ws, msg, res.target, res.warnMulti);
    }

    return routeBack(ws, msg);
  }

  function enqueue(ws, msg) {
    const fail = () => send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'NO_EXTENSION', message: NO_EXT_MSG } });
    if (waiting.length >= WAIT_CAP) return fail();

    const ms = Math.min(Number(msg.timeout) || WAIT_MAX, WAIT_MAX);
    const item = { ws, msg };
    item.timer = setTimeout(() => {
      const i = waiting.indexOf(item);
      if (i >= 0) waiting.splice(i, 1);
      fail();
    }, ms);
    waiting.push(item);
    audit({ ev: 'queued', id: `${ws.connId}:${msg.id}`, cmd: msg.cmd, client: ws.client, waitMs: ms });
  }

  function flushWaiting() {
    const q = waiting.splice(0);
    const retryLater = [];
    let sentN = 0;
    for (const it of q) {
      if (!agents.has(it.ws) || it.ws.readyState !== 1) { clearTimeout(it.timer); continue; }
      const res = resolveTarget(it.ws, it.msg.browser);
      if (res.target) {
        clearTimeout(it.timer);
        dispatch(it.ws, it.msg, res.target, res.warnMulti);
        sentN++;
      } else if (res.error) {
        clearTimeout(it.timer);
        send(it.ws, { type: 'res', id: it.msg.id, ok: false, error: res.error });
      } else {
        retryLater.push(it);
      }
    }
    waiting.push(...retryLater);
    if (sentN) log(`扩展回来了，补发 ${sentN} 条排队的命令`);
  }

  function dispatch(ws, msg, target, warnMulti = null) {
    if (!target) return enqueue(ws, msg);
    const gate = checkSite(msg);
    if (gate) {
      audit({ ev: 'blocked', cmd: msg.cmd, client: ws.client, reason: gate.code });
      return send(ws, { type: 'res', id: msg.id, ok: false, error: gate });
    }

    const ms = Math.min(Math.max(Number(msg.timeout) || CMD_TIMEOUT, 1000), 600000);
    const key = `${ws.connId}:${msg.id}`;
    const timer = setTimeout(() => {
      clearTimeout(pending.get(key)?.orphanTimer);
      pending.delete(key);
      send(ws, { type: 'res', id: msg.id, ok: false, error: { code: 'TIMEOUT', message: `扩展（${displayName(target)}）${Math.round(ms / 1000)}s 未响应` } });
    }, ms);

    pending.set(key, { agent: ws, ext: target, cmd: msg.cmd, timer, startedAt: Date.now(), id: msg.id, warnMulti });
    audit({
      ev: 'cmd',
      id: key,
      cmd: msg.cmd,
      client: ws.client,
      sid: ws.sid,
      browser: displayName(target),
      browserId: shortId(target),
      params: redact(msg.params),
    });
    const { browser: _stripBrowser, ...forward } = msg;
    send(target, { ...forward, __k: key, sid: ws.sid, client: ws.client, label: ws.label, live: liveSessions() });
  }

  function routeBack(ws, msg) {
    if (msg.type === 'ping') return send(ws, { type: 'pong' });
    if (msg.type === 'pong') return;

    if (msg.type === 'rename' && extensions.has(ws)) {
      const patch = { lastPort: port, lastProfile: profile || 'default', lastChrome: ws.chromeVersion };
      if (msg.browserName !== undefined) {
        ws.browserName = String(msg.browserName || '').trim().slice(0, 40);
        patch.name = ws.browserName;
      }
      if (msg.browserNote !== undefined) {
        ws.browserNote = String(msg.browserNote || '').trim().slice(0, 240);
        patch.note = ws.browserNote;
      }
      saveBrowserMeta(ws.instanceId, patch);
      log(`浏览器资料更新：${extLabel(ws)}`);
      return;
    }

    if (msg.type === 'res') {
      if (!extensions.has(ws)) return;
      let key = msg.__k;
      let p = key ? pending.get(key) : null;
      if (!p) {
        for (const [k, v] of pending) if (v.id === msg.id) { key = k; p = v; break; }
      }
      if (!p) return;
      clearTimeout(p.timer);
      clearTimeout(p.orphanTimer);
      pending.delete(key);

      if (p.internalResolve) {
        p.internalResolve(msg);
        return;
      }

      audit({
        ev: 'res',
        id: key,
        cmd: p.cmd,
        browser: displayName(p.ext),
        ok: msg.ok,
        ms: Date.now() - p.startedAt,
        error: msg.error?.code,
        bytes: msg.ok ? JSON.stringify(msg.data ?? '').length : undefined,
        effect: msg.ok ? effectOf(msg.data) : undefined,
      });

      const { __k, ...clean } = msg;
      if (p.warnMulti && clean.ok) {
        const note = `\n\nℹ️ 当前有 ${p.warnMulti.length} 台浏览器并行在线（${formatOnlineSummary(p.warnMulti, p.ext.instanceId, true)}），本会话已默认锁定到「${displayName(p.ext)}」。如需按用途切换另一台，调 browsers(action:"list") 或 browsers(action:"use", browser:"...")。`;
        if (typeof clean.data === 'string') clean.data += note;
        else if (clean.data && typeof clean.data.text === 'string') clean.data.text += note;
      }
      send(p.agent, clean);
      return;
    }

    if (msg.type === 'event' && extensions.has(ws)) broadcast(msg);
  }

  function checkSite(msg) {
    const url = msg.params?.url;
    if (!url) return null;
    let list;
    try {
      list = JSON.parse(fs.readFileSync(ALLOWLIST_FILE, 'utf8'));
    } catch {
      return null;
    }
    if (list.mode !== 'allowlist') return null;
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      return null;
    }
    const ok = (list.sites || []).some((s) => host === s || host.endsWith('.' + s));
    return ok ? null : { code: 'SITE_NOT_ALLOWED', message: `${host} 不在授权站点列表里，请在扩展侧栏里授权` };
  }

  function send(ws, obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }
  function broadcast(obj) {
    for (const a of agents) send(a, obj);
  }
  function log(m) {
    const line = `[${new Date().toLocaleTimeString('zh-CN')}] ${m}`;
    console.log(line);
    if (logToFile) {
      try {
        ensureHome();
        fs.appendFileSync(LOG_FILE, line + '\n');
      } catch {}
    }
  }

  const ready = new Promise((resolve) => {
    wss.on('listening', () => {
      if (writeInfo) {
        writeBridgeInfo({ port, token, pid: process.pid, version: VERSION, startedAt: new Date().toISOString() });
        try { fs.unlinkSync(LOCK_FILE); } catch {}
      }
      log(`jam-chrome 桥已启动 ws://127.0.0.1:${port}${profile ? `（profile: ${profile}）` : ''}`);
      resolve();
    });
  });

  wss.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      log(`端口 ${port} 已被占用——大概率已有一个桥在跑`);
      process.exit(3);
    }
    throw e;
  });

  if (writeInfo) {
    for (const sig of ['SIGTERM', 'SIGINT']) {
      process.on(sig, () => {
        log(`收到 ${sig}，正在退出`);
        for (const [, p] of pending) {
          if (p.agent) send(p.agent, { type: 'res', id: p.id, ok: false, error: { code: 'NO_EXTENSION', message: '桥正在重启，重试一次即可' } });
        }
        for (const c of wss.clients) c.close(1001, 'bridge shutting down');
        wss.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 1000).unref();
      });
    }
  }

  const idleTimer = setInterval(() => {
    const now = Date.now();
    for (const e of orderedLiveExtensions()) {
      const silent = now - e.lastRx;
      if (silent <= silenceMs) { e.probedAt = 0; continue; }
      if (!e.probedAt) { e.probedAt = now; send(e, { type: 'ping' }); continue; }
      if (now - e.probedAt >= probeMs) {
        log(`扩展静默超时，探了 ${Math.round((now - e.probedAt) / 1000)}s 也没回音，判定断开（${extLabel(e)}）`);
        e.terminate();
      }
    }
    if (writeInfo && !keepAlive && agents.size === 0 && !orderedLiveExtensions().length && Date.now() - lastActivity > IDLE_EXIT_MS) {
      log('空闲超时，桥自行退出');
      process.exit(0);
    }
  }, tickMs);
  idleTimer.unref();

  return {
    wss,
    port,
    token,
    ready,
    close: () => {
      clearInterval(idleTimer);
      wss.close();
      for (const c of wss.clients) c.terminate();
    },
  };
}

const SECRET_KEYS = new Set(['text', 'value', 'password', 'token', 'secret', 'code']);

function scrub(v, depth = 0) {
  if (v == null || depth > 8) return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  if (typeof v !== 'object') return typeof v === 'string' ? scrubProse(v) : v;
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string' && SECRET_KEYS.has(k)) out[k] = `<${val.length}字>`;
    else if (k === 'base64' && typeof val === 'string') out[k] = `<${Math.round(val.length * 0.75 / 1024)}KB>`;
    else if (k === 'expr' && typeof val === 'string' && val.length > 200) out[k] = val.slice(0, 200) + '…';
    else out[k] = scrub(val, depth + 1);
  }
  return out;
}

export function redact(params) {
  if (!params || typeof params !== 'object') return params;
  return scrub(params);
}
