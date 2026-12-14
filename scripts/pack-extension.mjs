// 打包 Chrome Web Store 与 Microsoft Edge Add-ons 商店发布包
// 关键处理：Chrome 与 Edge 商店均禁止 manifest.json 中保留开发期固定公钥 "key"，
// 本脚本会复制 extension/ 到临时构建目录、移除 "key" 字段并打包为干净的 .zip。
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

function buildTarget(target) {
  const stage = path.join(DIST_DIR, `_stage_${target}`);
  fs.rmSync(stage, { recursive: true, force: true });
  copyDir(EXT_DIR, stage);

  const mfPath = path.join(stage, 'manifest.json');
  const mf = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
  // 商店提交必须移除开发期固定 key（商店签名后会自动分配正式 Extension ID）
  delete mf.key;
  if (target === 'edge') {
    mf.minimum_chrome_version = mf.minimum_chrome_version || '116';
  }
  fs.writeFileSync(mfPath, JSON.stringify(mf, null, 2) + '\n', 'utf8');

  const outZip = path.join(DIST_DIR, `jam-chrome-${target}-v${version}.zip`);
  zipDir(stage, outZip);
  fs.rmSync(stage, { recursive: true, force: true });
  const kb = (fs.statSync(outZip).size / 1024).toFixed(1);
  console.log(`✅ Built ${path.relative(ROOT, outZip)} (${kb} KB)`);
}

buildTarget('chrome');
buildTarget('edge');
