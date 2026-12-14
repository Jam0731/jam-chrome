// 打包通用本地扩展 zip（Chrome / Microsoft Edge / 各类 Chromium 指纹浏览器通用）
// 保留 manifest.json 中的固定公钥 "key"，确保全球用户下载解压并开启开发者模式加载后，
// 自动获得固定受信任扩展 ID（kinckmdknelkbccjpnkalcfkldjjgamm），开箱即连本地桥无需额外配置。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT, 'extension');
const DIST_DIR = path.join(ROOT, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;

fs.mkdirSync(DIST_DIR, { recursive: true });

// 清理旧构建产物
for (const f of fs.readdirSync(DIST_DIR)) {
  if (f.endsWith('.zip') || f.startsWith('_stage_')) {
    fs.rmSync(path.join(DIST_DIR, f), { recursive: true, force: true });
  }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function zipDir(dir, zipPath) {
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  if (process.platform === 'win32') {
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path "${dir}\\*" -DestinationPath "${zipPath}" -CompressionLevel Optimal`,
    ], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: dir, stdio: 'inherit' });
  }
}

const stage = path.join(DIST_DIR, '_stage_local');
copyDir(EXT_DIR, stage);

const mf = JSON.parse(fs.readFileSync(path.join(stage, 'manifest.json'), 'utf8'));
if (!mf.key) {
  throw new Error('extension/manifest.json 缺少固定公钥 key，本地解压加载将无法获得稳定受信任扩展 ID');
}

const outZip = path.join(DIST_DIR, `jam-chrome-extension-v${version}.zip`);
zipDir(stage, outZip);
fs.rmSync(stage, { recursive: true, force: true });
const kb = (fs.statSync(outZip).size / 1024).toFixed(1);
console.log(`✅ Built ${path.relative(ROOT, outZip)} (${kb} KB, fixed key preserved)`);
