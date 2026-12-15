// jam-chrome 侧栏 —— agent 在这个窗口里做什么、连没连上、浏览器身份与桥端口配置全在这里。

import { compat, compatNote, cmpVersion } from './compat.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);
const MINE = chrome.runtime.getManifest().version;
const ACT_MS = 5000;
const PRESET_PORTS = new Set(['8910', '8911', '8912', 'auto']);

$('ver').textContent = `v${MINE}`;

const relTime = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return '刚刚';
  if (s < 60) return `${s}秒前`;
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  return `${Math.floor(s / 3600)}时前`;
};

let winId = null, tabId = null, actTimer = null;
let cfgLoaded = false;

// ---------- 这一页 ----------

async function renderPage() {
  const box = $('page');
  if (winId == null) winId = (await chrome.windows.getCurrent()).id;
  const [tab] = await chrome.tabs.query({ active: true, windowId: winId });
  tabId = tab?.id ?? null;
  const key = `panel:${tabId}`;
  const got = tabId == null ? {} : await chrome.storage.session.get([key, 'liveSids']);
  const lives = new Set(got.liveSids || []);
  const snap = got[key];
  const owners = (snap?.owners || []).filter((o) => lives.has(o.sid));

  box.textContent = '';
  if (!owners.length) {
    box.appendChild(el('div', 'empty', '这一页没有 agent 在操作。下面列着它们各自在哪一页，点一下就能切过去。'));
    return;
  }

  for (const o of owners) {
    const wrap = el('div');
    wrap.style.setProperty('--c', o.color);
    const head = el('div', 'owner');
    const sw = el('span', 'sw'); sw.style.background = o.color;
    head.append(sw, el('span', 'who', o.label), el('span', 'code', o.code));
    wrap.appendChild(head);

    if (snap.tabLabel) {
      const b = el('div', 'blk');
      b.append(el('div', 'lab', '本页'), el('div', null, snap.tabLabel));
      wrap.appendChild(b);
    }
    const intent = snap.intents?.[o.sid];
    if (intent?.text) {
      const b = el('div', 'blk');
      const q = el('div', 'intent', intent.text);
      q.appendChild(el('span', 'ago', relTime(intent.t)));
      b.append(el('div', 'lab', '准备做'), q);
      wrap.appendChild(b);
    }
    if (snap.plan?.length) {
      const p = snap.plan;
      const b = el('div', 'blk');
      b.append(el('div', 'lab', '接下来'),
        el('div', null, p.slice(0, 4).join(' → ') + (p.length > 4 ? ` →（还有 ${p.length - 4} 步）` : '')));
      wrap.appendChild(b);
    }
    if (snap.act && snap.sid === o.sid && Date.now() - snap.actAt < ACT_MS) {
      const b = el('div', 'blk');
      const n = el('div', 'now');
      const pl = el('span', 'pulse'); pl.style.background = o.color;
      n.append(pl, el('span', null, snap.act));
      b.append(el('div', 'lab', '正在做'), n);
      wrap.appendChild(b);
      clearTimeout(actTimer);
      actTimer = setTimeout(renderPage, ACT_MS - (Date.now() - snap.actAt) + 50);
    }
    const rows = snap.logs?.[o.sid] || [];
    if (rows.length) {
      const b = el('div', 'blk');
      const tl = el('div', 'tl');
      for (const r of rows) {
        const row = el('div', 'row');
        row.append(el('span', 'ago', relTime(r.t)), el('span', null, r.text));
        tl.appendChild(row);
      }
      b.append(el('div', 'lab', '时间线'), tl);
      wrap.appendChild(b);
    }
    box.appendChild(wrap);
  }
}

// ---------- 所有会话 ----------

