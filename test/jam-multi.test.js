// jam-chrome 双模式自动化测试：
//   1. 单桥多浏览器会话绑定 + 心跳不抢麦 + 兼容原版商店 v1.4.0 扩展
//   2. 浏览器别名 & 使用说明（用途标注）读写、browsers list/use/rename/describe 及双向同步
//   3. 离线防串台（BROWSER_OFFLINE）、歧义/缺失报错（BROWSER_AMBIGUOUS / BROWSER_NOT_FOUND）
//   4. 多端口物理隔离并发运行
//   5. 扩展 ID 可信白名单 & MCP STRATEGY 长度预算检查
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startBridge } from '../src/bridge.js';
import { BridgeClient } from '../src/lib/rpc.js';
import {
  manifestExtensionId,
  trustedExtensionIds,
  STORE_EXTENSION_ID,
  LEGACY_UNPACKED_EXTENSION_ID,
} from '../src/lib/paths.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function connectFakeExtension({
  port,
  extId,
  version = '1.4.10',
  instanceId,
  chrome = '158.0.0.0',
  browserName = '',
  browserNote = '',
  browserMetaUpdated = false,
  headless = false,
  tabsText = '共 2 个标签页：\n[1] Example — https://example.com',
}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
      headers: { origin: `chrome-extension://${extId}` },
    });
    const receivedCmds = [];
    const receivedEvents = [];
    let welcome = null;

    ws.on('open', () => {
      const hello = {
        type: 'hello',
        role: 'extension',
        extId,
        version,
        instanceId,
        chrome,
        headless,
        v: 1,
      };
      if (browserName) hello.browserName = browserName;
      if (browserNote) hello.browserNote = browserNote;
      if (browserMetaUpdated) hello.browserMetaUpdated = true;
      ws.send(JSON.stringify(hello));
    });

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'welcome') {
        welcome = msg;
        resolve({ ws, welcome, receivedCmds, receivedEvents });
        return;
      }
      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
        return;
      }
      if (msg.type === 'event') {
        receivedEvents.push(msg);
        return;
      }
      if (msg.type === 'cmd') {
        receivedCmds.push(msg);
        if (msg.cmd === 'tabs' && msg.params?.action === 'list') {
          ws.send(JSON.stringify({ type: 'res', id: msg.id, __k: msg.__k, ok: true, data: { text: tabsText } }));
        } else {
          ws.send(JSON.stringify({
            type: 'res',
            id: msg.id,
            __k: msg.__k,
            ok: true,
            data: { text: `handled-by:${instanceId}:${msg.cmd}` },
          }));
        }
      }
    });

    ws.on('error', reject);
  });
}

test('manifestExtensionId & trustedExtensionIds 校验', () => {
  const jamId = manifestExtensionId();
  assert.equal(jamId, 'kinckmdknelkbccjpnkalcfkldjjgamm');
  const trusted = trustedExtensionIds();
  assert.ok(trusted.has(jamId), '应信任 jam-chrome 扩展 ID');
  assert.ok(trusted.has(STORE_EXTENSION_ID), '应向下兼容原版商店扩展 ID');
  assert.ok(trusted.has(LEGACY_UNPACKED_EXTENSION_ID), '应向下兼容原版解压扩展 ID');
});

test('MCP STRATEGY 严格控制在 2000 字符以内，且包含 browsers 工具与 describe/note', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'mcp-server.js'), 'utf8');
  const m = /const STRATEGY = `([\s\S]*?)`;/.exec(src);
  assert.ok(m, '应能匹配 STRATEGY 字符串');
  assert.ok(m[1].length <= 2000, `STRATEGY 长度 ${m[1].length} 超过 2000 字符硬预算`);
  assert.match(src, /name:\s*'browsers'/);
  assert.match(src, /enum:\s*\['list',\s*'use',\s*'rename',\s*'describe'\]/);
  assert.match(src, /note:\s*\{/);
});

