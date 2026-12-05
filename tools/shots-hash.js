/* 截图指纹：打印 docs/screenshots 下每张图的 sha256 前 12 位，再给一个总摘要。
 * 不写文件、不落仓库，用来看「改完代码截图到底有没有重拍」。
 * 用法：npm run shots:hash    或    node tools/shots-hash.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'docs', 'screenshots');

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (path.extname(entry.name) === '.png') out.push(full);
  }
  return out;
}

if (!fs.existsSync(DIR)) {
  console.log('没有 docs/screenshots 目录');
  process.exit(1);
}

const files = walk(DIR, []).sort();
const rows = [];
const total = crypto.createHash('sha256');

for (const file of files) {
  const buf = fs.readFileSync(file);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const rel = path.relative(DIR, file).replace(/\\/g, '/');
  rows.push({ rel, sha, size: buf.length });
  total.update(rel + ':' + sha + '\n');
}

console.log('截图指纹（' + rows.length + ' 张）');
for (const r of rows) {
  console.log('  ' + r.sha.slice(0, 12) + '  ' + String(Math.round(r.size / 1024)).padStart(4) + ' KB  ' + r.rel);
}
console.log('');
console.log('总摘要 sha256 = ' + total.digest('hex'));
console.log('重拍后把这个总摘要贴进提交说明或聊天里，就能判断截图有没有真的变。');