async function renderSessions() {
  const r = await send({ __hcPopup: 'sessions' });
  $('mark').checked = r?.enabled !== false;
  const box = $('sess');
  box.textContent = '';
  const rows = r?.sessions || [];
  if (!rows.length) {
    box.appendChild(el('div', 'empty', '还没有 agent 在线。在 Antigravity、Claude Code 或 Codex 里用 jam-chrome 干活时，这里就会出现。'));
    return rows;
  }
  for (const s of rows) {
    const b = el('button');
    const sw = el('span', 'dot'); sw.style.background = s.color;
    b.append(sw, el('span', 'who', s.label), el('span', 'page', s.title ? `· ${s.title}` : '· 还没打开页面'));
    if (s.tabId) b.onclick = () => send({ __hcPopup: 'focusTab', tabId: s.tabId });
    else b.disabled = true;
    box.appendChild(b);
  }
  return rows;
}

// ---------- 浏览器身份与桥端口 ----------

async function loadConfig() {
  const cfg = await send({ __hcPopup: 'getConfig' });
  if (!cfg) return;
  $('iid').textContent = `实例 ID：${cfg.instanceId ? String(cfg.instanceId).slice(0, 8) : '未知'}`;
  if (!cfgLoaded) {
    $('bname').value = cfg.browserName || '';
    $('bnote').value = cfg.browserNote || '';
    const p = String(cfg.bridgePort || '8910');
    if (PRESET_PORTS.has(p)) {
      $('bport').value = p;
      $('customPortRow').hidden = true;
    } else {
      $('bport').value = 'custom';
      $('bportCustom').value = p;
      $('customPortRow').hidden = false;
    }
    cfgLoaded = true;
  }
}

$('bport').onchange = () => {
  $('customPortRow').hidden = $('bport').value !== 'custom';
};

$('saveCfg').onclick = async () => {
  const browserName = $('bname').value.trim();
  const browserNote = $('bnote').value.trim();
  const sel = $('bport').value;
  const bridgePort = sel === 'custom' ? $('bportCustom').value.trim() : sel;
  if (sel === 'custom') {
    const n = Number(bridgePort);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      $('cfgMsg').textContent = '端口号必须是 1024–65535 的整数';
      return;
    }
  }
  $('saveCfg').disabled = true;
  $('cfgMsg').textContent = '正在重连…';
  const res = await send({ __hcPopup: 'saveConfig', browserName, browserNote, bridgePort });
  $('saveCfg').disabled = false;
  if (res?.connected) {
    $('cfgMsg').textContent = `已保存并连上端口 ${res.port || bridgePort}`;
  } else {
    $('cfgMsg').textContent = `已保存（目标端口 ${bridgePort}，等待本地桥启动）`;
  }
  refreshAll();
};

// ---------- 连接：三盏灯 ----------

function light(state, name, sub, cmd) {
  const row = el('div', 'light');
  const d = el('span', `dot ${state}`);
  const txt = el('div');
  txt.appendChild(el('div', 'name', name));
  if (sub) txt.appendChild(el('div', 'sub', sub));
  if (cmd) {
    const c = el('div', 'cmd');
    const code = el('code', null, cmd);
    const btn = el('button', 'btn ghost', '复制');
    btn.onclick = async () => {
      try { await navigator.clipboard.writeText(cmd); btn.textContent = '已复制'; } catch { btn.textContent = '请手动复制'; }
      setTimeout(() => { btn.textContent = '复制'; }, 1600);
    };
    c.append(code, btn);
    txt.appendChild(c);
  }
  row.append(d, txt);
  return row;
}

