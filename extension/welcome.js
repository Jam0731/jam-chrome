// jam-chrome 首装欢迎页：实时探测本地桥，连上就变绿并显示端口。

const copy = (btnId, srcId) => {
  const btn = document.getElementById(btnId);
  btn.onclick = async () => {
    try { await navigator.clipboard.writeText(document.getElementById(srcId).textContent); btn.textContent = '已复制'; } catch { btn.textContent = '请手动复制'; }
    setTimeout(() => { btn.textContent = '复制'; }, 1600);
  };
};
copy('copy', 'cmd');
copy('copy2', 'say');

async function poll() {
  const r = await chrome.runtime.sendMessage({ __hcPopup: 'status' }).catch(() => null);
  if (r?.connected) {
    document.getElementById('step2').classList.add('done');
    document.querySelector('#step2 .n').textContent = '✓';
    document.getElementById('live').classList.add('ok');
    document.getElementById('livetxt').textContent = `本地桥已连上（v${r.bridge || '?'} · 端口 ${r.port || r.bridgePort || '8910'}）。现在可以直接和 Agent 对话了。`;
    return;
  }
  setTimeout(poll, 2000);
}
poll();
