/* 源码编码模块回归：BOM、UTF-8/GBK 自动识别、按原编码写回、换行保留。 */
const E = require('./src/encoding.js');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}
function bytes(text) { return new TextEncoder().encode(text); }
function arr(a) { return Uint8Array.from(a); }

{
  const r = E.decodeAuto(bytes('void main() {}\n'));
  check('纯 ASCII 默认 UTF-8', r.encoding === 'UTF-8' && r.bom === false && r.text === 'void main() {}\n');
}

{
  const r = E.decodeAuto(bytes('// 中文注释\n'));
  check('UTF-8 中文正常读取', r.text === '// 中文注释\n' && r.encoding === 'UTF-8' && r.uncertain === false);
}

{
  const r = E.decodeAuto(arr([0xEF, 0xBB, 0xBF].concat(Array.from(bytes('// 中文\n')))));
  check('UTF-8 BOM 识别并从正文剥离', r.encoding === 'UTF-8' && r.bom === true && r.text === '// 中文\n');
}

{
  const gbk = arr([0xD6, 0xD0, 0xCE, 0xC4]); /* 中文 */
  const r = E.decodeAuto(gbk);
  check('GBK 自动识别', r.text === '中文' && r.encoding === 'GBK' && r.uncertain === false);
}

{
  const out = E.encode('// 中文注释\n', 'GBK', { eol: 'lf' });
  const back = E.decodeAuto(out);
  check('GBK 写回后仍是 GBK', back.encoding === 'GBK' && back.text === '// 中文注释\n');
  check('GBK 不写 UTF-8 BOM', out[0] !== 0xEF || out[1] !== 0xBB);
}

{
  const crlf = E.encode('A\n中文\n', 'GBK', { eol: 'crlf' });
  const back = E.decodeAuto(crlf);
  check('GBK + CRLF 可还原', back.text === 'A\n中文\n' && back.eol === 'crlf');
  check('CRLF 字节里确实有 0D 0A', crlf.indexOf(0x0D) >= 0 && crlf.indexOf(0x0A) >= 0);
}

{
  const le = E.encode('A-文', 'UTF-16LE', { bom: true });
  const r = E.decodeAuto(le);
  check('UTF-16LE BOM', r.encoding === 'UTF-16LE' && r.bom === true && r.text === 'A-文');
}

{
  const be = E.encode('A-文', 'UTF-16BE', { bom: true });
  const r = E.decodeAuto(be);
  check('UTF-16BE BOM', r.encoding === 'UTF-16BE' && r.bom === true && r.text === 'A-文');
}

{
  const noBom = arr([0x41, 0, 0x42, 0, 0x43, 0, 0x44, 0]);
  const r = E.decodeAuto(noBom);
  check('UTF-16LE 无 BOM 按 NUL 规律识别', r.encoding === 'UTF-16LE' && r.text === 'ABCD');
}

{
  const text = 'A\r\nB\r\nC';
  check('CRLF 检测', E.detectEol(text) === 'crlf');
  check('换行归一化', E.normalizeNewlines(text) === 'A\nB\nC');
  check('按 CRLF 写回', E.applyEol('A\nB\nC', 'crlf') === 'A\r\nB\r\nC');
}

{
  let thrown = false;
  try { E.encode('中文😀', 'GBK'); } catch (e) { thrown = e.code === 'ENCODING_UNSUPPORTED'; }
  check('GBK 遇到 emoji 明确报错', thrown);
}

{
  const r = E.decodeAuto(arr([0xFF, 0xFF]));
  check('无法识别时标记 uncertain', r.uncertain === true && r.encoding === 'UTF-8');
}

{
  check('编码标签：UTF-8 BOM', E.label('UTF-8', true) === 'UTF-8+BOM');
  check('编码标签：GBK', E.label('GBK', false) === 'GBK');
  check('编码名可带 +BOM', E.normalizeEncoding('UTF-8+BOM') === 'UTF-8'
    && E.normalizeEncoding('UTF-16LE+BOM') === 'UTF-16LE');
  check('下拉值：UTF-8 BOM', E.selectValue('UTF-8', true) === 'UTF-8-BOM');
  const from = E.fromSelect('GBK');
  check('下拉值转编码：GBK', from && from.encoding === 'GBK' && from.bom === false);
  const bom = E.fromSelect('UTF-8-BOM');
  check('下拉值转编码：UTF-8 BOM', bom && bom.encoding === 'UTF-8' && bom.bom === true);
}

{
  const r = E.decodeAuto(new Uint8Array(0));
  check('空文件默认 UTF-8', r.encoding === 'UTF-8' && r.text === '' && r.bom === false);
}

{
  const euro = E.encode('€', 'GBK');
  check('GBK 欧元符号可写', euro.length === 1 && euro[0] === 0x80);
}

{
  const gb4 = E.encode('😀𠮷㐀', 'GB18030');
  const back = E.decodeAuto(gb4);
  check('GB18030 四字节可写回', back.encoding === 'GB18030' && back.text === '😀𠮷㐀');
  check('GB18030 四字节结构', gb4.length === 12 && gb4[0] === 0x94 && gb4[1] === 0x39);
}

{
  const r = E.decodeAuto(arr([0x81, 0x30]));
  check('GB18030 不完整序列仍标记 uncertain', r.uncertain === true && r.encoding === 'UTF-8');
}

{
  const ok = E.decodeTry(arr([0xD6, 0xD0, 0xCE, 0xC4]), 'GBK');
  const bad = E.decodeTry(arr([0xD6, 0xD0, 0xCE, 0xC4]), 'UTF-8');
  check('decodeTry 按指定编码成功', ok.ok && ok.text === '中文' && ok.encoding === 'GBK');
  check('decodeTry 严格失败可捕获', bad.ok === false && !!bad.error);
  check('GB18030 标签与下拉值', E.label('GB18030', false) === 'GB18030'
    && E.selectValue('GB18030', false) === 'GB18030'
    && E.fromSelect('GB18030').encoding === 'GB18030');
}

console.log('\n编码测试：' + pass + ' 通过，' + fail + ' 失败');
if (fail) process.exit(1);