async function renderConn(sessionCount) {
  const r = (await send({ __hcPopup: 'status' })) || {};
  const targetPort = r.bridgePort || '8910';
  const doctorPort = targetPort === 'auto' ? '8910' : targetPort;
  const doctorCmd = doctorPort === '8910'
    ? 'npx jam-chrome doctor'
    : `npx jam-chrome doctor --port ${doctorPort}`;

  const box = $('lights');
  box.textContent = '';
  const nameSuffix = r.browserName ? ` · 别名「${r.browserName}」` : '';
  box.appendChild(light('ok', `jam-chrome 扩展 v${MINE}`, `已装好，正在运行${nameSuffix}`));

  let pill = ['bad', `未连接 (${targetPort})`];
  if (r.connected) {
    const level = compat({ ext: MINE, cli: r.bridge });
    const note = compatNote(level, { ext: MINE, cli: r.bridge });
    const needCli = level === 'cli-old' || (level === 'protocol' && cmpVersion(MINE, r.bridge) > 0);
    const portLabel = r.port ? `端口 ${r.port}` : `端口 ${targetPort}`;
    box.appendChild(light(
      note ? 'warn' : 'ok',
      `本地桥 v${r.bridge || '?'}（${portLabel}）`,
      note || `已连接（${r.leg === 'direct' ? '直连模式' : '后台常驻模式'}）`,
      needCli ? doctorCmd : null,
    ));
    pill = note ? ['warn', `已连接 :${r.port || targetPort}`] : ['ok', `已连接 :${r.port || targetPort}`];
  } else {
    const never = !r.lastRx;
    box.appendChild(light('bad', `本地桥未连接（目标 ${targetPort}）`,
      never
        ? `当前正尝试连接端口 ${targetPort}。若桥还没启动，Agent 首次调用 jam-chrome 时会自动拉起，或运行自检命令：`
        : `上次收到心跳是 ${relTime(r.lastRx)}。先点「重连」，不行再运行自检：`,
      doctorCmd));
    if (r.offscreenError) box.appendChild(light('warn', '后台文档建不起来', r.offscreenError));
  }
  $('reconnRow').hidden = !!r.connected;

  box.appendChild(sessionCount
    ? light('ok', `${sessionCount} 个 agent 在线`, '每个 agent 用自己的颜色，页面描边和标签组同色')
    : light('', '暂无 agent 在线', '让你的 agent 用 jam-chrome 打开页面或查 browsers 列表，就会出现在这里'));

  $('pilldot').className = `dot ${pill[0]}`;
  $('pilltxt').textContent = pill[1];
}

async function refreshAll() {
  await loadConfig();
  const rows = await renderSessions();
  await renderConn(rows.length);
}

$('reconn').onclick = async () => {
  $('reconn').disabled = true;
  $('reconn').textContent = '连接中…';
  await send({ __hcPopup: 'connect' });
  $('reconn').disabled = false;
  $('reconn').textContent = '重连';
  refreshAll();
};

// ---------- 设置 ----------

chrome.storage.local.get(['l2Disabled', 'allowAgentClose'], ({ l2Disabled, allowAgentClose }) => {
  $('l2').checked = !l2Disabled;
  $('allowClose').checked = !!allowAgentClose;
});

$('l2').onchange = async (e) => {
  if (!e.target.checked) {
    await send({ __hcPopup: 'detachAll' });
    await chrome.storage.local.set({ l2Disabled: true });
  } else {
    await chrome.storage.local.set({ l2Disabled: false });
  }
};

$('mark').onchange = async (e) => {
  await chrome.storage.local.set({ markDisabled: !e.target.checked });
  await send({ __hcPopup: 'markSync' });
  refreshAll();
};

$('allowClose').onchange = async (e) => {
  await chrome.storage.local.set({ allowAgentClose: !!e.target.checked });
};

// ---------- 订阅 ----------

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.jamBrowserName && document.activeElement !== $('bname')) $('bname').value = changes.jamBrowserName.newValue || '';
    if (changes.jamBrowserNote && document.activeElement !== $('bnote')) $('bnote').value = changes.jamBrowserNote.newValue || '';
    if (changes.allowAgentClose) $('allowClose').checked = !!changes.allowAgentClose.newValue;
    if (changes.jamBrowserName || changes.jamBrowserNote) refreshAll();
    return;
  }
  if (area !== 'session') return;
  const keys = Object.keys(changes);
  if (keys.includes(`panel:${tabId}`) || keys.includes('liveSids')) renderPage();
  if (keys.includes('liveSids') || keys.includes('bridgeConnected') || keys.includes('markedTabs')) refreshAll();
});
chrome.tabs.onActivated.addListener(({ windowId }) => { if (windowId === winId) renderPage(); });
chrome.tabs.onUpdated.addListener((id, info) => { if (info.title) refreshAll(); if (id === tabId && info.status === 'complete') renderPage(); });

renderPage();
refreshAll();
setInterval(() => { renderPage(); refreshAll(); }, 15000);