test('单桥双浏览器：心跳不抢麦 + 兼容原版 v1.4.0 + 用途说明标注与双向同步 + 防串台', async () => {
  const port = 18910;
  const token = 'test-token-single-bridge';
  const bridge = startBridge({
    port,
    profile: 'test-single',
    token,
    writeInfo: false,
    persistNames: false,
    tickMs: 60000,
  });
  await bridge.ready;

  const jamId = manifestExtensionId();
  let extLocal, extFp, agentA, agentB;
  try {
    // 1) 本地谷歌（新版 jam-chrome 1.4.10，自带别名与使用说明）
    extLocal = await connectFakeExtension({
      port,
      extId: jamId,
      version: '1.4.10',
      instanceId: 'aaaaaaaa-1111-1111-1111-111111111111',
      chrome: '158.0.0.0',
      browserName: '本地谷歌',
      browserNote: '主力日常浏览器，已登录 TG 群、Gmail、seo.web.cafe',
      browserMetaUpdated: true,
      tabsText: '共 3 个标签页：\n[1] Telegram Web — https://web.telegram.org\n[2] seo.web.cafe — https://seo.web.cafe/chat/',
    });

    // 2) 指纹浏览器（原版商店扩展 v1.4.0，完全不发 browserName / browserNote）
    extFp = await connectFakeExtension({
      port,
      extId: STORE_EXTENSION_ID,
      version: '1.4.0',
      instanceId: 'bbbbbbbb-2222-2222-2222-222222222222',
      chrome: '156.0.0.0',
      tabsText: '共 2 个标签页：\n[10] X Ads — https://ads.x.com',
    });

    agentA = new BridgeClient({ client: 'agent-a', port, token, autoStart: false, sessionId: 'sess-a' });
    agentB = new BridgeClient({ client: 'agent-b', port, token, autoStart: false, sessionId: 'sess-b' });
    await agentA.connect();
    await agentB.connect();

    // browsers list 应同时展示两台浏览器的标签页摘要与本地谷歌的使用说明
    const list1 = await agentA.call('browsers', { action: 'list' });
    assert.match(list1.text, /本地谷歌/);
    assert.match(list1.text, /主力日常浏览器，已登录 TG 群、Gmail、seo\.web\.cafe/);
    assert.match(list1.text, /Telegram Web/);
    assert.match(list1.text, /Chrome 156\.0\.0\.0/);
    assert.match(list1.text, /X Ads/);

    // 用 describe 给原版商店扩展 1.4.0 永久命名并标注使用说明
    const descRes = await agentA.call('browsers', {
      action: 'describe',
      browser: '156',
      name: '指纹浏览器-01',
      note: '美国住宅 IP 环境，专用于出海社媒矩阵，不要登录个人号',
    });
    assert.match(descRes.text, /指纹浏览器-01/);
    assert.match(descRes.text, /美国住宅 IP 环境/);

    // 再次 list 应看到两台浏览器的完整别名与用途说明
    const list2 = await agentB.call('browsers', { action: 'list' });
    assert.match(list2.text, /指纹浏览器-01/);
    assert.match(list2.text, /美国住宅 IP 环境，专用于出海社媒矩阵/);

    // 双向同步：修改本地谷歌说明时，扩展应收到 browser_meta 事件
    await agentB.call('browsers', {
      action: 'describe',
      browser: '本地谷歌',
      note: '日常主力：TG 群、Gmail、seo.web.cafe 查词',
    });
    await new Promise((r) => setTimeout(r, 30));
    const metaEv = extLocal.receivedEvents.find((e) => e.event === 'browser_meta');
    assert.ok(metaEv, '扩展应收到 browser_meta 双向同步事件');
    assert.equal(metaEv.browserNote, '日常主力：TG 群、Gmail、seo.web.cafe 查词');

    // Agent A 锁定指纹浏览器，Agent B 锁定本地谷歌
    const useA = await agentA.call('browsers', { action: 'use', browser: '指纹浏览器-01' });
    assert.match(useA.text, /指纹浏览器-01/);
    assert.match(useA.text, /美国住宅 IP 环境/);
    const useB = await agentB.call('browsers', { action: 'use', browser: '本地谷歌' });
    assert.match(useB.text, /本地谷歌/);
    assert.match(useB.text, /日常主力/);

    // 模拟两台浏览器交替疯狂发心跳（原版 primary() 在这里必然来回抢麦）
    for (let i = 0; i < 4; i++) {
      extLocal.ws.send(JSON.stringify({ type: 'ping' }));
      await new Promise((r) => setTimeout(r, 15));
      const rA = await agentA.call('snapshot', {});
      assert.equal(rA.text, 'handled-by:bbbbbbbb-2222-2222-2222-222222222222:snapshot');

      extFp.ws.send(JSON.stringify({ type: 'ping' }));
      await new Promise((r) => setTimeout(r, 15));
      const rB = await agentB.call('snapshot', {});
      assert.equal(rB.text, 'handled-by:aaaaaaaa-1111-1111-1111-111111111111:snapshot');
    }

    // 单次显式传 browser 跨浏览器调用，不改变本会话已锁定的浏览器
    const cross = await agentA.call('read_text', {}, { browser: '本地谷歌' });
    assert.equal(cross.text, 'handled-by:aaaaaaaa-1111-1111-1111-111111111111:read_text');
    const backToA = await agentA.call('read_text', {});
    assert.equal(backToA.text, 'handled-by:bbbbbbbb-2222-2222-2222-222222222222:read_text');

    // 不存在的浏览器报错 BROWSER_NOT_FOUND
    await assert.rejects(
      () => agentA.call('snapshot', {}, { browser: '不存在的浏览器' }),
      (e) => e.code === 'BROWSER_NOT_FOUND',
    );

    // 绑定的指纹浏览器离线后，Agent A 必须收到 BROWSER_OFFLINE，绝不串台到本地谷歌！
    extFp.ws.close();
    await new Promise((r) => setTimeout(r, 60));
    await assert.rejects(
      () => agentA.call('snapshot', {}),
      (e) => e.code === 'BROWSER_OFFLINE',
    );
    // 而 Agent B 绑定的本地谷歌仍然完全正常！
    const stillOk = await agentB.call('snapshot', {});
    assert.equal(stillOk.text, 'handled-by:aaaaaaaa-1111-1111-1111-111111111111:snapshot');
  } finally {
    extLocal?.ws?.close();
    extFp?.ws?.close();
    agentA?.close();
    agentB?.close();
    bridge.wss.close();
  }
});

