/* 源码文件编码：识别、解码、按原编码写回。
   - 打开时按字节读，先看 BOM，再试 UTF-8，失败后回退 GBK；
   - 每个文件记录 encoding / bom / eol，保存时不要统一改成 UTF-8；
   - GBK 没有浏览器原生编码器，这里用 TextDecoder 反向建立字符表。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.C51Encoding = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var UTF8_BOM = [0xEF, 0xBB, 0xBF];
  var UTF16LE_BOM = [0xFF, 0xFE];
  var UTF16BE_BOM = [0xFE, 0xFF];
  var gbkMap = null;

  /* GB18030 四字节区间（由 Python 的 gb18030 编解码器生成）：
     [指针起, 指针止, Unicode 起]。指针按 b1/b2/b3/b4 的十进制位权计算，
     Unicode 在区间内与指针线性对应。 */
  var GB18030_RANGES = [
    [0,35,128],[36,37,165],[38,44,169],[45,49,178],[50,80,184],[81,88,216],[89,94,226],[95,95,235],
    [96,99,238],[100,102,244],[103,103,248],[104,104,251],[105,108,253],[109,125,258],[126,132,276],
    [133,147,284],[148,171,300],[172,174,325],[175,178,329],[179,207,334],[208,305,364],[306,306,463],
    [307,307,465],[308,308,467],[309,309,469],[310,310,471],[311,311,473],[312,312,475],[313,340,477],
    [341,427,506],[428,442,594],[443,543,610],[544,544,712],[545,557,716],[558,740,730],[741,741,930],
    [742,748,938],[749,749,962],[750,804,970],[805,818,1026],[819,819,1104],[820,7921,1106],
    [7922,7923,8209],[7924,7924,8215],[7925,7926,8218],[7927,7933,8222],[7934,7942,8231],
    [7943,7943,8241],[7944,7944,8244],[7945,7949,8246],[7950,8061,8252],[8062,8147,8365],
    [8148,8148,8452],[8149,8151,8454],[8152,8163,8458],[8164,8173,8471],[8174,8235,8482],
    [8236,8239,8556],[8240,8261,8570],[8262,8263,8596],[8264,8373,8602],[8374,8379,8713],
    [8380,8380,8720],[8381,8383,8722],[8384,8387,8726],[8388,8389,8731],[8390,8391,8737],
    [8392,8392,8740],[8393,8393,8742],[8394,8395,8748],[8396,8400,8751],[8401,8405,8760],
    [8406,8415,8766],[8416,8418,8777],[8419,8423,8781],[8424,8436,8787],[8437,8438,8802],
    [8439,8444,8808],[8445,8481,8816],[8482,8484,8854],[8485,8495,8858],[8496,8520,8870],
    [8521,8602,8896],[8603,8935,8979],[8936,8945,9322],[8946,9045,9372],[9046,9049,9548],
    [9050,9062,9588],[9063,9065,9616],[9066,9075,9622],[9076,9091,9634],[9092,9099,9652],
    [9100,9107,9662],[9108,9110,9672],[9111,9112,9676],[9113,9130,9680],[9131,9161,9702],
    [9162,9163,9735],[9164,9217,9738],[9218,9218,9793],[9219,11328,9795],[11329,11330,11906],
    [11331,11333,11909],[11334,11335,11913],[11336,11345,11917],[11346,11360,11928],
    [11361,11362,11944],[11363,11365,11947],[11366,11369,11951],[11370,11371,11956],
    [11372,11374,11960],[11375,11388,11964],[11389,11681,11979],[11682,11685,12284],
    [11686,11686,12292],[11687,11691,12312],[11692,11693,12319],[11694,11713,12330],
    [11714,11715,12351],[11716,11722,12436],[11723,11724,12447],[11725,11729,12535],
    [11730,11735,12543],[11736,11981,12586],[11982,11988,12842],[11989,12101,12850],
    [12102,12335,12964],[12336,12347,13200],[12348,12349,13215],[12350,12383,13218],
    [12384,12392,13253],[12393,12394,13263],[12395,12396,13267],[12397,12509,13270],
    [12510,12552,13384],[12553,12850,13428],[12851,12961,13727],[12962,12972,13839],
    [12973,13737,13851],[13738,13822,14617],[13823,13918,14703],[13919,13932,14801],
    [13933,14079,14816],[14080,14297,14964],[14298,14584,15183],[14585,14697,15471],
    [14698,15582,15585],[15583,15846,16471],[15847,16317,16736],[16318,16433,17208],
    [16434,16437,17325],[16438,16480,17330],[16481,16728,17374],[16729,17101,17623],
    [17102,17121,17997],[17122,17314,18018],[17315,17319,18212],[17320,17401,18218],
    [17402,17417,18301],[17418,17858,18318],[17859,17908,18760],[17909,17910,18811],
    [17911,17914,18814],[17915,17915,18820],[17916,17935,18823],[17936,17938,18844],
    [17939,17960,18848],[17961,18663,18872],[18664,18702,19576],[18703,18813,19620],
    [18814,18961,19738],[18962,19042,19887],[19043,33468,40870],[33469,33469,59244],
    [33470,33470,59336],[33471,33483,59367],[33484,33484,59413],[33485,33489,59417],
    [33490,33496,59423],[33497,33500,59431],[33501,33504,59437],[33505,33512,59443],
    [33513,33519,59452],[33520,33535,59460],[33536,33549,59478],[33550,37844,59493],
    [37845,37920,63789],[37921,37947,63866],[37948,38028,63894],[38029,38037,63976],
    [38038,38063,63986],[38064,38064,64016],[38065,38065,64018],[38066,38068,64021],
    [38069,38074,64025],[38075,38075,64034],[38076,38077,64037],[38078,39107,64042],
    [39108,39108,65074],[39109,39112,65093],[39113,39113,65107],[39114,39114,65112],
    [39115,39115,65127],[39116,39264,65132],[39265,39393,65375],[39394,39419,65510],
    [189000,1237575,65536]
  ];

  function decoder(label, fatal) {
    var TD = typeof TextDecoder !== 'undefined' ? TextDecoder : null;
    if (!TD) throw new Error('当前环境不支持 TextDecoder');
    return new TD(label, { fatal: !!fatal });
  }

  function encoder() {
    var TE = typeof TextEncoder !== 'undefined' ? TextEncoder : null;
    if (!TE) throw new Error('当前环境不支持 TextEncoder');
    return new TE();
  }

  function toBytes(input) {
    if (input == null) return new Uint8Array(0);
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (Array.isArray(input)) return Uint8Array.from(input);
    throw new Error('无法识别的文件数据');
  }

  function concat(parts) {
    var total = 0, i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total), at = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], at); at += parts[i].length; }
    return out;
  }

  function startsWith(bytes, seq) {
    if (bytes.length < seq.length) return false;
    for (var i = 0; i < seq.length; i++) if (bytes[i] !== seq[i]) return false;
    return true;
  }

  function normalizeEncoding(value) {
    var v = String(value == null ? '' : value).trim().toUpperCase()
      .replace(/[\s_]/g, '-')
      .replace(/\+BOM$/i, '-BOM');
    if (v === 'UTF8' || v === 'UTF-8' || v === 'UTF-8-BOM') return 'UTF-8';
    if (v === 'GBK' || v === 'GB2312' || v === 'ANSI' || v === 'CP936') return 'GBK';
    if (v === 'GB18030' || v === 'GB18030-2000' || v === 'GB18030-2005') return 'GB18030';
    if (v === 'UTF16LE' || v === 'UTF-16LE' || v === 'UTF-16LE-BOM') return 'UTF-16LE';
    if (v === 'UTF16BE' || v === 'UTF-16BE' || v === 'UTF-16BE-BOM') return 'UTF-16BE';
    return 'UTF-8';
  }

  function normalizeBom(encoding, bom) {
    var enc = normalizeEncoding(encoding);
    return !!bom && (enc === 'UTF-8' || enc === 'UTF-16LE' || enc === 'UTF-16BE');
  }

  function label(encoding, bom) {
    var enc = normalizeEncoding(encoding);
    if (enc === 'UTF-8') return normalizeBom(enc, bom) ? 'UTF-8+BOM' : 'UTF-8';
    return enc;
  }

  function selectValue(encoding, bom) {
    var enc = normalizeEncoding(encoding);
    if (enc === 'UTF-8') return normalizeBom(enc, bom) ? 'UTF-8-BOM' : 'UTF-8';
    return enc;
  }

  function fromSelect(value) {
    var v = String(value == null ? '' : value).trim();
    if (v === 'UTF-8-BOM') return { encoding: 'UTF-8', bom: true };
    if (v === 'UTF-8') return { encoding: 'UTF-8', bom: false };
    if (v === 'GBK') return { encoding: 'GBK', bom: false };
    if (v === 'GB18030') return { encoding: 'GB18030', bom: false };
    if (v === 'UTF-16LE') return { encoding: 'UTF-16LE', bom: true };
    if (v === 'UTF-16BE') return { encoding: 'UTF-16BE', bom: true };
    return null;
  }

  function detectEol(text) {
    var s = String(text == null ? '' : text);
    var crlf = 0, lf = 0, cr = 0;
    for (var i = 0; i < s.length; i++) {
      if (s.charAt(i) === '\r') {
        if (s.charAt(i + 1) === '\n') { crlf++; i++; } else cr++;
      } else if (s.charAt(i) === '\n') lf++;
    }
    if (crlf > 0 && crlf >= lf && crlf >= cr) return 'crlf';
    if (cr > 0 && cr > lf) return 'cr';
    return 'lf';
  }

  function normalizeNewlines(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  }

  function applyEol(text, eol) {
    var s = normalizeNewlines(text);
    if (eol === 'crlf') return s.replace(/\n/g, '\r\n');
    if (eol === 'cr') return s.replace(/\n/g, '\r');
    return s;
  }

  function looksLikeUtf16(bytes) {
    if (!bytes.length || bytes.length % 2 || bytes.length < 8) return '';
    var pairs = bytes.length / 2, evenZero = 0, oddZero = 0;
    for (var i = 0; i < bytes.length; i += 2) {
      if (bytes[i] === 0) evenZero++;
      if (bytes[i + 1] === 0) oddZero++;
    }
    if (oddZero > pairs * 0.2 && evenZero < pairs * 0.08) return 'UTF-16LE';
    if (evenZero > pairs * 0.2 && oddZero < pairs * 0.08) return 'UTF-16BE';
    return '';
  }

  function decodeKnown(bytes, encoding, bom, strict) {
    var enc = normalizeEncoding(encoding);
    var start = bom ? (enc === 'UTF-8' ? 3 : 2) : 0;
    var body = bytes.subarray(Math.min(start, bytes.length));
    var td = decoder(enc === 'GBK' ? 'gbk' : enc === 'GB18030' ? 'gb18030'
      : enc === 'UTF-16LE' ? 'utf-16le' : enc === 'UTF-16BE' ? 'utf-16be' : 'utf-8', !!strict);
    return td.decode(body);
  }

  function decodeTry(input, encoding, bom) {
    var bytes = toBytes(input);
    try {
      var text = decodeKnown(bytes, encoding, bom, true);
      var enc = normalizeEncoding(encoding);
      return {
        ok: true,
        text: normalizeNewlines(text),
        encoding: enc,
        bom: normalizeBom(enc, bom),
        eol: detectEol(text)
      };
    } catch (e) {
      return { ok: false, error: e };
    }
  }

  function makeResult(bytes, encoding, bom, text, uncertain) {
    var clean = normalizeNewlines(text);
    return {
      text: clean,
      encoding: normalizeEncoding(encoding),
      bom: normalizeBom(encoding, bom),
      eol: detectEol(text),
      uncertain: !!uncertain
    };
  }

  /* WHATWG 的 gbk 解码器其实也认 GB18030 四字节，不能靠“gbk 能解”来区分。
     先扫合法四字节结构：lead 81-FE + 30-39 + lead 81-FE + 30-39。 */
  function hasGb18030FourByte(bytes) {
    for (var i = 0; i + 3 < bytes.length; i++) {
      var b1 = bytes[i], b2 = bytes[i + 1], b3 = bytes[i + 2], b4 = bytes[i + 3];
      if (b1 >= 0x81 && b1 <= 0xFE && b2 >= 0x30 && b2 <= 0x39
        && b3 >= 0x81 && b3 <= 0xFE && b4 >= 0x30 && b4 <= 0x39) return true;
    }
    return false;
  }

  function decodeAuto(input) {
    var bytes = toBytes(input);
    if (!bytes.length) return makeResult(bytes, 'UTF-8', false, '', false);

    if (startsWith(bytes, UTF8_BOM)) {
      var bomText;
      var bomOk = true;
      try { bomText = decoder('utf-8', true).decode(bytes.subarray(3)); }
      catch (e) { bomOk = false; bomText = decoder('utf-8', false).decode(bytes.subarray(3)); }
      return makeResult(bytes, 'UTF-8', true, bomText, !bomOk);
    }
    if (startsWith(bytes, UTF16LE_BOM)) {
      var leText;
      var leOk = true;
      try { leText = decoder('utf-16le', true).decode(bytes.subarray(2)); }
      catch (e) { leOk = false; leText = decoder('utf-16le', false).decode(bytes.subarray(2)); }
      return makeResult(bytes, 'UTF-16LE', true, leText, !leOk);
    }
    if (startsWith(bytes, UTF16BE_BOM)) {
      var beText;
      var beOk = true;
      try { beText = decoder('utf-16be', true).decode(bytes.subarray(2)); }
      catch (e) { beOk = false; beText = decoder('utf-16be', false).decode(bytes.subarray(2)); }
      return makeResult(bytes, 'UTF-16BE', true, beText, !beOk);
    }

    var guessed = looksLikeUtf16(bytes);
    if (guessed) {
      try {
        var utf16Text = decoder(guessed === 'UTF-16LE' ? 'utf-16le' : 'utf-16be', true).decode(bytes);
        if (utf16Text.indexOf('\u0000') < 0) {
          return makeResult(bytes, guessed, false, utf16Text, false);
        }
      } catch (e16) { /* 不是 UTF-16，继续按 UTF-8/GBK 判断 */ }
    }

    try {
      return makeResult(bytes, 'UTF-8', false, decoder('utf-8', true).decode(bytes), false);
    } catch (e8) {
      if (hasGb18030FourByte(bytes)) {
        try {
          return makeResult(bytes, 'GB18030', false, decoder('gb18030', true).decode(bytes), false);
        } catch (e4) { /* 继续按 GBK 试 */ }
      }
      try {
        return makeResult(bytes, 'GBK', false, decoder('gbk', true).decode(bytes), false);
      } catch (eg) {
        try {
          return makeResult(bytes, 'GB18030', false, decoder('gb18030', true).decode(bytes), false);
        } catch (eg30) {
          var loose = decoder('utf-8', false).decode(bytes);
          return makeResult(bytes, 'UTF-8', false, loose, true);
        }
      }
    }
  }

  function buildGbkMap() {
    var map = Object.create(null);
    var td = decoder('gbk', true);
    map['\u20AC'] = [0x80];             /* GBK 的欧元符号 */
    for (var lead = 0x81; lead <= 0xFE; lead++) {
      for (var trail = 0x40; trail <= 0xFE; trail++) {
        if (trail === 0x7F) continue;
        try {
          var ch = td.decode(Uint8Array.from([lead, trail]));
          if (ch.length === 1 && ch !== '\uFFFD' && !map[ch]) map[ch] = [lead, trail];
        } catch (e) { /* 这个双字节位置没有字符 */ }
      }
    }
    return map;
  }

  function unsupported(ch) {
    var err = new Error('字符“' + ch + '”不在 GBK/GB18030 字符集里，无法按当前编码保存；请改用 UTF-8。');
    err.code = 'ENCODING_UNSUPPORTED';
    return err;
  }

  function fourByte(pointer) {
    var b1 = 0x81 + Math.floor(pointer / 12600);
    var rest = pointer % 12600;
    var b2 = 0x30 + Math.floor(rest / 1260);
    rest %= 1260;
    var b3 = 0x81 + Math.floor(rest / 10);
    var b4 = 0x30 + (rest % 10);
    return [b1, b2, b3, b4];
  }

  function gb18030Range(cp) {
    for (var i = 0; i < GB18030_RANGES.length; i++) {
      var r = GB18030_RANGES[i];
      var span = r[1] - r[0];
      if (cp >= r[2] && cp <= r[2] + span) return r;
    }
    return null;
  }

  function encodeGbk(text) {
    if (!gbkMap) gbkMap = buildGbkMap();
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (code <= 0x7F) { out.push(code); continue; }
      var ch = text.charAt(i);
      if (code >= 0xD800 && code <= 0xDBFF) ch += text.charAt(i + 1);
      var pair = gbkMap[ch];
      if (!pair) throw unsupported(ch);
      for (var k = 0; k < pair.length; k++) out.push(pair[k]);
      if (ch.length === 2) i++;
    }
    return Uint8Array.from(out);
  }

  function encodeGb18030(text) {
    if (!gbkMap) gbkMap = buildGbkMap();
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (code <= 0x7F) { out.push(code); continue; }
      var ch = text.charAt(i);
      var pair = null;
      if (!(code >= 0xD800 && code <= 0xDBFF)) pair = gbkMap[ch];
      if (pair) {
        for (var k = 0; k < pair.length; k++) out.push(pair[k]);
        continue;
      }
      var cp = text.codePointAt ? text.codePointAt(i) : code;
      var r = gb18030Range(cp);
      if (!r) throw unsupported(text.slice(i, i + 2));
      var bytes = fourByte(r[0] + (cp - r[2]));
      for (var b = 0; b < bytes.length; b++) out.push(bytes[b]);
      if (cp > 0xFFFF) i++;
    }
    return Uint8Array.from(out);
  }

  function encodeUtf16(text, little, bom) {
    var out = new Uint8Array(text.length * 2 + (bom ? 2 : 0));
    var at = 0;
    if (bom) {
      out[at++] = little ? 0xFF : 0xFE;
      out[at++] = little ? 0xFE : 0xFF;
    }
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (little) { out[at++] = code & 0xFF; out[at++] = (code >> 8) & 0xFF; }
      else { out[at++] = (code >> 8) & 0xFF; out[at++] = code & 0xFF; }
    }
    return out;
  }

  function encode(text, encoding, options) {
    var opts = options || {};
    var enc = normalizeEncoding(encoding);
    var body = applyEol(text, opts.eol || 'lf');
    if (enc === 'GBK') return encodeGbk(body);
    if (enc === 'GB18030') return encodeGb18030(body);
    if (enc === 'UTF-16LE' || enc === 'UTF-16BE') {
      return encodeUtf16(body, enc === 'UTF-16LE', !!opts.bom);
    }
    var utf8 = encoder().encode(body);
    if (!opts.bom) return utf8;
    return concat([Uint8Array.from(UTF8_BOM), utf8]);
  }

  return {
    normalizeEncoding: normalizeEncoding,
    normalizeBom: normalizeBom,
    label: label,
    selectValue: selectValue,
    fromSelect: fromSelect,
    detectEol: detectEol,
    normalizeNewlines: normalizeNewlines,
    applyEol: applyEol,
    decodeAuto: decodeAuto,
    decodeKnown: decodeKnown,
    decodeTry: decodeTry,
    encode: encode
  };
});
