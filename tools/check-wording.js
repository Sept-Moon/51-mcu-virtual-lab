/* 文案断言：源码、文档、页面上不得再出现旧教程/旧课程字样。
 * 纯 Node 实现，不依赖浏览器，CI 里几秒钟跑完。
 * 用法：node tools/check-wording.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/* 扫描范围：会被打进页面或直接给读者看的文本类文件 */
const SCAN_DIRS = ['src', 'docs'];
const SCAN_FILES = ['README.md', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md', 'build.py'];
const EXTS = new Set(['.js', '.html', '.css', '.md', '.py', '.json']);

/* 跳过：构建产物、依赖、截图、本脚本自身 */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'screenshots']);

/* 禁止词表：re 命中即失败；why 说明该改成什么 */
const BAN = [
  { re: /江协|江科大|jiangxie|jiangke/i, why: '旧教程机构名，应改为中性的「配套例程」表述' },
  { re: /官方例程/, why: '应写作「配套例程」' },
  { re: /课程例子|课程\s*22\.1|预置电路（课程/, why: '旧课程标签，应改为「预置电路（示例）」等功能标签' }
];

let failed = 0;
const hits = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full);
    } else if (EXTS.has(path.extname(entry.name))) {
      check(full);
    }
  }
}

function check(file) {
  if (path.resolve(file) === path.resolve(__filename)) return;
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of BAN) {
      if (rule.re.test(line)) {
        failed++;
        hits.push({
          file: path.relative(ROOT, file).replace(/\\/g, '/'),
          line: i + 1,
          text: line.trim().slice(0, 120),
          why: rule.why
        });
      }
    }
  });
}

for (const dir of SCAN_DIRS) {
  const full = path.join(ROOT, dir);
  if (fs.existsSync(full)) walk(full);
}
for (const f of SCAN_FILES) {
  const full = path.join(ROOT, f);
  if (fs.existsSync(full)) check(full);
}

if (failed === 0) {
  console.log('文案断言：扫描 ' + [...SCAN_DIRS, ...SCAN_FILES].join('、') + '，未发现旧教程/旧课程字样');
  process.exit(0);
}

console.log('文案断言：发现 ' + failed + ' 处残留');
for (const h of hits) {
  console.log('  FAIL  ' + h.file + ':' + h.line + '  ' + h.why);
  console.log('        ' + h.text);
}
process.exit(1);