test('多端口物理隔离：两个独立桥并行工作互不干扰', async () => {
  const b1 = startBridge({ port: 18911, profile: 'p1', token: 'tok-1', writeInfo: false, persistNames: false, tickMs: 60000 });
  const b2 = startBridge({ port: 18912, profile: 'p2', token: 'tok-2', writeInfo: false, persistNames: false, tickMs: 60000 });
  await Promise.all([b1.ready, b2.ready]);

  const jamId = manifestExtensionId();
  let e1, e2, c1, c2;
  try {
    e1 = await connectFakeExtension({ port: 18911, extId: jamId, instanceId: 'iso-1111', chrome: '158.0.0.0', browserName: '本地谷歌-隔离' });
    e2 = await connectFakeExtension({ port: 18912, extId: STORE_EXTENSION_ID, version: '1.4.0', instanceId: 'iso-2222', chrome: '156.0.0.0' });

    c1 = new BridgeClient({ client: 'c1', port: 18911, token: 'tok-1', autoStart: false, sessionId: 's1' });
    c2 = new BridgeClient({ client: 'c2', port: 18912, token: 'tok-2', autoStart: false, sessionId: 's2' });
    await Promise.all([c1.connect(), c2.connect()]);

    const [r1, r2] = await Promise.all([c1.call('snapshot', {}), c2.call('snapshot', {})]);
    assert.equal(r1.text, 'handled-by:iso-1111:snapshot');
    assert.equal(r2.text, 'handled-by:iso-2222:snapshot');
  } finally {
    e1?.ws?.close();
    e2?.ws?.close();
    c1?.close();
    c2?.close();
    b1.wss.close();
    b2.wss.close();
  }
});
