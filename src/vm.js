/* ==========================================================================
 * C51 教学级解释器（纯逻辑，无 DOM 依赖，可在浏览器或 Node 中运行）
 * 支持：变量/数组/函数、static 局部变量、if/while/for/do-while/switch、
 *       位运算、位变量、sbit、P0~P3 端口读写、Delay 虚拟时间、
 *       _crol_/_cror_ 循环移位、定时器 0/1（含中断 1/3）、串口发送（SBUF）。
 * 执行方式为 generator 协程，while(1) 不会卡死界面。
 *
 * 时间基准：vtime 是虚拟毫秒。12MHz 下 1 个机器周期 = 1us，
 * 所以定时器计数 = 初值 + (vtime - 启动时刻) * 1000。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.C51 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SIG = '__c51_signal__';

  function VmError(message, line) {
    this.name = 'VmError';
    this.message = message;
    this.line = line || 0;
  }
  VmError.prototype = Object.create(Error.prototype);
  VmError.prototype.toString = function () {
    return (this.line ? '第 ' + this.line + ' 行：' : '') + this.message;
  };

  /* ---------------- 预处理：条件编译 + 宏 ---------------- */
  /* 支持：#define（对象式与函数式）、#undef、#ifdef/#ifndef/#if/#elif/#else/#endif。
     include 由工程层先展开，这里遇到 #include 直接留空行。 */
  function parseDefine(rest, macros) {
    var nm = /^([A-Za-z_]\w*)/.exec(rest);
    if (!nm) return;
    var name = nm[1];
    var after = rest.slice(name.length);
    if (after.charAt(0) === '(') {
      var close = after.indexOf(')');
      if (close < 0) return;
      var raw = after.slice(1, close).trim();
      macros[name] = {
        params: raw ? raw.split(',').map(function (s) { return s.trim(); }) : [],
        body: after.slice(close + 1).trim()
      };
      return;
    }
    macros[name] = { params: null, body: after.trim() };
  }

  /* #if 的常量表达式解析：只接受整数、括号和运算符，不执行任何代码。
     这里刻意不使用动态代码执行，避免把用户源码里的表达式送进 JS 引擎。 */
  var IF_TOKEN_RE = /^(?:0x[0-9a-fA-F]+|\d+|<<|>>>|>>|<=|>=|==|!=|&&|\|\||[()!~+\-*/%<>&|^?:])/;

  function ifTokenize(text) {
    var s = String(text).replace(/\s+/g, '');
    var tokens = [];
    while (s) {
      var m = IF_TOKEN_RE.exec(s);
      if (!m) throw new Error('bad token');
      tokens.push(m[0]);
      s = s.slice(m[0].length);
    }
    return tokens;
  }

  function ifNumber(token) {
    return token.slice(0, 2).toLowerCase() === '0x' ? parseInt(token, 16) : parseInt(token, 10);
  }

  function ifPrimary(st) {
    var token = st.tokens[st.i++];
    if (token === '(') {
      var v = ifConditional(st);
      if (st.tokens[st.i++] !== ')') throw new Error('missing )');
      return v;
    }
    if (/^(?:0x[0-9a-fA-F]+|\d+)$/.test(token || '')) return ifNumber(token);
    throw new Error('bad number');
  }

  function ifUnary(st) {
    var t = st.tokens[st.i];
    if (t === '!') { st.i++; return !ifUnary(st); }
    if (t === '~') { st.i++; return ~ifUnary(st); }
    if (t === '+') { st.i++; return +ifUnary(st); }
    if (t === '-') { st.i++; return -ifUnary(st); }
    return ifPrimary(st);
  }

  function ifMul(st) {
    var v = ifUnary(st), t;
    while ((t = st.tokens[st.i]) === '*' || t === '/' || t === '%') {
      st.i++;
      var r = ifUnary(st);
      if (t === '*') v = v * r;
      else if (t === '/') v = v / r;
      else v = v % r;
    }
    return v;
  }

  function ifAdd(st) {
    var v = ifMul(st), t;
    while ((t = st.tokens[st.i]) === '+' || t === '-') {
      st.i++;
      var r = ifMul(st);
      v = t === '+' ? v + r : v - r;
    }
    return v;
  }

  function ifShift(st) {
    var v = ifAdd(st), t;
    while ((t = st.tokens[st.i]) === '<<' || t === '>>' || t === '>>>') {
      st.i++;
      var r = ifAdd(st);
      if (t === '<<') v = v << r;
      else if (t === '>>') v = v >> r;
      else v = v >>> r;
    }
    return v;
  }

  function ifRel(st) {
    var v = ifShift(st), t;
    while ((t = st.tokens[st.i]) === '<' || t === '<=' || t === '>' || t === '>=') {
      st.i++;
      var r = ifShift(st);
      if (t === '<') v = v < r;
      else if (t === '<=') v = v <= r;
      else if (t === '>') v = v > r;
      else v = v >= r;
    }
    return v;
  }

  function ifEq(st) {
    var v = ifRel(st), t;
    while ((t = st.tokens[st.i]) === '==' || t === '!=') {
      st.i++;
      var r = ifRel(st);
      v = t === '==' ? v === r : v !== r;
    }
    return v;
  }

  function ifBitAnd(st) {
    var v = ifEq(st);
    while (st.tokens[st.i] === '&') { st.i++; v = v & ifEq(st); }
    return v;
  }

  function ifBitXor(st) {
    var v = ifBitAnd(st);
    while (st.tokens[st.i] === '^') { st.i++; v = v ^ ifBitAnd(st); }
    return v;
  }

  function ifBitOr(st) {
    var v = ifBitXor(st);
    while (st.tokens[st.i] === '|') { st.i++; v = v | ifBitXor(st); }
    return v;
  }

  function ifAnd(st) {
    var v = ifBitOr(st);
    while (st.tokens[st.i] === '&&') { st.i++; v = !!v && !!ifBitOr(st); }
    return v;
  }

  function ifOr(st) {
    var v = ifAnd(st);
    while (st.tokens[st.i] === '||') { st.i++; v = !!v || !!ifAnd(st); }
    return v;
  }

  function ifConditional(st) {
    var c = ifOr(st);
    if (st.tokens[st.i] === '?') {
      st.i++;
      var yes = ifConditional(st);
      if (st.tokens[st.i] === ':') st.i++;
      var no = ifConditional(st);
      return c ? yes : no;
    }
    return c;
  }

  function evalIf(expr, macros) {
    var e = String(expr || '').trim();
    if (!e) return true;
    e = e.replace(/defined\s*\(\s*([A-Za-z_]\w*)\s*\)/g, function (_, n) {
      return macros[n] ? '1' : '0';
    });
    e = e.replace(/\bdefined\s+([A-Za-z_]\w*)/g, function (_, n) {
      return macros[n] ? '1' : '0';
    });
    /* 宏先展开成它的数值，#if VERSION >= 2 这种写法才能算出结果。
       只展开对象式宏；函数式宏在 #if 里没有意义，留给下面按 0 处理。 */
    for (var round = 0; round < 4; round++) {
      var before = e;
      e = e.replace(/\b([A-Za-z_]\w*)\b/g, function (name) {
        var m = macros[name];
        if (!m || m.params) return name;
        var body = String(m.body || '').replace(/\/\/.*$/, '').trim();
        return body ? '(' + body + ')' : '1';
      });
      if (e === before) break;
    }
    e = e.replace(/\b[A-Za-z_]\w*\b/g, '0');
    try {
      var st = { tokens: ifTokenize(e), i: 0 };
      var v = ifConditional(st);
      return st.i === st.tokens.length ? !!v : true;
    } catch (err) { return true; }
  }

  function readMacroArgs(text, openIdx) {
    var depth = 0, args = [], cur = '';
    for (var i = openIdx; i < text.length; i++) {
      var c = text[i];
      if (c === '(') {
        depth++;
        if (depth === 1) continue;
      } else if (c === ')') {
        depth--;
        if (depth === 0) { args.push(cur); return { args: args, end: i }; }
      }
      if (depth === 1 && c === ',') { args.push(cur); cur = ''; continue; }
      cur += c;
    }
    return null;
  }

  function expandMacros(text, macros) {
    for (var round = 0; round < 6; round++) {
      var before = text;
      Object.keys(macros).forEach(function (name) {
        var m = macros[name];
        if (!m.params) {
          text = text.replace(new RegExp('\\b' + name + '\\b', 'g'), m.body);
          return;
        }
        var re = new RegExp('\\b' + name + '\\s*\\(', 'g');
        var out = '', last = 0, hit;
        while ((hit = re.exec(text))) {
          var openIdx = text.indexOf('(', hit.index);
          var got = readMacroArgs(text, openIdx);
          if (!got) break;
          var body = m.body;
          m.params.forEach(function (p, idx) {
            var v = (got.args[idx] || '').trim();
            body = body.replace(new RegExp('\\b' + p + '\\b', 'g'), v);
          });
          out += text.slice(last, hit.index) + body;
          last = got.end + 1;
          re.lastIndex = last;
        }
        if (last) text = out + text.slice(last);
      });
      if (text === before) break;
    }
    return text;
  }

  function preprocess(src) {
    var macros = {};
    var stack = [];                   /* 每层：{ on: 本层是否生效, taken: 本层是否已有分支命中 } */
    function live() {
      for (var i = 0; i < stack.length; i++) if (!stack[i].on) return false;
      return true;
    }
    function liveParent() {
      for (var i = 0; i < stack.length - 1; i++) if (!stack[i].on) return false;
      return true;
    }
    var lines = src.replace(/\r\n?/g, '\n').split('\n').map(function (l) {
      var m = /^\s*#\s*(include|define|undef|ifdef|ifndef|if|elif|else|endif)\b([\s\S]*)$/.exec(l);
      if (!m) return live() ? l : '';
      var kw = m[1], rest = m[2].trim();
      if (kw === 'include') return '';
      if (kw === 'define' || kw === 'undef') {
        if (live()) {
          if (kw === 'define') parseDefine(rest, macros);
          else delete macros[rest.split(/\s+/)[0]];
        }
        return '';
      }
      if (kw === 'ifdef' || kw === 'ifndef' || kw === 'if') {
        var parentOn = live();
        var cond = false;
        if (parentOn) {
          if (kw === 'ifdef') cond = !!macros[rest.split(/\s+/)[0]];
          else if (kw === 'ifndef') cond = !macros[rest.split(/\s+/)[0]];
          else cond = evalIf(rest, macros);
        }
        stack.push({ on: parentOn && cond, taken: parentOn && cond });
        return '';
      }
      if (kw === 'elif') {
        var top = stack[stack.length - 1];
        if (top) {
          var ok = !top.taken && liveParent() && evalIf(rest, macros);
          top.on = ok;
          top.taken = top.taken || ok;
        }
        return '';
      }
      if (kw === 'else') {
        var tp = stack[stack.length - 1];
        if (tp) { tp.on = !tp.taken && liveParent(); tp.taken = true; }
        return '';
      }
      if (kw === 'endif') { stack.pop(); return ''; }
      return '';
    });
    return expandMacros(lines.join('\n'), macros);
  }

  /* ---------------- 词法分析 ---------------- */
  var OPS2 = ['<<=', '>>=', '==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '++', '--',
              '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^='];

  function tokenize(src) {
    var toks = [], i = 0, line = 1, n = src.length;
    while (i < n) {
      var c = src[i];
      if (c === '\n') { line++; i++; continue; }
      if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
        i += 2; continue;
      }
      if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
      var prevTk = toks.length ? toks[toks.length - 1] : null;
      /* .5 这种浮点只在表达式位置成立；P3.0 的点号留给后面的成员解析 */
      var dotStartsFloat = c === '.' && /[0-9]/.test(src[i + 1] || '')
        && !(prevTk && (prevTk.t === 'id' || prevTk.t === 'num' || prevTk.v === ')' || prevTk.v === ']'));
      if (/[0-9]/.test(c) || dotStartsFloat) {
        var s = '', hex = false, fl = false;
        if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) { hex = true; i += 2; }
        if (hex) {
          while (i < n && /[0-9a-fA-F]/.test(src[i])) s += src[i++];
        } else {
          if (c === '.') { fl = true; s += src[i++]; }
          while (i < n && /[0-9]/.test(src[i])) s += src[i++];
          if (!fl && src[i] === '.' && /[0-9]/.test(src[i + 1] || '')) {
            fl = true; s += src[i++];
            while (i < n && /[0-9]/.test(src[i])) s += src[i++];
          } else if (!fl && src[i] === '.' && !/[A-Za-z_]/.test(src[i + 1] || '')) {
            fl = true; s += src[i++];      /* 16. 这种写法 */
          }
          if (src[i] === 'e' || src[i] === 'E') {
            var ej = i + 1;
            if (src[ej] === '+' || src[ej] === '-') ej++;
            if (/[0-9]/.test(src[ej] || '')) {
              fl = true;
              s += src.slice(i, ej);
              i = ej;
              while (i < n && /[0-9]/.test(src[i])) s += src[i++];
            }
          }
        }
        while (i < n && /[uUlLfF]/.test(src[i])) { if (/[fF]/.test(src[i])) fl = true; i++; }
        var val = hex ? parseInt(s, 16) : (fl ? parseFloat(s) : parseInt(s, 10));
        if (isNaN(val)) throw new VmError('数字格式有误', line);
        var numTok = { t: 'num', v: val, line: line };
        if (fl) numTok.f = true;     /* 浮点常量：除法不能按整数截断 */
        toks.push(numTok);
        continue;
      }
      if (c === "'") {
        i++;
        var cv = 0;
        if (src[i] === '\\') {
          i++;
          var e = src[i++];
          cv = e === 'n' ? 10 : e === '0' ? 0 : e === 't' ? 9 : e === 'r' ? 13 : e.charCodeAt(0);
        } else { cv = src.charCodeAt(i); i++; }
        if (src[i] === "'") i++;
        toks.push({ t: 'num', v: cv, line: line });
        continue;
      }
      if (c === '"') {
        i++;
        var str = '';
        while (i < n && src[i] !== '"') {
          if (src[i] === '\\' && src[i + 1]) {
            i++;
            var es = src[i++];
            str += es === 'n' ? '\n' : es === 'r' ? '\r' : es === 't' ? '\t'
                 : es === '0' ? '\0' : es === '\\' ? '\\' : es === '"' ? '"' : es;
          } else str += src[i++];
        }
        i++;
        toks.push({ t: 'str', v: str, line: line });
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        var id = '';
        while (i < n && /[A-Za-z0-9_]/.test(src[i])) id += src[i++];
        toks.push({ t: 'id', v: id, line: line });
        continue;
      }
      var matched = null;
      for (var k = 0; k < OPS2.length; k++) {
        if (src.substr(i, OPS2[k].length) === OPS2[k]) { matched = OPS2[k]; break; }
      }
      if (!matched && /[+\-*/%=<>&|^~!?:;,(){}\[\].]/.test(c)) matched = c;
      if (!matched) throw new VmError('无法识别的字符 “' + c + '”', line);
      i += matched.length;
      toks.push({ t: 'op', v: matched, line: line });
    }
    toks.push({ t: 'eof', v: '(文件结尾)', line: line });
    return toks;
  }

  /* ---------------- 语法分析 ---------------- */
  var TYPE_WORD = /^(unsigned|signed|static|const|volatile|extern|code|data|idata|xdata|pdata|short)$/;
  var BASE_WORD = /^(char|int|void|long|float|bit|sfr|sbit)$/;

  function Parser(toks) {
    this.t = toks;
    this.p = 0;
    this.typedefs = {};               /* 类型别名：u8 / uchar / ... */
    this.structs = {};                /* 具名结构体定义 */
  }
  Parser.prototype.peek = function (k) { return this.t[this.p + (k || 0)]; };
  Parser.prototype.is = function (v) { return this.t[this.p].v === v; };
  Parser.prototype.next = function () { return this.t[this.p++]; };
  Parser.prototype.line = function () { return this.t[this.p].line; };
  Parser.prototype.expect = function (v) {
    if (!this.is(v)) {
      throw new VmError('这里应该是 “' + v + '”，却读到了 “' + this.t[this.p].v + '”', this.t[this.p].line);
    }
    return this.next();
  };
  Parser.prototype.parseType = function () {
    var unsigned = false, base = null, mods = [];
    while (this.peek().t === 'id') {
      var w = this.peek().v;
      if (TYPE_WORD.test(w)) { if (w === 'unsigned') unsigned = true; mods.push(w); this.next(); continue; }
      if (BASE_WORD.test(w)) { base = w; this.next(); continue; }
      if (w === 'struct' || w === 'union') {
        var kind = w;
        this.next();
        var sname = '';
        if (this.peek().t === 'id') sname = this.next().v;
        var inlineFields = this.is('{') ? this.parseFields() : null;
        var known = sname ? this.structs[sname] : null;
        return {
          base: kind, unsigned: false, mods: mods, name: sname,
          fields: inlineFields || (known ? known.fields : [])
        };
      }
      if (Object.prototype.hasOwnProperty.call(this.typedefs, w)) {
        var td = this.typedefs[w];
        this.next();
        return {
          base: td.base, unsigned: td.unsigned,
          mods: mods.concat(td.mods || []), name: td.name, fields: td.fields
        };
      }
      break;
    }
    return { base: base || 'int', unsigned: unsigned, mods: mods };
  };
  /* 判断 “(” 后面是不是类型：用来区分强制转换和普通括号表达式。
     允许类型字之后跟指针星号：(unsigned char xdata *)0xFE80。 */
  Parser.prototype.isCastAhead = function () {
    if (!this.is('(')) return false;
    var k = 1, saw = false;
    for (;;) {
      var tk = this.peek(k);
      if (!tk || tk.t !== 'id') break;
      if (TYPE_WORD.test(tk.v) || BASE_WORD.test(tk.v)
        || Object.prototype.hasOwnProperty.call(this.typedefs, tk.v)) {
        saw = true; k++; continue;
      }
      break;
    }
    while (this.peek(k) && this.peek(k).v === '*') k++;
    return saw && this.peek(k) && this.peek(k).v === ')';
  };
  /* struct / union { 类型 名字[长度] : 位宽; ... } */
  Parser.prototype.parseFields = function () {
    this.expect('{');
    var fields = [];
    while (!this.is('}')) {
      var ty = this.parseType();
      do {
        var nm = this.next().v;
        var size = null, bits = null;
        if (this.is(':')) {
          this.next();
          bits = this.parseExpr();
        } else if (this.is('[')) {
          this.next();
          if (!this.is(']')) size = this.parseExpr();
          this.expect(']');
        }
        fields.push({ name: nm, type: ty, size: size, bits: bits });
      } while (this.is(',') && this.next());
      this.expect(';');
    }
    this.next();
    return fields;
  };
  Parser.prototype.isTypeStart = function () {
    var tk = this.peek();
    if (tk.t !== 'id') return false;
    return TYPE_WORD.test(tk.v) || BASE_WORD.test(tk.v) || tk.v === 'struct' || tk.v === 'union' ||
      Object.prototype.hasOwnProperty.call(this.typedefs, tk.v);
  };
  /* 函数参数表：parseType 之后允许 * 和数组形式。 */
  Parser.prototype.parseParams = function () {
    var params = [];
    if (!this.is(')')) {
      do {
        var pt = this.parseType(), pptr = false;
        if (this.is('(')) {
          /* 函数指针参数：void (*cb)(void) */
          this.expect('('); this.expect('*');
          var fpn = this.next().v;
          this.expect(')'); this.expect('(');
          var fparams = this.parseParams();
          this.expect(')');
          params.push({
            name: fpn, isArr: false,
            type: { base: pt.base, unsigned: pt.unsigned, mods: pt.mods, name: pt.name,
              ptr: true, fnPtr: true, ret: pt, params: fparams }
          });
          continue;
        }
        while (this.is('*')) { this.next(); pptr = true; }
        var pn = '';
        if (this.peek().t === 'id') pn = this.next().v;
        var isArr = false;
        if (this.is('[')) { this.next(); while (!this.is(']')) this.next(); this.next(); isArr = true; }
        params.push({
          name: pn, isArr: isArr,
          type: pptr ? { base: pt.base, unsigned: pt.unsigned, mods: pt.mods, name: pt.name, ptr: true } : pt
        });
      } while (this.is(',') && this.next());
    }
    return params;
  };
  /* 函数指针声明：void (*fp)(void); 返回一个普通变量声明节点。 */
  Parser.prototype.parseFnPtrVar = function (type, line) {
    this.expect('(');
    this.expect('*');
    var name = this.next().v;
    this.expect(')');
    this.expect('(');
    var params = this.parseParams();
    this.expect(')');
    var init = null;
    if (this.is('=')) { this.next(); init = this.parseInit(); }
    var fpType = {
      base: type.base, unsigned: type.unsigned, mods: type.mods, name: type.name,
      ptr: true, fnPtr: true, ret: type, params: params
    };
    return { name: name, size: null, init: init, ptr: true, type: fpType,
      stat: !!(type.mods && type.mods.indexOf('static') >= 0),
      ext: !!(type.mods && type.mods.indexOf('extern') >= 0), line: line };
  };

  Parser.prototype.parseProgram = function () {
    var body = [];
    while (this.peek().t !== 'eof') {
      var d = this.parseTopLevel();
      if (d) body.push(d);
    }
    return { t: 'program', body: body };
  };

  Parser.prototype.parseTopLevel = function () {
    var line = this.line();
    if (this.peek().t === 'id' && this.peek().v === 'typedef') {
      this.next();
      var aliased = this.parseType();
      var tname = this.next().v;
      this.expect(';');
      if (aliased.base === 'struct' || aliased.base === 'union') {
        if (!aliased.name) aliased.name = tname;
        this.structs[aliased.name] = aliased;
      }
      this.typedefs[tname] = aliased;
      return { t: 'typedef', name: tname, line: line };
    }
    var type = this.parseType();
    /* 只定义结构体/联合体、不声明变量：struct Point { ... }; */
    if ((type.base === 'struct' || type.base === 'union') && type.fields && type.fields.length && this.is(';')) {
      this.next();
      if (type.name) this.structs[type.name] = type;
      return { t: 'typedef', name: type.name || '', line: line };
    }
    if (type.base === 'sbit') {
      var nm = this.next().v;
      this.expect('=');
      var a = this.next(), portName, bit;
      if (this.is('^')) { this.next(); portName = a.v; bit = this.next().v; }
      else {
        var m = /^P([0-3])_([0-7])$/.exec(a.v);
        if (!m) throw new VmError('sbit 请写成 sbit 名字 = P2^0; 这样的形式', line);
        portName = 'P' + m[1]; bit = +m[2];
      }
      this.expect(';');
      return { t: 'sbit', name: nm, port: portName, bit: bit, line: line };
    }
    if (type.base === 'sfr') {
      var sn = this.next().v;
      this.expect('='); this.next(); this.expect(';');
      return { t: 'sfr', name: sn, line: line };
    }
    /* 函数指针变量：void (*fp)(void); —— 必须放在普通函数声明之前判断，
       因为普通函数是「名字 + (」，函数指针是「( + * + 名字」。 */
    if (this.is('(')) {
      var fpv = this.parseFnPtrVar(type, line);
      this.expect(';');
      return { t: 'globaldecl', vars: [fpv], line: line };
    }
    var gptr = false;
    while (this.is('*')) { this.next(); gptr = true; }
    var name = this.next().v;
    if (this.is('(')) {
      this.next();
      var params = this.parseParams();
      this.expect(')');
      var interrupt = null;
      if (this.peek().t === 'id' && this.peek().v === 'interrupt') { this.next(); interrupt = this.next().v; }
      if (this.is(';')) { this.next(); return null; }
      var fbody = this.parseBlock();
      return { t: 'func', name: name, params: params, body: fbody, interrupt: interrupt,
               stat: !!(type.mods && type.mods.indexOf('static') >= 0), line: line };
    }
    var vars = [this.parseVarDecl(type, name, gptr)];
    while (this.is(',') && this.next()) vars.push(this.parseVarDecl(type));
    this.expect(';');
    return { t: 'globaldecl', vars: vars, line: line };
  };

  Parser.prototype.parseVarDecl = function (type, knownName, knownPtr) {
    var ptr = !!knownPtr;
    while (this.is('*')) { this.next(); ptr = true; }
    var name = knownName || this.next().v;
    var size = null, init = null;
    if (this.is('[')) {
      this.next();
      if (!this.is(']')) size = this.parseExpr();
      this.expect(']');
    }
    if (this.is('=')) { this.next(); init = this.parseInit(); }
    /* static 局部变量：函数退出后不销毁，讲义里 Timer0_Routine 里的 T0Count 就是它 */
    var stat = !!(type && type.mods && type.mods.indexOf('static') >= 0);
    var ext = !!(type && type.mods && type.mods.indexOf('extern') >= 0);
    if (ptr) type = { base: type.base, unsigned: type.unsigned, mods: type.mods, name: type.name, fields: type.fields, ptr: true };
    return { name: name, size: size, init: init, ptr: ptr, type: type, stat: stat, ext: ext };
  };
  Parser.prototype.parseInit = function () {
    if (this.is('{')) {
      this.next();
      var items = [];
      while (!this.is('}')) {
        items.push(this.parseExpr());
        if (this.is(',')) this.next();
      }
      this.next();
      return { t: 'array', items: items };
    }
    return this.parseExpr();
  };

  Parser.prototype.parseBlock = function () {
    var line = this.line();
    this.expect('{');
    var stmts = [];
    while (!this.is('}')) {
      if (this.peek().t === 'eof') throw new VmError('缺少右花括号 }', line);
      stmts.push(this.parseStmt());
    }
    this.next();
    return { t: 'block', stmts: stmts, line: line };
  };

  Parser.prototype.parseStmt = function () {
    var tk = this.peek(), line = tk.line, v = tk.v;
    if (v === '{') return this.parseBlock();
    if (v === ';') { this.next(); return { t: 'empty', line: line }; }
    if (this.isTypeStart()) return this.parseLocalDecl();
    if (v === 'if') {
      this.next(); this.expect('(');
      var cond = this.parseExpr(); this.expect(')');
      var thenS = this.parseStmt();
      var elseS = null;
      if (this.peek().v === 'else') { this.next(); elseS = this.parseStmt(); }
      return { t: 'if', cond: cond, thenS: thenS, elseS: elseS, line: line };
    }
    if (v === 'while') {
      this.next(); this.expect('(');
      var wc = this.parseExpr(); this.expect(')');
      return { t: 'while', cond: wc, body: this.parseStmt(), line: line };
    }
    if (v === 'do') {
      this.next();
      var db = this.parseStmt();
      if (this.peek().v !== 'while') throw new VmError('do 后面要跟 while (条件);', this.line());
      this.next(); this.expect('(');
      var dc = this.parseExpr(); this.expect(')'); this.expect(';');
      return { t: 'do', cond: dc, body: db, line: line };
    }
    if (v === 'for') {
      this.next(); this.expect('(');
      var init = null;
      if (!this.is(';')) {
        init = this.isTypeStart() ? this.parseLocalDecl() : this.parseExpr();
      }
      if (!this.is(';') && init && init.t !== 'decl') this.expect(';');
      else if (this.is(';')) this.next();
      var fcond = this.is(';') ? null : this.parseExpr();
      this.expect(';');
      var post = this.is(')') ? null : this.parseExpr();
      this.expect(')');
      return { t: 'for', init: init, cond: fcond, post: post, body: this.parseStmt(), line: line };
    }
    if (v === 'switch') {
      this.next(); this.expect('(');
      var se = this.parseExpr(); this.expect(')'); this.expect('{');
      var cases = [], cur = null;
      while (!this.is('}')) {
        if (this.peek().v === 'case') {
          this.next();
          var cv = this.parseExpr(); this.expect(':');
          cur = { match: cv, stmts: [] }; cases.push(cur);
        } else if (this.peek().v === 'default') {
          this.next(); this.expect(':');
          cur = { match: null, stmts: [] }; cases.push(cur);
        } else {
          var st = this.parseStmt();
          if (cur) cur.stmts.push(st);
        }
      }
      this.next();
      return { t: 'switch', e: se, cases: cases, line: line };
    }
    if (v === 'return') {
      this.next();
      var rv = this.is(';') ? null : this.parseExpr();
      this.expect(';');
      return { t: 'return', e: rv, line: line };
    }
    if (v === 'break') { this.next(); this.expect(';'); return { t: 'break', line: line }; }
    if (v === 'continue') { this.next(); this.expect(';'); return { t: 'continue', line: line }; }
    var e = this.parseExpr();
    this.expect(';');
    return { t: 'expr', e: e, line: line };
  };

  Parser.prototype.parseLocalDecl = function () {
    var line = this.line();
    var type = this.parseType();
    if (this.is('(')) {
      var fpv = this.parseFnPtrVar(type, line);
      this.expect(';');
      return { t: 'decl', vars: [fpv], line: line };
    }
    var vars = [this.parseVarDecl(type)];
    while (this.is(',') && this.next()) vars.push(this.parseVarDecl(type));
    this.expect(';');
    return { t: 'decl', vars: vars, line: line };
  };

  /* 表达式：自低优先级向高优先级 */
  var ASSIGN_OPS = ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='];
  Parser.prototype.parseExpr = function () {
    var left = this.parseCond();
    if (ASSIGN_OPS.indexOf(this.peek().v) >= 0) {
      var op = this.next().v, line = this.line();
      var right = this.parseExpr();
      return { t: 'assign', op: op, left: left, right: right, line: line };
    }
    return left;
  };
  Parser.prototype.parseCond = function () {
    var c = this.parseBin(0);
    if (this.is('?')) {
      var line = this.line();
      this.next();
      var a = this.parseExpr();
      this.expect(':');
      var b = this.parseExpr();
      return { t: 'cond', c: c, a: a, b: b, line: line };
    }
    return c;
  };
  var BIN_LEVELS = [
    ['||'], ['&&'], ['|'], ['^'], ['&'],
    ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'],
    ['+', '-'], ['*', '/', '%']
  ];
  Parser.prototype.parseBin = function (lv) {
    if (lv >= BIN_LEVELS.length) return this.parseUnary();
    var left = this.parseBin(lv + 1);
    while (BIN_LEVELS[lv].indexOf(this.peek().v) >= 0) {
      var op = this.next().v, line = this.line();
      var right = this.parseBin(lv + 1);
      left = { t: 'bin', op: op, left: left, right: right, line: line };
    }
    return left;
  };
  Parser.prototype.parseUnary = function () {
    var v = this.peek().v, line = this.line();
    if (v === '(' && this.isCastAhead()) {
      this.next();
      var ctype = this.parseType();
      /* 类型后面的星号：转成指针类型，后面紧跟数字时表示绝对地址 */
      while (this.is('*')) { this.next(); ctype.ptr = true; }
      this.expect(')');
      return { t: 'cast', type: ctype, e: this.parseUnary(), line: line };
    }
    if (v === '+' || v === '-' || v === '!' || v === '~') {
      this.next();
      return { t: 'un', op: v, e: this.parseUnary(), line: line };
    }
    if (v === '++' || v === '--') {
      this.next();
      return { t: 'pre', op: v, e: this.parseUnary(), line: line };
    }
    /* 取地址与解引用：指针值在运行时就是“指向某个变量/数组元素的引用” */
    if (v === '&') {
      this.next();
      return { t: 'addr', e: this.parseUnary(), line: line };
    }
    if (v === '*') {
      this.next();
      return { t: 'deref', e: this.parseUnary(), line: line };
    }
    return this.parsePostfix();
  };
  Parser.prototype.parsePostfix = function () {
    var e = this.parsePrimary();
    for (;;) {
      if (this.is('(')) {
        var line = this.line();
        this.next();
        var args = [];
        while (!this.is(')')) {
          args.push(this.parseExpr());
          if (this.is(',')) this.next();
        }
        this.next();
        e = { t: 'call', callee: e, name: e.t === 'id' ? e.v : null, args: args, line: line };
      } else if (this.is('[')) {
        var line2 = this.line();
        this.next();
        var idx = this.parseExpr();
        this.expect(']');
        e = { t: 'index', obj: e, index: idx, line: line2 };
      } else if (this.is('.')) {
        var line3 = this.line();
        this.next();
        var fname = this.next().v;
        /* P3.0 这种点号写法：等价于 P3_0，旧代码里偶尔会这么写 */
        if (e.t === 'id' && /^P[0-3]$/.test(e.v) && /^[0-7]$/.test(String(fname))) {
          e = { t: 'id', v: e.v + '_' + fname, line: line3 };
        } else {
          e = { t: 'member', obj: e, name: fname, line: line3 };
        }
      } else if (this.is('++') || this.is('--')) {
        var op = this.next().v;
        e = { t: 'post', op: op, e: e, line: this.line() };
      } else break;
    }
    return e;
  };
  Parser.prototype.parsePrimary = function () {
    var tk = this.peek();
    if (tk.t === 'num') {
      this.next();
      var numNode = { t: 'num', v: tk.v, line: tk.line };
      if (tk.f) numNode.f = true;      /* 保留浮点标记，除法要靠它 */
      return numNode;
    }
    if (tk.t === 'str') { this.next(); return { t: 'str', v: tk.v, line: tk.line }; }
    if (tk.t === 'id') { this.next(); return { t: 'id', v: tk.v, line: tk.line }; }
    if (tk.v === '(') { this.next(); var e = this.parseExpr(); this.expect(')'); return e; }
    throw new VmError('读到了不该出现在这里的 “' + tk.v + '”', tk.line);
  };

  /* ---------------- 虚拟机 ---------------- */
  function truthy(v) { return Array.isArray(v) ? v.length > 0 : !!v; }
  function coerce(type, v) {
    if (v === undefined || v === null) return 0;
    /* 数组赋给指针 = 指向首元素；这一步必须在“对象原样保留”之前 */
    if (type && type.ptr && Array.isArray(v)) return { __ref: true, kind: 'elem', arr: v, idx: 0 };
    /* 数字转指针 = 绝对地址（扩展 SFR / XRAM），按字面 0~0xFFFF 取；
       但 0 是空指针，不能当成“指向地址 0 的 XRAM” */
    if (type && type.ptr && typeof v === 'number') {
      if (v === 0) return 0;
      return { __ref: true, kind: 'xdata', addr: v & 0xFFFF };
    }
    if (typeof v === 'object') return v;      /* 数组和结构体原样保留 */
    if (!type) return v;
    var b = type.base;
    if (b === 'char') return v & 0xFF;
    /* C51 的 int 是 16 位有符号：赋值时按补码截断，DS18B20 的负温要靠它 */
    if (b === 'int') {
      v = v & 0xFFFF;
      return type.unsigned ? v : (v << 16) >> 16;
    }
    if (b === 'long') return v & 0xFFFF;
    if (b === 'bit') return v ? 1 : 0;
    return v;
  }
  /* 表达式是不是浮点：除法靠它决定要不要按整数截断 */
  function exprIsFloat(vm, n) {
    if (!n || typeof n !== 'object') return false;
    if (n.t === 'num') return !!n.f;
    if (n.t === 'cast') return !!(n.type && n.type.base === 'float');
    if (n.t === 'id') return vm.typeOfName(n.v) === 'float';
    if (n.t === 'un') return exprIsFloat(vm, n.e);
    if (n.t === 'bin') return exprIsFloat(vm, n.left) || exprIsFloat(vm, n.right);
    if (n.t === 'cond') return exprIsFloat(vm, n.a) || exprIsFloat(vm, n.b);
    return false;
  }
  /* 结构体/联合体的默认值：数值 0、数组全 0、嵌套结构体递归。
     联合体额外维护一块 __raw 字节区：成员共享同一段存储，写一个成员后
     读另一个成员能看到同一块内存——这是 union 和 struct 的根本区别。 */
  function constInt(n, fallback) {
    if (n && n.t === 'num') return n.v | 0;
    return fallback;
  }
  function typeBytes(t) {
    if (!t) return 1;
    if (t.ptr || t.fnPtr) return 2;
    if (t.base === 'char' || t.base === 'bit') return 1;
    if (t.base === 'int') return 2;
    if (t.base === 'long' || t.base === 'float') return 4;
    if (t.base === 'struct' || t.base === 'union') {
      var total = 0, max = 1;
      (t.fields || []).forEach(function (f) {
        var n = f.size ? constInt(f.size, 1) : 1;
        var b = n * typeBytes(f.type);
        total += b;
        if (b > max) max = b;
      });
      return t.base === 'union' ? max : Math.max(1, total);
    }
    return 1;
  }
  function fieldBytes(f) {
    var n = f.size ? constInt(f.size, 1) : 1;
    return Math.max(1, n * typeBytes(f.type));
  }
  function bitWidth(f) {
    return f && f.bits ? Math.max(0, constInt(f.bits, 0)) : 0;
  }
  function bitMask(w) {
    if (w <= 0) return 0;
    if (w >= 31) return 0x7FFFFFFF;
    return (1 << w) - 1;
  }
  function unionDefault(type) {
    var bytes = 1;
    (type.fields || []).forEach(function (f) {
      var b = fieldBytes(f);
      if (b > bytes) bytes = b;
    });
    var o = { __union: true, __type: type, __raw: new Array(bytes).fill(0) };
    (type.fields || []).forEach(function (f) {
      o[f.name] = f.size ? [] : 0;
    });
    return o;
  }
  function unionField(type, name) {
    var fields = (type && type.fields) || [];
    for (var i = 0; i < fields.length; i++) if (fields[i].name === name) return fields[i];
    return null;
  }
  function readRaw(obj, off, size) {
    var v = 0;
    for (var i = 0; i < size; i++) v |= ((obj.__raw[off + i] || 0) & 0xFF) << (i * 8);
    return v >>> 0;
  }
  function writeRaw(obj, off, size, v) {
    for (var i = 0; i < size; i++) obj.__raw[off + i] = (v >>> (i * 8)) & 0xFF;
  }
  function unionRead(obj, name) {
    var f = unionField(obj.__type, name);
    if (!f) return 0;
    if (f.bits) {
      var w = bitWidth(f);
      var raw = readRaw(obj, 0, typeBytes(f.type));
      var bv = raw & bitMask(w);
      if (!f.type.unsigned && f.type.base === 'int' && w > 0 && w < 16 && (bv & (1 << (w - 1)))) bv -= (1 << w);
      return bv;
    }
    var n = f.size ? Math.max(0, constInt(f.size, 0)) : 1;
    var one = typeBytes(f.type);
    if (n <= 1) {
      var sv = readRaw(obj, 0, one);
      if (!f.type.unsigned && f.type.base === 'int' && one === 2) sv = (sv << 16) >> 16;
      return sv;
    }
    var arr = [];
    for (var i = 0; i < n; i++) arr.push(readRaw(obj, i * one, one));
    return arr;
  }
  function unionWrite(obj, name, val) {
    var f = unionField(obj.__type, name);
    if (!f) return;
    if (f.bits) {
      var w = bitWidth(f), size = typeBytes(f.type);
      var old = readRaw(obj, 0, size);
      writeRaw(obj, 0, size, (old & ~bitMask(w)) | ((val | 0) & bitMask(w)));
      return;
    }
    var n = f.size ? Math.max(0, constInt(f.size, 0)) : 1;
    var one = typeBytes(f.type);
    if (n <= 1) { writeRaw(obj, 0, one, val | 0); return; }
    for (var i = 0; i < n; i++) {
      var item = Array.isArray(val) ? val[i] : (i === 0 ? val : 0);
      writeRaw(obj, i * one, one, item | 0);
    }
  }
  function structDefault(type) {
    if (type && type.base === 'union') return unionDefault(type);
    var o = {};
    (type.fields || []).forEach(function (f) {
      var n = f.size && f.size.t === 'num' ? f.size.v : 1;
      var one = (f.type && (f.type.base === 'struct' || f.type.base === 'union'))
        ? function () { return structDefault(f.type); }
        : function () { return 0; };
      if (n > 1) {
        var arr = [];
        for (var i = 0; i < n; i++) arr.push(one());
        o[f.name] = arr;
      } else {
        o[f.name] = one();
      }
    });
    return o;
  }
  function newFrame(name, line) { return { vars: {}, types: {}, fn: name || '', callLine: line || 0 }; }

  /* ---------------- 头文件 ----------------
     尖括号头不一定都在工程里；只有这些内置系统头允许缺失，其余自定义头缺失按错误处理。 */
  var SYSTEM_HEADERS = {
    'reg52.h': 1, 'regx52.h': 1, 'reg51.h': 1, 'intrins.h': 1,
    'stdio.h': 1, 'string.h': 1, 'stdlib.h': 1, 'math.h': 1,
    'ctype.h': 1, 'absacc.h': 1, 'stddef.h': 1, 'stdarg.h': 1,
    'float.h': 1, 'limits.h': 1, 'stc89c52.h': 1, 'stc89c52rc.h': 1
  };

  function isSystemHeader(name) {
    return !!SYSTEM_HEADERS[String(name || '').replace(/\\/g, '/').split('/').pop().toLowerCase()];
  }

  /* ---------------- 芯片内核描述 ----------------
     「这台机器是什么」集中在这一个对象里：型号、主频、机器周期、端口、
     SFR 名、位别名、定时器段位与中断向量、外部中断、串口向量。
     换 STC12/STC15 这类同族增强型时，改这块 + 重写 serviceTimers /
     serviceExternals / serviceSerial 三个函数体就够了，别处不用动。 */
  var MCS51_CORE = {
    id: 'stc89c52rc',
    name: 'STC89C52RC',
    family: '8051',
    isa: 'mcs51',
    clockHz: 12000000,
    usPerCycle: 1,                 /* 12 分频，机器周期 1µs */
    ports: ['P0', 'P1', 'P2', 'P3'],
    /* 这些名字在 REGX52.H 里，源码没有 #include 也能直接用，避免"变量没有定义"的误导报错 */
    sfrNames: ['TMOD', 'TCON', 'TH0', 'TL0', 'TH1', 'TL1', 'SCON', 'SBUF',
               'IE', 'IP', 'PCON', 'PSW', 'ACC', 'B'],
    /* 可位寻址的位名 -> [字节寄存器, 位序号] */
    bitAlias: {
      IT0: ['TCON', 0], IE0: ['TCON', 1], IT1: ['TCON', 2], IE1: ['TCON', 3],
      TR0: ['TCON', 4], TF0: ['TCON', 5], TR1: ['TCON', 6], TF1: ['TCON', 7],
      EX0: ['IE', 0], ET0: ['IE', 1], EX1: ['IE', 2], ET1: ['IE', 3],
      ES: ['IE', 4], EA: ['IE', 7],
      PX0: ['IP', 0], PT0: ['IP', 1], PX1: ['IP', 2], PT1: ['IP', 3], PS: ['IP', 4],
      RI: ['SCON', 0], TI: ['SCON', 1], RB8: ['SCON', 2], TB8: ['SCON', 3],
      REN: ['SCON', 4], SM2: ['SCON', 5], SM1: ['SCON', 6], SM0: ['SCON', 7]
    },
    /* 定时器：TMOD 第几段、高低字节名、溢出标志、中断使能位、中断向量号
       auto: 'mode2' 只有方式 2 自动重装；'always' 恒为 16 位自动重装（T2） */
    timers: {
      T0: { idx: 0, th: 'TH0', tl: 'TL0', tfBit: 0x20, etReg: 'IE', etBit: 0x02, vec: 1, auto: 'mode2' },
      T1: { idx: 1, th: 'TH1', tl: 'TL1', tfBit: 0x80, etReg: 'IE', etBit: 0x08, vec: 3, auto: 'mode2' }
    },
    timerOrder: ['T0', 'T1'],
    /* 外部中断：名字、引脚位、向量号、IT 触发方式位、请求标志位、使能位 */
    externals: [
      { name: 'INT0', pin: 2, vec: 0, itM: 0x01, flagM: 0x02, exM: 0x01 },
      { name: 'INT1', pin: 3, vec: 2, itM: 0x04, flagM: 0x08, exM: 0x04 }
    ],
    uartVec: 4,                    /* 串口中断向量号 */
    vecList: [0, 1, 2, 3, 4]       /* 编译器提示中断向量范围时要用 */
  };

  /* 第二颗芯片：STC15F2K60S2。与 89C52 共用 8051 执行核，
     差异只在数据：T0/T1 可用 AUXR 切 1T，T2 固定 16 位自动重装，T2 向量 12。 */
  var STC15_CORE = {
    id: 'stc15f2k60s2',
    name: 'STC15F2K60S2',
    family: '8051',
    isa: 'mcs51',
    clockHz: 12000000,
    usPerCycle: 1 / 12,            /* 1T：12MHz 下一个时钟约 0.083µs */
    ports: ['P0', 'P1', 'P2', 'P3'],
    sfrNames: ['TMOD', 'TCON', 'TH0', 'TL0', 'TH1', 'TL1', 'SCON', 'SBUF',
               'IE', 'IP', 'PCON', 'PSW', 'ACC', 'B',
               'AUXR', 'IE2', 'IP2', 'P4', 'P5', 'T2H', 'T2L', 'INT_CLKO',
               /* 端口模式：只保留方向寄存器值；P0~P5 的输入/输出仍按现有端口模型，
                  但标准 STC15 代码里的 P1M0/P1M1 等写法可以直接编译。 */
               'P0M0', 'P0M1', 'P1M0', 'P1M1', 'P2M0', 'P2M1',
               'P3M0', 'P3M1', 'P4M0', 'P4M1', 'P5M0', 'P5M1',
               /* 串口2 / SPI：UART2 用 S2CON/S2BUF，SPI 用 SPCTL/SPSTAT/SPDAT。
                  P_SW1 选 SPI 引脚组，P_SW2.0 把 UART2 切到 P4.6/P4.7。 */
               'S2CON', 'S2BUF', 'SPCTL', 'SPSTAT', 'SPDAT', 'P_SW1', 'P_SW2',
               /* ADC：8 通道 10 位，P1.0~P1.7 复用为模拟输入 */
               'P1ASF', 'ADC_CONTR', 'ADC_RES', 'ADC_RESL', 'CLK_DIV',
               /* CCP/PCA/PWM：3 个模块，8 位 PWM 用 CCAPnH 定占空比 */
               'CCON', 'CMOD', 'CCAPM0', 'CCAPM1', 'CCAPM2', 'CL', 'CH',
               'CCAP0L', 'CCAP0H', 'CCAP1L', 'CCAP1H', 'CCAP2L', 'CCAP2H',
               'PCA_PWM0', 'PCA_PWM1', 'PCA_PWM2'],
    bitAlias: {
      IT0: ['TCON', 0], IE0: ['TCON', 1], IT1: ['TCON', 2], IE1: ['TCON', 3],
      TR0: ['TCON', 4], TF0: ['TCON', 5], TR1: ['TCON', 6], TF1: ['TCON', 7],
      EX0: ['IE', 0], ET0: ['IE', 1], EX1: ['IE', 2], ET1: ['IE', 3],
      ES: ['IE', 4], EADC: ['IE', 5], ELVD: ['IE', 6], EA: ['IE', 7],
      PX0: ['IP', 0], PT0: ['IP', 1], PX1: ['IP', 2], PT1: ['IP', 3], PS: ['IP', 4],
      RI: ['SCON', 0], TI: ['SCON', 1], RB8: ['SCON', 2], TB8: ['SCON', 3],
      REN: ['SCON', 4], SM2: ['SCON', 5], SM1: ['SCON', 6], SM0: ['SCON', 7],
      SMOD: ['PCON', 7], SMOD0: ['PCON', 6], FE: ['SCON', 7],
      /* IE2 / AUXR 在真芯片上不可位寻址；这些别名是教学写法，
         实际等价于整字节写 IE2 / AUXR。 */
      ET2: ['IE2', 2], ESPI: ['IE2', 1], ES2: ['IE2', 0],
      T0x12: ['AUXR', 7], T1x12: ['AUXR', 6], T2R: ['AUXR', 4], T2x12: ['AUXR', 2],
      /* 定时器可编程时钟输出：INT_CLKO 的低三位。 */
      T0CLKO: ['INT_CLKO', 0], T1CLKO: ['INT_CLKO', 1], T2CLKO: ['INT_CLKO', 2],
      /* 串口2 / SPI 的常用位名。S2CON 与 SPSTAT/SPCTL 在真芯片上不可位寻址，
         这里仍给别名，方便讲义里的 sbit 写法；写 SPSTAT 的 1 会清标志。 */
      S2RI: ['S2CON', 0], S2TI: ['S2CON', 1], S2RB8: ['S2CON', 2], S2TB8: ['S2CON', 3],
      S2REN: ['S2CON', 4], S2SM2: ['S2CON', 5], S2SM0: ['S2CON', 7],
      SPIF: ['SPSTAT', 7], WCOL: ['SPSTAT', 6],
      SSIG: ['SPCTL', 7], SPEN: ['SPCTL', 6], DORD: ['SPCTL', 5], MSTR: ['SPCTL', 4],
      CPOL: ['SPCTL', 3], CPHA: ['SPCTL', 2], SPR1: ['SPCTL', 1], SPR0: ['SPCTL', 0],
      /* ADC / PCA 的常用位名。CCON 可位寻址；ADC_CONTR 在真芯片上不可位寻址，
         这里仍给别名，方便讲义里 sbit ADC_START = ADC_CONTR^3; 的写法。 */
      CR: ['CCON', 6], CF: ['CCON', 7],
      CCF0: ['CCON', 0], CCF1: ['CCON', 1], CCF2: ['CCON', 2],
      ADC_POWER: ['ADC_CONTR', 7], ADC_FLAG: ['ADC_CONTR', 4], ADC_START: ['ADC_CONTR', 3]
    },
    timers: {
      T0: { idx: 0, th: 'TH0', tl: 'TL0', tfBit: 0x20, etReg: 'IE', etBit: 0x02, vec: 1,
            auto: 'mode2', divBit: 0x80 },
      T1: { idx: 1, th: 'TH1', tl: 'TL1', tfBit: 0x80, etReg: 'IE', etBit: 0x08, vec: 3,
            auto: 'mode2', divBit: 0x40 },
      T2: { idx: 2, th: 'T2H', tl: 'T2L', tfBit: 0, etReg: 'IE2', etBit: 0x04, vec: 12,
            auto: 'always', divBit: 0x04, runBit: 0x10 }
    },
    timerOrder: ['T0', 'T1', 'T2'],
    externals: [
      { name: 'INT0', pin: 2, vec: 0, itM: 0x01, flagM: 0x02, exM: 0x01 },
      { name: 'INT1', pin: 3, vec: 2, itM: 0x04, flagM: 0x08, exM: 0x04 }
    ],
    uartVec: 4,
    uart1Fe: true,
    vecList: [0, 1, 2, 3, 4, 5, 7, 8, 9, 12],
    /* 串口2：默认 P1.0/P1.1，P_SW2.0=1 切到 P4.6/P4.7。
       中断向量 8；只受 IE2.ES2 和 EA 控制。 */
    uart2: {
      vec: 8,
      pins: ['P1.0', 'P1.1'],
      altPins: ['P4.6', 'P4.7'],
      switchBit: 0x01
    },
    /* 硬件 SPI：P_SW1 的 SPI_S1:SPI_S0 选三组引脚，11 无效。
       主机时钟 = CPU_CLK / 4、8、16、32；中断向量 9。 */
    spi: {
      vec: 9,
      groups: [
        { ss: 'P1.2', mosi: 'P1.3', miso: 'P1.4', sclk: 'P1.5' },
        { ss: 'P2.4', mosi: 'P2.3', miso: 'P2.2', sclk: 'P2.1' },
        { ss: 'P5.4', mosi: 'P4.0', miso: 'P4.1', sclk: 'P4.3' }
      ],
      switchMask: 0x0C,
      speedDiv: [4, 8, 16, 32]
    },
    /* 8 通道 10 位 ADC：转换由 ADC_CONTR 的 POWER/START 触发，
       结果按 CLK_DIV.ADRJ 分装到 ADC_RES / ADC_RESL，结束时 FLAG 置 1。 */
    adc: { channels: 8, vec: 5, pins: 'P1.0~P1.7', adrjReg: 'CLK_DIV', adrjBit: 0x20 },
    /* 3 个 CCP 模块：8 位 PWM、16 位捕获、ECOM+MAT 比较/软件定时器。
       P_SW1.CCP_S1:CCP_S0 选三组引脚，11 无效；默认 00：
       CCP0=P1.1，CCP1=P1.0，CCP2=P3.7；注意 P1.0/P1.1 与 ADC0/ADC1 复用。 */
    pca: {
      vec: 7,
      switchMask: 0x30,
      clockDivs: [12, 2, 1, 12, 12, 4, 6, 8],
      fallback: { 3: 'T0 溢出', 4: 'ECI 外部时钟' },
      groups: [
        { eci: 'P1.2', pins: ['P1.1', 'P1.0', 'P3.7'] },
        { eci: 'P3.4', pins: ['P3.5', 'P3.6', 'P3.7'] },
        { eci: 'P2.4', pins: ['P2.5', 'P2.6', 'P2.7'] }
      ],
      modules: [
        { name: 'CCP0', pin: 'P1.1', mode: 'CCAPM0', l: 'CCAP0L', h: 'CCAP0H', aux: 'PCA_PWM0' },
        { name: 'CCP1', pin: 'P1.0', mode: 'CCAPM1', l: 'CCAP1L', h: 'CCAP1H', aux: 'PCA_PWM1' },
        { name: 'CCP2', pin: 'P3.7', mode: 'CCAPM2', l: 'CCAP2L', h: 'CCAP2H', aux: 'PCA_PWM2' }
      ]
    },
    /* 定时器可编程时钟输出：INT_CLKO.T0/T1/T2CLKO 使能，
       溢出一次翻转一次引脚，所以输出频率 = 定时器溢出率 / 2。 */
    clockOut: {
      T0: { bit: 0x01, pin: 'P3.5' },
      T1: { bit: 0x02, pin: 'P3.4' },
      T2: { bit: 0x04, pin: 'P3.0' }
    },
    clockOutReg: 'INT_CLKO',
    /* CLK_DIV 的 SysCKO_S1:S0：00 关闭，01/10/11 -> SysClk/1、/2、/4。
       SysClkO_2=1 时从 P1.6 输出，否则 P5.4。 */
    sysClockOut: { pins: ['P5.4', 'P1.6'], divs: [0, 1, 2, 4] },
    note: 'T2 中断号 12，固定 16 位自动重装，跑不跑看 AUXR.4'
  };

  /* 第三颗芯片：STC12C5A60S2。1T 8051，复位后 T0/T1 仍按 12T 计数，
     程序可用 AUXR 的 T0x12 / T1x12 切 1T。L1/L2 为 GPIO、T0/T1、
     INT0/INT1、UART1；L3/L4 复用同一套 SPI / UART2 / ADC / PCA 引擎，
     但按 STC12 的寄存器差异单独描述：
       - SPI 默认 P1.4~P1.7（STC15 是 P1.2~P1.5）；
       - UART2 用 BRT 独立波特率发生器，不是 T2；
       - ADC 的 ADRJ 在 AUXR1.2，STC15 在 CLK_DIV.5；
       - PCA 只有 2 路，默认 P1.3/P1.4，固定 9 位 PWM（EPCnH:CCAPnH）。 */
  var STC12_CORE = {
    id: 'stc12c5a60s2',
    name: 'STC12C5A60S2',
    family: '8051',
    isa: 'mcs51',
    clockHz: 12000000,
    usPerCycle: 1,                 /* 复位 12T，机器周期 1µs */
    ports: ['P0', 'P1', 'P2', 'P3'],
    sfrNames: ['TMOD', 'TCON', 'TH0', 'TL0', 'TH1', 'TL1', 'SCON', 'SBUF',
               'IE', 'IP', 'PCON', 'PSW', 'ACC', 'B',
               'AUXR', 'AUXR1', 'WAKE_CLKO', 'CLK_DIV', 'IE2', 'IP2',
               /* P4：40 脚封装只引出 P4.4~P4.7；P4.0~P4.3 只作为切脚目标存在于 SFR。 */
               'P4',
               /* 端口模式：只保存方向寄存器值，引脚输入/输出仍按现有端口模型 */
               'P0M0', 'P0M1', 'P1M0', 'P1M1', 'P2M0', 'P2M1', 'P3M0', 'P3M1',
               /* ADC：8 通道 10 位，P1ASF 选模拟口，ADRJ 在 AUXR1.2 */
               'P1ASF', 'ADC_CONTR', 'ADC_RES', 'ADC_RESL',
               /* 串口2：BRT 是独立波特率发生器（8 位重装） */
               'S2CON', 'S2BUF', 'BRT',
               /* 硬件 SPI：默认 P1.4~P1.7 */
               'SPCTL', 'SPSTAT', 'SPDAT',
               /* PCA：只有模块 0/1，默认 CCP0=P1.3、CCP1=P1.4 */
               'CCON', 'CMOD', 'CCAPM0', 'CCAPM1', 'CL', 'CH',
               'CCAP0L', 'CCAP0H', 'CCAP1L', 'CCAP1H', 'PCA_PWM0', 'PCA_PWM1'],
    bitAlias: {
      IT0: ['TCON', 0], IE0: ['TCON', 1], IT1: ['TCON', 2], IE1: ['TCON', 3],
      TR0: ['TCON', 4], TF0: ['TCON', 5], TR1: ['TCON', 6], TF1: ['TCON', 7],
      EX0: ['IE', 0], ET0: ['IE', 1], EX1: ['IE', 2], ET1: ['IE', 3],
      ES: ['IE', 4], EADC: ['IE', 5], ELVD: ['IE', 6], EA: ['IE', 7],
      PX0: ['IP', 0], PT0: ['IP', 1], PX1: ['IP', 2], PT1: ['IP', 3], PS: ['IP', 4],
      PADC: ['IP', 5], PLVD: ['IP', 6], PPCA: ['IP', 7],
      RI: ['SCON', 0], TI: ['SCON', 1], RB8: ['SCON', 2], TB8: ['SCON', 3],
      REN: ['SCON', 4], SM2: ['SCON', 5], SM1: ['SCON', 6], SM0: ['SCON', 7],
      SMOD: ['PCON', 7], SMOD0: ['PCON', 6], FE: ['SCON', 7], LVDF: ['PCON', 5],
      /* AUXR / AUXR1 / IE2 在真芯片上不可位寻址；下面是教学别名。 */
      T0x12: ['AUXR', 7], T1x12: ['AUXR', 6],
      PCA_P4: ['AUXR1', 6], SPI_P4: ['AUXR1', 5], S2_P4: ['AUXR1', 4],
      ADRJ: ['AUXR1', 2],
      ES2: ['IE2', 0], ESPI: ['IE2', 1],
      /* UART2 的常用位名（S2CON 不可位寻址，教学别名）。 */
      S2RI: ['S2CON', 0], S2TI: ['S2CON', 1], S2RB8: ['S2CON', 2], S2TB8: ['S2CON', 3],
      S2REN: ['S2CON', 4], S2SM2: ['S2CON', 5], S2SM1: ['S2CON', 6], S2SM0: ['S2CON', 7],
      /* SPI 的常用位名；SPSTAT 的 SPIF/WCOL 写 1 清。 */
      SPIF: ['SPSTAT', 7], WCOL: ['SPSTAT', 6],
      SSIG: ['SPCTL', 7], SPEN: ['SPCTL', 6], DORD: ['SPCTL', 5], MSTR: ['SPCTL', 4],
      CPOL: ['SPCTL', 3], CPHA: ['SPCTL', 2], SPR1: ['SPCTL', 1], SPR0: ['SPCTL', 0],
      /* ADC / PCA 的常用位名。CCON 可位寻址；ADC_CONTR 是教学别名。 */
      ADC_POWER: ['ADC_CONTR', 7], ADC_FLAG: ['ADC_CONTR', 4], ADC_START: ['ADC_CONTR', 3],
      CR: ['CCON', 6], CF: ['CCON', 7], CCF0: ['CCON', 0], CCF1: ['CCON', 1],
      /* 可编程时钟输出：WAKE_CLKO 低两位，T0 在 P3.4、T1 在 P3.5。 */
      T0CLKO: ['WAKE_CLKO', 0], T1CLKO: ['WAKE_CLKO', 1]
    },
    timers: {
      T0: { idx: 0, th: 'TH0', tl: 'TL0', tfBit: 0x20, etReg: 'IE', etBit: 0x02, vec: 1,
            auto: 'mode2', divBit: 0x80 },
      T1: { idx: 1, th: 'TH1', tl: 'TL1', tfBit: 0x80, etReg: 'IE', etBit: 0x08, vec: 3,
            auto: 'mode2', divBit: 0x40 }
    },
    timerOrder: ['T0', 'T1'],
    externals: [
      { name: 'INT0', pin: 2, vec: 0, itM: 0x01, flagM: 0x02, exM: 0x01 },
      { name: 'INT1', pin: 3, vec: 2, itM: 0x04, flagM: 0x08, exM: 0x04 }
    ],
    uartVec: 4,
    uart1Fe: true,
    uart1Brt: true,
    vecList: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    /* LVD：PCON.LVDF（bit5）是请求标志，IE.ELVD（bit6）允许，向量 6。
       LVDF 不会被硬件自动清零，ISR 里要写 LVDF = 0。 */
    lvd: { vec: 6, flagReg: 'PCON', flagBit: 0x20, enableBit: 0x40 },
    /* UART2：默认 RxD2=P1.2 / TxD2=P1.3；AUXR1.S2_P4=1 时切到 P4.2/P4.3。
       方式 0 固定 Fosc/12；方式 2 固定 Fosc/64（S2SMOD=1 时 /32）；
       方式 1/3 走 BRT：baud = SYSclk / (BRTx12 ? 1 : 12) / (256 - BRT) / 32
       × (S2SMOD ? 2 : 1)。 */
    uart2: {
      vec: 8, pins: ['P1.2', 'P1.3'], altPins: ['P4.2', 'P4.3'],
      switchReg: 'AUXR1', switchBit: 0x10, baud: 'brt'
    },
    /* 硬件 SPI：默认 P1.4/SS、P1.5/MOSI、P1.6/MISO、P1.7/SCLK。
       AUXR1.SPI_P4=1 时整组切到 P4.0~P4.3。 */
    spi: {
      vec: 9,
      groups: [
        { ss: 'P1.4', mosi: 'P1.5', miso: 'P1.6', sclk: 'P1.7' },
        { ss: 'P4.0', mosi: 'P4.1', miso: 'P4.2', sclk: 'P4.3' }
      ],
      switchReg: 'AUXR1', switchMask: 0x20, switchShift: 5,
      speedDiv: [4, 8, 16, 32]
    },
    /* 8 通道 10 位 ADC，结果对齐由 AUXR1.2（ADRJ）决定。 */
    adc: { channels: 8, vec: 5, pins: 'P1.0~P1.7', adrjReg: 'AUXR1', adrjBit: 0x04 },
    /* PCA：2 个模块，默认 CCP0=P1.3、CCP1=P1.4；AUXR1.PCA_P4=1
       时 ECI/CCP0/CCP1 整组切到 P4.1/P4.2/P4.3；固定 9 位 PWM。
       CPS 时钟选择与 STC15 不同：010=T0 溢出，011=ECI，100=SYSclk/1。 */
    pca: {
      vec: 7,
      switchReg: 'AUXR1', switchMask: 0x40, switchShift: 6,
      groups: [
        { eci: 'P1.2', pins: ['P1.3', 'P1.4'] },
        { eci: 'P4.1', pins: ['P4.2', 'P4.3'] }
      ],
      modules: [
        { name: 'CCP0', pin: 'P1.3', mode: 'CCAPM0', l: 'CCAP0L', h: 'CCAP0H', aux: 'PCA_PWM0' },
        { name: 'CCP1', pin: 'P1.4', mode: 'CCAPM1', l: 'CCAP1L', h: 'CCAP1H', aux: 'PCA_PWM1' }
      ],
      fixedPwmBits: 9,
      t0Clock: true,
      eciClock: true,
      clockDivs: [12, 2, 12, 12, 1, 4, 6, 8]
    },
    /* 可编程时钟输出：WAKE_CLKO.T0CLKO/T1CLKO，T0 在 P3.4、T1 在 P3.5。 */
    clockOut: {
      T0: { bit: 0x01, pin: 'P3.4' },
      T1: { bit: 0x02, pin: 'P3.5' }
    },
    clockOutReg: 'WAKE_CLKO',
    note: 'T0/T1 复位 12T，AUXR.7/6 可切 1T；PCA 2 路 9 位 PWM；UART2 用 BRT'
  };

  /* 第四颗芯片：STC8A8K64S4A12。2.3.11 接入 GPIO、T0/T1/T2、UART1、
     16 路 12 位 ADC 与 4 路 PCA/CCP/PWM；2.3.12 补硬件 SPI 与串口2。
     P0~P7 都能在 SFR 层读写，40 脚预览板只画 P0~P3，P4~P7 按芯片手册保留为 SFR。 */
  var STC8A8K64S4A12_CORE = {
    id: 'stc8a8k64s4a12',
    name: 'STC8A8K64S4A12',
    family: '8051',
    isa: 'mcs51',
    clockHz: 12000000,
    usPerCycle: 1 / 12,            /* 1T：12MHz 下一个时钟约 0.083µs */
    auxrReset: 0x01,               /* AUXR 复位值 0000,0001：S1ST2=1，UART1 默认选 T2 */
    package: 'LQFP64',
    preview: true,
    exportable: true,              /* 可导出 C51 / SDCC 工程；未接入外设仍留后续版本 */
    ports: ['P0', 'P1', 'P2', 'P3'],
    sfrNames: ['TMOD', 'TCON', 'TH0', 'TL0', 'TH1', 'TL1', 'SCON', 'SBUF',
               'IE', 'IP', 'PCON', 'PSW', 'ACC', 'B',
               'AUXR', 'IE2', 'IP2', 'AUXINTIF', 'INTCLKO', 'P_SW1', 'P_SW2',
               'S2CON', 'S2BUF', 'SPCTL', 'SPSTAT', 'SPDAT',
               'P4', 'P5', 'P6', 'P7', 'T2H', 'T2L',
               'P0M0', 'P0M1', 'P1M0', 'P1M1', 'P2M0', 'P2M1', 'P3M0', 'P3M1',
               'P4M0', 'P4M1', 'P5M0', 'P5M1', 'P6M0', 'P6M1', 'P7M0', 'P7M1',
               'ADC_CONTR', 'ADC_RES', 'ADC_RESL', 'ADCCFG',
               'CCON', 'CMOD', 'CCAPM0', 'CCAPM1', 'CCAPM2', 'CCAPM3',
               'CL', 'CH', 'CCAP0L', 'CCAP0H', 'CCAP1L', 'CCAP1H',
               'CCAP2L', 'CCAP2H', 'CCAP3L', 'CCAP3H',
               'PCA_PWM0', 'PCA_PWM1', 'PCA_PWM2', 'PCA_PWM3',
               'WDT_CONTR', 'IAP_DATA', 'IAP_ADDRH', 'IAP_ADDRL', 'IAP_CMD', 'IAP_TRIG',
               'IAP_CONTR', 'CMPCR1', 'CMPCR2',
               'I2CCFG', 'I2CMSCR', 'I2CMSST', 'I2CTXD', 'I2CRXD',
               'PWMCFG', 'PWMIF', 'PWMFDCR', 'PWMCR'],
    bitAlias: {
      IT0: ['TCON', 0], IE0: ['TCON', 1], IT1: ['TCON', 2], IE1: ['TCON', 3],
      TR0: ['TCON', 4], TF0: ['TCON', 5], TR1: ['TCON', 6], TF1: ['TCON', 7],
      EX0: ['IE', 0], ET0: ['IE', 1], EX1: ['IE', 2], ET1: ['IE', 3],
      ES: ['IE', 4], EADC: ['IE', 5], EA: ['IE', 7],
      ADC_POWER: ['ADC_CONTR', 7], ADC_START: ['ADC_CONTR', 6], ADC_FLAG: ['ADC_CONTR', 5],
      CR: ['CCON', 6], CF: ['CCON', 7],
      CCF0: ['CCON', 0], CCF1: ['CCON', 1], CCF2: ['CCON', 2], CCF3: ['CCON', 3],
      PX0: ['IP', 0], PT0: ['IP', 1], PX1: ['IP', 2], PT1: ['IP', 3], PS: ['IP', 4],
      RI: ['SCON', 0], TI: ['SCON', 1], RB8: ['SCON', 2], TB8: ['SCON', 3],
      REN: ['SCON', 4], SM2: ['SCON', 5], SM1: ['SCON', 6], SM0: ['SCON', 7],
      SMOD: ['PCON', 7], SMOD0: ['PCON', 6], FE: ['SCON', 7],
      /* AUXR / IE2 / AUXINTIF 在真芯片上不可位寻址；这些是教学别名。 */
      T0x12: ['AUXR', 7], T1x12: ['AUXR', 6], UART_M0x6: ['AUXR', 5],
      S1ST2: ['AUXR', 0], T2R: ['AUXR', 4], T2x12: ['AUXR', 2],
      ET2: ['IE2', 2], ESPI: ['IE2', 1], ES2: ['IE2', 0], T2IF: ['AUXINTIF', 0],
      /* 串口2 / SPI 的位名。STC8 的 S2CON 只有 S2SM0 一位选 8/9 位，
         下面这些别名只为讲义里按名字写 sbit 方便。 */
      S2RI: ['S2CON', 0], S2TI: ['S2CON', 1], S2RB8: ['S2CON', 2], S2TB8: ['S2CON', 3],
      S2REN: ['S2CON', 4], S2SM2: ['S2CON', 5], S2SM0: ['S2CON', 7],
      SPIF: ['SPSTAT', 7], WCOL: ['SPSTAT', 6],
      SSIG: ['SPCTL', 7], SPEN: ['SPCTL', 6], DORD: ['SPCTL', 5], MSTR: ['SPCTL', 4],
      CPOL: ['SPCTL', 3], CPHA: ['SPCTL', 2], SPR1: ['SPCTL', 1], SPR0: ['SPCTL', 0],
      T0CLKO: ['INTCLKO', 0], T1CLKO: ['INTCLKO', 1], T2CLKO: ['INTCLKO', 2],
      /* 看门狗 / 片内 EEPROM(IAP) / 比较器的位名，位序按 STC8 手册 */
      WDTFLAG: ['WDT_CONTR', 7], ENWDT: ['WDT_CONTR', 5],
      CLRWDT: ['WDT_CONTR', 4], IDLWDT: ['WDT_CONTR', 3],
      IAPEN: ['IAP_CONTR', 7], SWBS: ['IAP_CONTR', 6], SWRST: ['IAP_CONTR', 5],
      CMD_FAIL: ['IAP_CONTR', 4],
      CMPEN: ['CMPCR1', 7], CMPIF: ['CMPCR1', 6], PIE: ['CMPCR1', 5], NIE: ['CMPCR1', 4],
      PIS: ['CMPCR1', 3], NIS: ['CMPCR1', 2], CMPOE: ['CMPCR1', 1], CMPRES: ['CMPCR1', 0],
      INVCMPO: ['CMPCR2', 7], DISFLT: ['CMPCR2', 6],
      /* 增强型 PWM：PWMCFG/PWMIF/PWMFDCR/PWMCR 在普通 SFR 区 */
      CBIF: ['PWMCFG', 7], ETADC: ['PWMCFG', 6],
      C0IF: ['PWMIF', 0], C1IF: ['PWMIF', 1], C2IF: ['PWMIF', 2], C3IF: ['PWMIF', 3],
      C4IF: ['PWMIF', 4], C5IF: ['PWMIF', 5], C6IF: ['PWMIF', 6], C7IF: ['PWMIF', 7],
      INVCMP: ['PWMFDCR', 7], INVIO: ['PWMFDCR', 6], ENFD: ['PWMFDCR', 5],
      FLTFLIO: ['PWMFDCR', 4], EFDI: ['PWMFDCR', 3], FDCMP: ['PWMFDCR', 2],
      FDIO: ['PWMFDCR', 1], FDIF: ['PWMFDCR', 0],
      ENPWM: ['PWMCR', 7], ECBI: ['PWMCR', 6]
    },
    timers: {
      T0: { idx: 0, th: 'TH0', tl: 'TL0', tfBit: 0x20, etReg: 'IE', etBit: 0x02, vec: 1,
            auto: 'mode2', mode0: 'auto16', mode3: 'auto16', divBit: 0x80 },
      T1: { idx: 1, th: 'TH1', tl: 'TL1', tfBit: 0x80, etReg: 'IE', etBit: 0x08, vec: 3,
            auto: 'mode2', mode0: 'auto16', stopMode3: true, divBit: 0x40 },
      T2: { idx: 2, th: 'T2H', tl: 'T2L', tfReg: 'AUXINTIF', tfBit: 0x01,
            etReg: 'IE2', etBit: 0x04, vec: 12, auto: 'always',
            divBit: 0x04, runBit: 0x10 }
    },
    timerOrder: ['T0', 'T1', 'T2'],
    externals: [
      { name: 'INT0', pin: 2, vec: 0, itM: 0x01, flagM: 0x02, exM: 0x01 },
      { name: 'INT1', pin: 3, vec: 2, itM: 0x04, flagM: 0x08, exM: 0x04 }
    ],
    uartVec: 4,
    uart1Fe: true,
    uart1Clock: 't2',             /* AUXR.S1ST2=1 时 UART1 用 T2 做波特率 */
    uart1M0x6Div: 2,              /* STC8：UART_M0x6=1 时方式 0 为 SYSclk/2 */
    /* UART1 引脚组：P_SW1 的 B7:B6 选四组。00 是复位默认的 P3.0/P3.1；
       01 走 P3.6/P3.7，10 走 P1.6/P1.7（和 XTALO/XTALI 复用），11 走 P4.3/P4.4。 */
    uart1: {
      pins: { rxd: 'P3.0', txd: 'P3.1' },
      switchReg: 'P_SW1',
      switchMask: 0xC0,
      switchShift: 6,
      groups: [
        { rxd: 'P3.0', txd: 'P3.1' },
        { rxd: 'P3.6', txd: 'P3.7' },
        { rxd: 'P1.6', txd: 'P1.7' },
        { rxd: 'P4.3', txd: 'P4.4' }
      ]
    },
    /* 串口2：S2CON 只有 S2SM0（B7）一位选 8 位/9 位，波特率固定来自 T2；
       P_SW2.0=0 用 P1.0/P1.1，置 1 切到 P4.0/P4.2（注意 TXD2_2 是 P4.2，不是 P4.1）。 */
    uart2: {
      vec: 8,
      pins: ['P1.0', 'P1.1'],
      altPins: ['P4.0', 'P4.2'],
      switchReg: 'P_SW2',
      switchBit: 0x01,
      sm0Only: true
    },
    /* 硬件 SPI：P_SW1 的 B3:B2 选引脚组，四组在 STC8 上都有效；
       SPCTL 低两位 SPR 分频 00=/4、01=/8、10=/16、11=/32。 */
    spi: {
      vec: 9,
      switchReg: 'P_SW1',
      switchMask: 0x0C,
      switchShift: 2,
      speedDiv: [4, 8, 16, 32],
      groups: [
        { ss: 'P1.2', mosi: 'P1.3', miso: 'P1.4', sclk: 'P1.5' },
        { ss: 'P2.2', mosi: 'P2.3', miso: 'P2.4', sclk: 'P2.5' },
        { ss: 'P7.4', mosi: 'P7.5', miso: 'P7.6', sclk: 'P7.7' },
        { ss: 'P3.5', mosi: 'P3.4', miso: 'P3.3', sclk: 'P3.2' }
      ]
    },
    sfrReset: { S2CON: 0x40 },     /* S2CON 复位 0100,0000：B6 保留位读 1 */
    /* 看门狗：WDT_CONTR=C1H，溢出时间 = 12×32768×2^(PS+1)/SYSclk；
       12MHz 下正好 32768×2^(PS+1) 微秒。CLR_WDT 写 1 喂狗，硬件自动清这一位。 */
    wdt: { reg: 'WDT_CONTR', flagBit: 0x80, enBit: 0x20, clrBit: 0x10, idlBit: 0x08,
           psMask: 0x07, countHz: 12 * 32768 },
    /* 片内 EEPROM：走 IAP 寄存器 C2~C7H。虚拟台单独划 1KB 数据区（0x0000~0x03FF），
       512 字节一页擦除；真芯片的 EEPROM 在代码 Flash 之后，这里不占代码空间。 */
    iap: { data: 'IAP_DATA', addrh: 'IAP_ADDRH', addrl: 'IAP_ADDRL', cmd: 'IAP_CMD',
           trig: 'IAP_TRIG', contr: 'IAP_CONTR', size: 1024, page: 512 },
    /* 比较器：CMP+ 可切 P3.7 或 ADC 通道，CMP- 可切 P3.6 或片内 1.344V REFV；
       结果可从 CMPRES 读，或经 P_SW2.CMPO_S 送到 P3.4 / P4.1，中断向量 21（00ABH）。 */
    cmp: { cr1: 'CMPCR1', cr2: 'CMPCR2', vec: 21, plusPin: 'P3.7', minusPin: 'P3.6',
           outPins: ['P3.4', 'P4.1'], outSwitchBit: 0x04, refMillivolt: 1344 },
    /* 硬件 I2C（主机）：I2CCFG 的 ENI2C/MSSL 选使能与主机，写 I2CMSCR 低 3 位发命令。
       虚拟板上挂一颗 AT24C02（地址 0xA0），数据复用片内 EEPROM 的前 256 字节。 */
    i2c: { cfg: 'I2CCFG', mscr: 'I2CMSCR', msst: 'I2CMSST', txd: 'I2CTXD', rxd: 'I2CRXD',
           slaveAddr: 0xA0, memSize: 256 },
    /* 增强型 PWM（手册第 19 章）：15 位计数器 + 8 个通道，每通道两个翻转点。
       周期/翻转点/控制寄存器都在 0xFF00 起的扩展区，只有 PWMCFG/PWMIF/PWMFDCR/PWMCR
       是普通 SFR。Cn_S[1:0]：00→P2.n、01→P1.n、10→P6.n。中断向量 22（00B3H），
       故障检测向量 23（00BBH）。 */
    pwm: {
      vec: 22,
      vecFD: 23,
      channels: 8,
      groups: ['P2', 'P1', 'P6'],
      reg: { cfg: 'PWMCFG', iflag: 'PWMIF', fd: 'PWMFDCR', cr: 'PWMCR' }
    },
    /* 扩展 SFR 在 0xFE80 起的 XSFR 区：C51 的 sfr 只认 80H~FFH，代码得用
       (unsigned char xdata *)0xFE80 这类绝对地址指针访问。这张表让绝对地址
       读写直接落到寄存器语义上，而不是当成普通 XRAM。 */
    xsfr: {
      0xFE80: 'I2CCFG', 0xFE81: 'I2CMSCR', 0xFE82: 'I2CMSST',
      0xFE86: 'I2CTXD', 0xFE87: 'I2CRXD'
    },
    vecList: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 21, 22, 23],
    /* 16 路 12 位 ADC：0~7 为 P1.0~P1.7，8~14 为 P0.0~P0.6；
       通道 15 是内部 1.344V 参考电压测试通道。ADC_CONTR：B7 POWER、B6 START、B5 FLAG、低 4 位通道。 */
    adc: {
      channels: 16,
      vec: 5,
      bits: 12,
      pins: ['P1.0', 'P1.1', 'P1.2', 'P1.3', 'P1.4', 'P1.5', 'P1.6', 'P1.7',
             'P0.0', 'P0.1', 'P0.2', 'P0.3', 'P0.4', 'P0.5', 'P0.6', 'REF'],
      powerBit: 0x80,
      startBit: 0x40,
      flagBit: 0x20,
      chMask: 0x0F,
      alignReg: 'ADCCFG',
      alignBit: 0x20,
      /* 通道 15 不是引脚，是片内 REFV（手册标称 1.344 V，实测 1.34~1.35 V）；
         按虚拟板 5.00 V 供电换算成 12 位码值，滑杆对它无效。 */
      internalRefCh: 15,
      internalRefMillivolt: 1344,
      vrefMillivolt: 5000
    },
    /* 4 个 PCA/CCP 模块；P_SW1.B5:B4 选四组复用引脚，默认 00：
       ECI=P1.2，CCP0=P1.7，CCP1=P1.6，CCP2=P1.5，CCP3=P1.4。 */
    pca: {
      vec: 7,
      switchReg: 'P_SW1',
      switchMask: 0x30,
      switchShift: 4,
      clockDivs: [12, 2, 12, 12, 1, 4, 6, 8],
      t0Clock: true,
      eciClock: true,
      pwm10Bit: true,
      fallback: { 2: 'T0 溢出', 3: 'ECI 外部时钟' },
      groups: [
        { eci: 'P1.2', pins: ['P1.7', 'P1.6', 'P1.5', 'P1.4'] },
        { eci: 'P2.2', pins: ['P2.3', 'P2.4', 'P2.5', 'P2.6'] },
        { eci: 'P7.4', pins: ['P7.0', 'P7.1', 'P7.2', 'P7.3'] },
        { eci: 'P3.5', pins: ['P3.3', 'P3.2', 'P3.1', 'P3.0'] }
      ],
      modules: [
        { name: 'CCP0', pin: 'P1.7', mode: 'CCAPM0', l: 'CCAP0L', h: 'CCAP0H', aux: 'PCA_PWM0' },
        { name: 'CCP1', pin: 'P1.6', mode: 'CCAPM1', l: 'CCAP1L', h: 'CCAP1H', aux: 'PCA_PWM1' },
        { name: 'CCP2', pin: 'P1.5', mode: 'CCAPM2', l: 'CCAP2L', h: 'CCAP2H', aux: 'PCA_PWM2' },
        { name: 'CCP3', pin: 'P1.4', mode: 'CCAPM3', l: 'CCAP3L', h: 'CCAP3H', aux: 'PCA_PWM3' }
      ]
    },
    clockOut: {
      T0: { bit: 0x01, pin: 'P3.5' },
      T1: { bit: 0x02, pin: 'P3.4' },
      T2: { bit: 0x04, pin: 'P1.3' }
    },
    clockOutReg: 'INTCLKO',
    note: 'T0/T1 模式 0 为 16 位自动重装；T2 16 位自动重装；UART1 可选 T1/T2'
  };

  var SFR_NAMES = MCS51_CORE.sfrNames;
  var BIT_ALIAS = MCS51_CORE.bitAlias;

  /* 第五颗芯片：STM32F103C8T6（Cortex-M3）。
     它不走 MCS51 解释器，指令与内存模型都在 src/arm.js + src/stm32f103.js 里；
     这里只放「这台机器是什么」，给切芯列表、工程存档、板级路由读。
     凡是按 8051 假设取字段的地方（sfrNames / timers / ports）一律给空，
     调用方先用 isa 判断，拿不到东西时不会静默算错。 */
  var STM32F103_CORE = {
    id: 'stm32f103c8',
    name: 'STM32F103C8T6',
    family: 'arm',
    isa: 'thumb',
    clockHz: 72000000,
    usPerCycle: 1 / 72,
    ports: [],                     /* GPIO 用 gpioPorts，不是 8051 的 P0~P3 */
    gpioPorts: ['A', 'B', 'C'],
    flashBytes: 65536,
    ramBytes: 20480,
    sfrNames: [],
    bitAlias: {},
    timers: {},
    timerOrder: [],
    externals: [],
    uartVec: null,
    vecList: [],
    flashBase: 0x08000000,
    ramBase: 0x20000000,
    ramTop: 0x20005000,
    note: 'Cortex-M3 · 72 MHz · 64 KB Flash · 20 KB SRAM'
  };

  /* 芯片注册表：同一指令集共用解释器，具体芯片只提供描述数据。 */
  var CORES = {
    stc89c52rc: MCS51_CORE,
    stc15f2k60s2: STC15_CORE,
    stc12c5a60s2: STC12_CORE,
    stc8a8k64s4a12: STC8A8K64S4A12_CORE,
    stm32f103c8: STM32F103_CORE
  };
  var CORE_LIST = [MCS51_CORE, STC15_CORE, STC12_CORE, STC8A8K64S4A12_CORE, STM32F103_CORE];
  var DEFAULT_CHIP_ID = 'stc89c52rc';
  /* 定时器字节名 -> [定时器名, 是否高字节]：每颗芯片各算一份挂在 core.timerByte 上。 */
  CORE_LIST.forEach(function (core) {
    core.timerByte = {};
    core.timerOrder.forEach(function (nm) {
      var t = core.timers[nm];
      core.timerByte[t.th] = [nm, 1];
      core.timerByte[t.tl] = [nm, 0];
    });
  });

  function resolveCore(id) {
    if (id && typeof id === 'object') id = id.chipId;
    var key = String(id || DEFAULT_CHIP_ID).toLowerCase();
    var core = CORES[key];
    if (!core) {
      throw new VmError('未知芯片型号「' + key + '」：当前只支持 ' + Object.keys(CORES).join(' / '), 0);
    }
    return core;
  }

  var BUILTINS = {
    Delay: function* (vm, args, line) {
      var ms = Math.max(0, Math.min(60000, Math.round(args[0] || 0)));
      vm.line = line;
      /* 有定时器在跑时必须按 1ms 推进，否则一个 Delay(1000) 只会补一次中断，
         计数就比真板子慢一大截。外部中断（边沿靠轮询发现）和串口接收同样
         按 1ms 切片服务，Delay 期间按 K3、收到字节都能立刻进中断。 */
      if ((vm.hasRunningTimer && vm.hasRunningTimer()) || vm.isr[0] || vm.isr[2]) {
        for (var k = 0; k < ms; k++) {
          yield { wait: 1, line: line };
          yield* vm.serviceTimers();
          yield* vm.serviceExternals();
          yield* vm.serviceSerial();
        }
        return 0;
      }
      yield { wait: ms, line: line };
      return 0;
    },
    DelayMs: null,
    LCD_Delay: function* (vm, args, line) {
      vm.line = line;
      yield { wait: args.length ? (args[0] || 0) : 1, line: line };
      return 0;
    },
    Delay500us: function* (vm, args, line) { yield { wait: 0.5, line: line }; return 0; },
    Buzzer_Delay500us: function* (vm, args, line) { yield { wait: 0.5, line: line }; return 0; },
    _nop_: function* () { return 0; },
    _crol_: function* (vm, args) {
      var v = (args[0] || 0) & 0xFF, n = (args[1] || 0) & 7;
      return n === 0 ? v : (((v << n) | (v >> (8 - n))) & 0xFF);
    },
    _cror_: function* (vm, args) {
      var v = (args[0] || 0) & 0xFF, n = (args[1] || 0) & 7;
      return n === 0 ? v : (((v >> n) | (v << (8 - n))) & 0xFF);
    }
  };
  BUILTINS.DelayMs = BUILTINS.Delay;

  function VM(source, hw, ast, options) {
    var core = resolveCore(options);
    this.core = core;
    this.chipId = core.id;
    this.hw = hw || null;
    this.ports = {};
    for (var pi = 0; pi < core.ports.length; pi++) this.ports[core.ports[pi]] = 0xFF;
    this.sfr = {};
    for (var si = 0; si < core.sfrNames.length; si++) this.sfr[core.sfrNames[si]] = 0;
    /* STC12 的 PCON 复位值 0x30：LVDF=1、POF=1；LVDF 要由软件先清零，
       否则一开 ELVD 就会立刻进 LVD 中断，和真芯片上电行为一致。 */
    if (core.lvd) this.sfr.PCON = 0x30;
    /* P4~P7 是准双向口，复位为高；它们不在 ports 表里，读写走 SFR。 */
    for (var pp = 4; pp <= 7; pp++) {
      if (this.sfr['P' + pp] !== undefined) this.sfr['P' + pp] = 0xFF;
    }
    /* STC8 的 AUXR 复位值不是 0：S1ST2=1，UART1 默认走 T2。 */
    if (core.auxrReset != null) this.sfr.AUXR = core.auxrReset;
    /* 其余带非零复位值的 SFR（如 STC8 的 S2CON=0x40）按核表覆盖。 */
    if (core.sfrReset) {
      for (var sr in core.sfrReset) {
        if (this.sfr[sr] !== undefined) this.sfr[sr] = core.sfrReset[sr];
      }
    }
    /* UART1 工作方式锁存：SMOD0=1 后 SCON.7 变成 FE，不能再拿它当 SM0
       反推工作方式；写 SCON / SM0 / SM1 时只在 SMOD0=0 更新这个锁存。 */
    this.uart1Mode = 0;
    this.uart1FePending = false;
    this.sbits = {};
    this.globals = {};
    this.gtypes = {};
    this.statics = {};                 /* static 局部变量：'函数名#变量名' -> 值 */
    this.stype = {};
    /* 绝对地址寻址用的 XRAM：只记写过的字节，没写过的地址读出来是 0。
       0xFE00 起的 XSFR 区不落这里，按寄存器语义处理。 */
    this.xdata = new Map();
    this.funcs = {};
    this.isr = {};                     /* 中断向量号 -> 函数节点 */
    this.frames = [];
    this.logs = [];
    this.line = 1;
    this.stepCount = 0;
    this.waitMs = 0;
    this.vtime = 0;
    this.done = false;
    this.error = null;
    this.inIsr = false;                /* 中断服务函数执行中，避免重入 */
    this.shiKe = null;                 /* 定时器中断正在补的那个准确时刻（ms） */
    this.serial = '';                  /* 串口已发送的字符（一帧发完才落进这里） */
    this.serialDirty = false;
    this.rxQueue = [];                 /* 串口接收队列：UI 送来的字节先排队，等 RI 空了再送进去 */
    this.serial1RxBusy = false;    /* 正在收一帧（按波特率计时） */
    this.serial1RxReady = false;   /* 一帧收完，等 serviceSerial 送进 SBUF */
    this.uartLevel = { U1: 1, U2: 1 };  /* 串口空闲电平，供示波器 U1/U2 泳道 */
    /* 串口2 单独一份收发缓冲：板级卡片直接看这一份，不和串口1混在一起 */
    this.serial2 = '';
    this.serial2Dirty = false;
    this.rx2Queue = [];
    /* S2BUF 在真芯片上是两个物理缓冲：写走发送、读走接收。
       这里分开存，避免程序回显时把刚收到的下一字节覆盖掉。 */
    this.serial2RxByte = 0;
    this.serial2TxByte = 0;
    /* 9 位帧：记录最近一帧的第 9 位，板级卡片和测试都要能看见 TB8/RB8。 */
    this.serial2LastFrame = null;
    this.serial2LastRxFrame = null;
    this.serial2RxBusy = false;    /* 正在收一帧（按波特率计时） */
    this.serial2RxReady = false;   /* 一帧收完，等 serviceSerial2 送进 S2BUF */
    /* SPI 主机的状态：csPrev 用来捕捉片选上升沿，好让虚拟 Flash 结束一条命令。
       发送是单缓冲：pending 存在时再写 SPDAT 会置 WCOL，新字节丢弃；
       从模式另存最近一次主机时钟交换的结果。 */
    this.spi = {
      csPrev: 1, transfers: 0, lastByte: 0, lastSlave: null,
      pending: null, slaveTx: 0, slaveLoaded: false, groupWarned: false,
      rx: []                    /* 接收 2 级缓冲：未读的字节按到达顺序排队 */
    };
    /* 排在未来某个虚拟时刻执行的事件（SPI 的 16 个 SCLK 边沿等）。
       句子之间时间按 5 µs 平均推进，事件可以落在更细的时间点上。 */
    this.events = [];
    /* SPCTL 复位值按 STC15 手册为 0x04（CPHA=1，SPI 未使能） */
    if (core.spi) this.sfr.SPCTL = 0x04;
    this.extPrev = {};
    for (var ei = 0; ei < core.externals.length; ei++) this.extPrev[core.externals[ei].vec] = 1;
    this.timers = {};
    (core.timerOrder || Object.keys(core.timers)).forEach(function (nm) {
      this.timers[nm] = { init: 0, t0: 0, on: false };
    }, this);
    /* STC8 的 T0 模式 3 一旦在 ET0=1 时进入，就锁存为不可屏蔽中断；
       之后清 ET0 或 EA 都不能再关掉它。 */
    this.t0Mode3Nmi = false;
    /* ADC 一次转换要跨过至少一个语句节拍，轮询 ADC_FLAG 的写法才跑得通 */
    this.adc = { pending: false, hinted: {} };
    /* PCA：last 用于把虚拟时间换成 PCA 计数，frac 存不足一拍的零头。
       mods 记录每个模块上次通知给界面的占空比/引脚，避免每 tick 重复回调。
       CCF0~2 直接存在 CCON 里，和真芯片一样由程序写 0 清除。 */
    this.pca = {
      last: 0, frac: 0, mods: [], edges: [], groupWarned: false,
      signal: { channel: 0, hz: 100, on: false, level: 0, next: Infinity, edges: 0, gen: 0 }
    };
    /* 看门狗 / 片内 EEPROM / 比较器的运行时状态。
       EEPROM 镜像挂在 hw 上：看门狗复位重跑程序时数据还在，和真芯片一致；
       浏览器里再存一份由 app.js 负责，页面刷新后也不丢。 */
    this.wdt = { count: 0, resets: 0 };
    /* EEPROM 镜像优先复用 hw 上已有的那份（复位重跑时沿用），没有就新建一份 */
    this.stc8Eeprom = (hw && hw.stc8Eeprom)
      || (options && options.stc8Eeprom)
      || new Array(1024).fill(0xFF);
    this.iap = { armed: false, lastOp: null, mem: this.stc8Eeprom };
    this.cmp = { last: 0, edges: 0 };
    this.i2c = this.core.i2c
      ? { busy: false, addrGot: false, write: false, wordGot: false, wordAddr: 0, ack: 1, lastCmd: 0 }
      : null;
    /* 增强型 PWM 运行时状态：15 位计数器、预分频小数零头、8 个通道。
       每个通道存 T1/T2 翻转点、CR/HLD 影子值和当前输出电平。 */
    this.pwm = this.core.pwm ? {
      enabled: false,
      counter: 0,
      acc: 0,
      period: 0,
      cks: 0,
      tadc: 0,
      t2Pending: 0,
      wraps: 0,
      adcTrig: 0,
      irq: 0,
      irqCh: [0, 0, 0, 0, 0, 0, 0, 0],
      irqWrap: 0,
      irqFD: 0,
      faults: 0,
      inject: false,
      fault: false,
      comp: null,
      ch: (function () {
        var a = [], i;
        for (i = 0; i < 8; i++) {
          a.push({ t1: 0, t2: 0, cr: 0, hld: 0, level: 0, pin: null });
        }
        return a;
      })()
    } : null;
    this.resetBy = null;               /* 'watchdog' / 'software'：本次运行为何被复位 */
    this.ast = ast || new Parser(tokenize(preprocess(source))).parseProgram();
    if (!this.ast.body.some(function (d) { return d.t === 'func' && d.name === 'main'; })) {
      throw new VmError('没有找到 main 函数：程序需要有 void main() { ... } 作为入口', 0);
    }
    var self = this;
    this.gen = (function* () {
      yield* self._initGlobals(self.ast);
      if (self.hw) self.hw.syncAll(self);
      yield* self.callFunction('main', [], 1);
      self.done = true;
    })();
  }

  VM.prototype.log = function (msg) {
    this.logs.push(msg);
    if (this.logs.length > 300) this.logs.shift();
  };

  /* 变量读写 */
  VM.prototype.findFrame = function (name) {
    for (var i = this.frames.length - 1; i >= 0; i--) {
      if (Object.prototype.hasOwnProperty.call(this.frames[i].vars, name)) return this.frames[i];
    }
    return null;
  };
  /* 同名变量优先于函数：fp() 里的 fp 如果是变量，就是函数指针间接调用。 */
  VM.prototype.isValueName = function (name) {
    if (this.findFrame(name)) return true;
    var sk = this.staticKey(name);
    if (Object.prototype.hasOwnProperty.call(this.statics, sk)) return true;
    return Object.prototype.hasOwnProperty.call(this.globals, name);
  };
  /* 变量的声明类型（只看浮点/整数，够 exprIsFloat 用） */
  VM.prototype.typeOfName = function (name) {
    for (var i = this.frames.length - 1; i >= 0; i--) {
      var f = this.frames[i];
      if (f.types && Object.prototype.hasOwnProperty.call(f.types, name)) {
        return f.types[name] && f.types[name].base;
      }
    }
    var sk = this.staticKey(name);
    if (this.stype[sk]) return this.stype[sk].base;
    if (this.gtypes[name]) return this.gtypes[name].base;
    return '';
  };
  VM.prototype.getVar = function (name, line) {
    var f = this.findFrame(name);
    if (f) return f.vars[name];
    var sk = this.staticKey(name);
    if (Object.prototype.hasOwnProperty.call(this.statics, sk)) return this.statics[sk];
    if (Object.prototype.hasOwnProperty.call(this.globals, name)) return this.globals[name];
    if (/^P[0-7]$/.test(name) &&
      (Object.prototype.hasOwnProperty.call(this.ports, name) || this.sfr[name] !== undefined)) {
      return this.readPort(name);
    }
    if (/^P[0-7]_[0-7]$/.test(name)) {
      var gp = name.slice(0, 2);
      if (Object.prototype.hasOwnProperty.call(this.ports, gp) || this.sfr[gp] !== undefined) {
        return (this.readPort(gp) >> (+name[3])) & 1;
      }
    }
    if (this.sbits[name]) { var s = this.sbits[name]; return (this.readPort(s.port) >> s.bit) & 1; }
    if (this.core.timerByte[name]) return this.readTimerByte(name);
    if (name === 'S2BUF') return this.serial2RxByte;   /* 读走接收缓冲，不是刚才写出去的发送值 */
    if (name === 'SPDAT') return this.readSpiData();   /* 2 级接收缓冲按到达顺序读 */
    if (this.core.bitAlias[name]) { var ba = this.core.bitAlias[name]; return (this.sfr[ba[0]] >> ba[1]) & 1; }
    if (Object.prototype.hasOwnProperty.call(this.sfr, name)) return this.sfr[name];
    /* 函数名当值用：fp = LED_On; 这里返回一个可调用的函数引用。 */
    if (BUILTINS[name]) return { __builtin: name };
    if (this.funcs[name]) return { __fn: name };
    throw new VmError('变量 “' + name + '” 没有定义（注意大小写；P0~P7、P2_0 这类位名和 TMOD/TH0/TF0 等寄存器名已内置）', line || this.line);
  };
  VM.prototype.setVar = function (name, val, line) {
    var f = this.findFrame(name);
    if (f) { f.vars[name] = coerce(f.types[name], val); return; }
    var sk = this.staticKey(name);
    if (Object.prototype.hasOwnProperty.call(this.statics, sk)) {
      this.statics[sk] = coerce(this.stype[sk], val); return;
    }
    if (Object.prototype.hasOwnProperty.call(this.globals, name)) {
      this.globals[name] = coerce(this.gtypes[name], val); return;
    }
    if (/^P[0-7]$/.test(name) &&
      (Object.prototype.hasOwnProperty.call(this.ports, name) || this.sfr[name] !== undefined)) {
      this.writePort(name, val); return;
    }
    if (/^P[0-7]_[0-7]$/.test(name)) {
      var gp = name.slice(0, 2);
      if (Object.prototype.hasOwnProperty.call(this.ports, gp) || this.sfr[gp] !== undefined) {
        this.writePortBit(gp, +name[3], val); return;
      }
    }
    if (this.sbits[name]) { var s = this.sbits[name]; this.writePortBit(s.port, s.bit, val); return; }
    if (this.core.timerByte[name]) { this.writeTimerByte(name, val); return; }
    if (name === 'SBUF') { this.transmit(val); return; }
    if (name === 'S2BUF') { this.transmit2(val); return; }
    if (name === 'SPDAT') { this.spiWrite(val); return; }
    if (this.core.bitAlias[name]) { this.writeBitAlias(name, val); return; }
    if (Object.prototype.hasOwnProperty.call(this.sfr, name)) { this.writeSfr(name, val); return; }
    throw new VmError('变量 “' + name + '” 没有定义，不能赋值', line || this.line);
  };

  /* static 局部变量按"函数名#变量名"区分，两个函数里的同名 static 互不干扰 */
  VM.prototype.staticKey = function (name) {
    var f = this.frames[this.frames.length - 1];
    return (f ? f.fn : '') + '#' + name;
  };

  VM.prototype.portValue = function (port) {
    if (Object.prototype.hasOwnProperty.call(this.ports, port)) return this.ports[port];
    return this.sfr[port] || 0;
  };
  VM.prototype.setPortValue = function (port, v) {
    if (Object.prototype.hasOwnProperty.call(this.ports, port)) this.ports[port] = v;
    else this.sfr[port] = v;
  };
  VM.prototype.writePort = function (port, v) {
    var old = this.portValue(port);
    var nv = (typeof v === 'number' ? v : 0) & 0xFF;
    this.setPortValue(port, nv);
    if (this.hw) this.hw.onPortWrite(port, old, nv, this);
    this.notePcaEdge(port, old, nv);
    this.noteSpiCs();
  };
  VM.prototype.writePortBit = function (port, bit, v) {
    var old = this.portValue(port);
    var nv = v ? (old | (1 << bit)) : (old & ~(1 << bit));
    this.setPortValue(port, nv);
    if (this.hw) {
      this.hw.onBitWrite(port, bit, v ? 1 : 0, this);
      this.hw.onPortWrite(port, old, nv, this);
    }
    this.notePcaEdge(port, old, nv);
    this.noteSpiCs();
  };
  /* 输入（按键等）只改电平，不触发“程序写端口”的硬件动作，
     但 CCP 捕获看的是引脚边沿，所以这里也要检查。 */
  VM.prototype.setInputBit = function (port, bit, v, pcaValue) {
    var old = this.portValue(port);
    var nv = v ? (old | (1 << bit)) : (old & ~(1 << bit));
    this.setPortValue(port, nv);
    this.notePcaEdge(port, old, nv, pcaValue);
  };
  /* 读端口：矩阵键盘这类外设会在"读"的瞬间把某些位拉低，
     所以读到的值不一定等于程序写进去的值。 */
  VM.prototype.readPort = function (port) {
    if (!Object.prototype.hasOwnProperty.call(this.ports, port)) {
      return this.sfr[port] || 0;              /* P4~P7 这类端口在 SFR 里 */
    }
    var w = this.ports[port];
    return this.hw && this.hw.readPort ? this.hw.readPort(port, w, this.vtime) : w;
  };

  /* ---------------- 定时器 0 / 1 ----------------
     只模拟教学里真正用到的两种模式：
       模式 1：16 位定时，溢出后从 0 继续（讲义 1ms 定时：TH0=0xFC, TL0=0x18）
       模式 2：8 位自动重装，TH 作为重装值（串口波特率发生器就是这么用的）
     计数单位是机器周期，12MHz 下 1us 一个，所以 1ms = 1000 个计数。
  ------------------------------------------------------------------ */
  VM.prototype.timerMode = function (nm) {
    var t = this.core.timers[nm];
    if (t.auto === 'always') return 1;              /* T2 不归 TMOD 管，按 16 位算 */
    return (this.sfr.TMOD >> (t.idx === 0 ? 0 : 4)) & 3;
  };
  /* STC8 的 T0/T1 模式 0 是 16 位自动重装，不是经典 8051 的 13 位。
     T0 模式 3 也按 16 位自动重装；T1 模式 3 在 STC8 上直接停止计数。
     单独用 core.timers[nm] 的标记，避免改到 89C52 的 13 位合同。 */
  VM.prototype.timerAuto16 = function (nm) {
    var t = this.core.timers[nm], m = this.timerMode(nm);
    return !!(t && ((t.mode0 === 'auto16' && m === 0) || (t.mode3 === 'auto16' && m === 3)));
  };
  VM.prototype.timerMode3Stop = function (nm) {
    var t = this.core.timers[nm];
    return !!(t && t.stopMode3 && this.timerMode(nm) === 3);
  };
  /* T0 模式 3 的 NMI 锁存：ET0 在模式 3 下被打开过，就记住，
     后面即使 EA=0 / ET0=0 也仍然进中断。 */
  VM.prototype.armT0Mode3Nmi = function () {
    var t = this.core.timers.T0;
    if (t && t.mode3 === 'auto16' && this.timerMode('T0') === 3 && (this.sfr.IE & 0x02)) {
      this.t0Mode3Nmi = true;
    }
  };
  VM.prototype.timerSpan = function (nm) {
    var t = this.core.timers[nm];
    if (t.auto === 'always') return 65536;
    if (this.timerAuto16(nm)) return 65536;
    var m = this.timerMode(nm);
    /* 经典 8051 模式 0 是 13 位（TH 8 位 + TL 低 5 位），模式 2 是 8 位自动重装 */
    return m === 2 ? 256 : (m === 0 ? 8192 : 65536);
  };
  /* 每微秒多少个计数：12 分频是 1，1T 是 12（12MHz 下） */
  VM.prototype.timerCountsPerUs = function (nm) {
    var t = this.core.timers[nm];
    var div = 12;
    if (t.divBit != null && (this.sfr.AUXR & t.divBit)) div = 1;
    return this.core.clockHz / div / 1e6;
  };
  VM.prototype.timerCount = function (nm) {
    var tm = this.timers[nm];
    if (!tm.on) return tm.init;
    /* +1e-6：vtime 是 0.05ms 步进的浮点数，(vtime-t0)*1000 常算成 1999.9999，
       Math.floor 一取就少 1 个计数，1ms 定时器因此跑成 1002µs */
    return tm.init + Math.floor((this.vtime - tm.t0) * 1000 * this.timerCountsPerUs(nm) + 1e-6);
  };
  VM.prototype.readTimerByte = function (name) {
    var tb = this.core.timerByte[name], nm = tb[0], hi = tb[1];
    var tm = this.timers[nm];
    if (!tm.on) return this.sfr[name] & 0xFF;
    var mode = this.timerMode(nm);
    var cnt = this.timerCount(nm) % this.timerSpan(nm);
    if (mode === 0 && !this.timerAuto16(nm)) return hi ? ((cnt >> 5) & 0xFF) : (cnt & 0x1F);
    return hi ? ((cnt >> 8) & 0xFF) : (cnt & 0xFF);
  };
  VM.prototype.writeTimerByte = function (name, val) {
    var tb = this.core.timerByte[name], nm = tb[0], hi = tb[1], b = val & 0xFF;
    this.sfr[name] = b;
    var tm = this.timers[nm], t = this.core.timers[nm];
    var span = this.timerSpan(nm), mode = this.timerMode(nm);
    var cur;
    if (t.auto === 'always' || this.timerAuto16(nm)) {
      /* T2 和 STC8 模式 0 的初值都是 TH/TL 拼出来的 16 位，写哪一半都要重新拼 */
      cur = ((((this.sfr[t.th] & 0xFF) << 8) | (this.sfr[t.tl] & 0xFF)) % span);
    } else if (mode === 2) {
      cur = tm.on ? (this.timerCount(nm) % span) : tm.init;
      if (!hi) cur = b;
    } else {
      /* 高低字节必须按 SFR 里的实际值拼，不能拿“当前计数值”的高位去凑：
         ISR 里先写 TH0 再写 TL0，写 TL0 那一下要带上刚写的 TH0，
         否则初值被当前计数的高位污染——100µs 定时器会 65ms 才中断一次。 */
      var th = this.sfr[t.th] & 0xFF;
      var tl = this.sfr[t.tl] & 0xFF;
      cur = (mode === 0 ? (((th << 5) | (tl & 0x1F)) & 0x1FFF)
        : (((th << 8) | tl) & 0xFFFF)) % span;
    }
    tm.init = cur;
    /* 中断里改初值：起点落在这次中断真正该发生的时刻，误差才不会累积 */
    tm.t0 = (this.shiKe != null) ? this.shiKe : this.vtime;
  };
  VM.prototype.switchTimer = function (nm, on) {
    var t = this.core.timers[nm], tm = this.timers[nm];
    if (!t || !tm) return;
    if (on === tm.on) return;
    /* STC8 的 T1 模式 3 无效：TR1 即使为 1 也不计数。 */
    if (on && this.timerMode3Stop(nm)) { tm.on = false; return; }
    if (on) {
      var auto16 = this.timerAuto16(nm);
      if (t.auto === 'always' || auto16) {
        tm.init = (((this.sfr[t.th] & 0xFF) << 8) | (this.sfr[t.tl] & 0xFF)) % this.timerSpan(nm);
      } else {
        var mode = this.timerMode(nm);
        var hi = this.sfr[t.th] & 0xFF;
        var lo = this.sfr[t.tl] & 0xFF;
        tm.init = (mode === 2 ? lo : (mode === 0 ? ((hi << 5) | (lo & 0x1F)) : ((hi << 8) | lo))) % this.timerSpan(nm);
      }
      tm.t0 = this.vtime;
      tm.on = true;
    } else {
      tm.init = this.timerCount(nm) % this.timerSpan(nm);
      tm.on = false;
    }
  };
  VM.prototype.hasRunningTimer = function () {
    for (var i = 0; i < this.core.timerOrder.length; i++) {
      if (this.timers[this.core.timerOrder[i]].on) return true;
    }
    return false;
  };
  /* ---------------- 可编程时钟输出 ----------------
     STC15 用 INT_CLKO、STC12 用 WAKE_CLKO；T0CLKO/T1CLKO 使能后，
     定时器每次溢出翻转一次引脚。所以输出频率是溢出率的一半；
     SysClkO 只做状态展示，不逐拍翻转。 */
  VM.prototype.clockOutReg = function () {
    return this.core.clockOutReg || 'INT_CLKO';
  };
  VM.prototype.clockOutInfo = function (nm) {
    var co = this.core.clockOut && this.core.clockOut[nm];
    if (!co) return null;
    var enabled = !!(this.sfr[this.clockOutReg()] & co.bit);
    var tm = this.timers[nm];
    var running = !!(tm && tm.on);
    /* 溢出周期不是整个 16 位 span：T0 模式 2 / T2 自动重装都从 init 数到 span。 */
    var overflow = running ? Math.max(1, this.timerSpan(nm) - (tm.init || 0)) : 1;
    var hz = enabled && running
      ? 1e6 * this.timerCountsPerUs(nm) / overflow / 2 : 0;
    return { name: nm, pin: co.pin, on: enabled && running, hz: hz };
  };
  VM.prototype.clockOutSnapshot = function () {
    var out = [], names = ['T0', 'T1', 'T2'];
    for (var i = 0; i < names.length; i++) {
      var info = this.clockOutInfo(names[i]);
      if (info) out.push(info);
    }
    if (this.core.sysClockOut) {
      var sel = (this.sfr.CLK_DIV >> 6) & 0x03;
      var div = this.core.sysClockOut.divs[sel];
      out.push({
        name: 'SYS',
        pin: (this.sfr.CLK_DIV & 0x08) ? this.core.sysClockOut.pins[1]
          : this.core.sysClockOut.pins[0],
        on: sel !== 0,
        hz: sel ? this.core.clockHz / div : 0
      });
    }
    return out;
  };
  VM.prototype.toggleOutputPin = function (pin) {
    var m = /^P([0-7])\.([0-7])$/.exec(String(pin || ''));
    if (!m) return;
    var port = 'P' + m[1], bit = +m[2], old, nv;
    old = this.portValue(port);
    nv = old ^ (1 << bit);
    this.setPortValue(port, nv);
    if (this.hw) {
      if (this.hw.onBitWrite) this.hw.onBitWrite(port, bit, (nv >> bit) & 1, this);
      if (this.hw.onPortWrite) this.hw.onPortWrite(port, old, nv, this);
    }
    this.notePcaEdge(port, old, nv);
    this.noteSpiCs();
  };
  VM.prototype.toggleClockOutput = function (nm) {
    var co = this.core.clockOut && this.core.clockOut[nm];
    if (!co || !(this.sfr[this.clockOutReg()] & co.bit)) return;
    this.toggleOutputPin(co.pin);
  };
  /* 每条语句执行前检查一次：溢出就置 TF 标志，开了中断就去执行中断服务函数 */
  VM.prototype.serviceTimers = function* () {
    if (this.inIsr) return;
    var order = this.core.timerOrder;
    for (var i = 0; i < order.length; i++) {
      var nm = order[i], t = this.core.timers[nm];
      var tfBit = t.tfBit, etBit = t.etBit, vec = t.vec;
      var tfReg = t.tfReg || 'TCON';
      var tm = this.timers[nm];
      if (!tm.on || this.timerMode3Stop(nm)) continue;
      var span = this.timerSpan(nm);
      var cpu = this.timerCountsPerUs(nm);
      var clockOn = !!(this.core.clockOut && this.core.clockOut[nm]
        && (this.sfr[this.clockOutReg()] & this.core.clockOut[nm].bit));
      /* 一次服务要把欠下的溢出补齐：Delay 按 1ms 切片，100µs 的定时器
         在该毫秒里欠了 10 次中断，只补一次会变成 1kHz（波形、计数都错）。
         STC15 开 1T 后同一个 100 计数只花 8.3µs，1ms 里欠 120 次，上限要给够；
         512 次够 1T 下 4µs 级的定时器撑过 2ms，再多就是长时间不跑后的追账。 */
      for (var ci = 0; ci < 512 && !this.inIsr; ci++) {
      var cnt = this.timerCount(nm);
      if (cnt < span) break;
      if (tfBit) this.sfr[tfReg] = (this.sfr[tfReg] || 0) | tfBit;
      if (nm === 'T2' && this.pwm && this.pwm.enabled && (this.pwm.cks & 0x10)) {
        this.pwm.t2Pending++;            /* PWMCKS.SELT2=1：T2 溢出就是 PWM 的一个计数 */
      }
      /* 一次只消化“一个周期”：起点往前挪 一个周期 的微秒数。
         不能直接贴到当前时刻——Delay 一次跨 1ms 时欠了十次中断，
         贴过去就把其中九次吞掉了（100µs 定时器会退化成 1kHz）。 */
      tm.t0 += (span - tm.init) / (1000 * cpu);
      if (t.auto === 'always' || this.timerAuto16(nm)) {
        tm.init = (((this.sfr[t.th] & 0xFF) << 8) | (this.sfr[t.tl] & 0xFF)) % span;
      } else if (this.timerMode(nm) === 2) {
        tm.init = this.sfr[t.th] & 0xFF;
      } else tm.init = 0;
      /* 可编程时钟输出不依赖中断：每次溢出都翻转对应引脚。 */
      if (clockOn) this.toggleClockOutput(nm);
      var ie = this.sfr.IE, f = this.isr[vec];
      var et = this.sfr[t.etReg || 'IE'] == null ? 0 : this.sfr[t.etReg || 'IE'];
      /* T0 模式 3 的 NMI：只要 ET0 在模式 3 下打开过，就不再受 EA/ET0 控制。 */
      var nmi = nm === 'T0' && this.t0Mode3Nmi && this.timerMode('T0') === 3 && !!f;
      if (!nmi && !((ie & 0x80) && (et & etBit) && f)) {
        if (clockOn) continue;   /* 只开了时钟输出：继续补欠下的溢出 */
        break;                   /* 没开中断：留个 TF 就够，不补跑 */
      }
      /* 真硬件在转入中断服务函数时会自动清掉 TF 标志（所以讲义里的中断函数不用手动清） */
      if (tfBit) this.sfr[tfReg] = (this.sfr[tfReg] || 0) & ~tfBit;
      this.inIsr = true;
      this.shiKe = tm.t0;          /* ISR 里重装初值时以这次溢出的准确时刻为起点 */
      try { yield* this.callFunction(f.name, [], this.line); }
      finally { this.inIsr = false; this.shiKe = null; }
      }
    }
  };

  /* ---------------- 外部中断 INT0 / INT1 ----------------
     INT0 接 P3.2（板上 K3），INT1 接 P3.3（板上 K4）。
     IT0/IT1=1 下降沿触发：引脚 1→0 时锁存 IE0/IE1，进 ISR 时硬件自动清；
     IT0/IT1=0 低电平触发：引脚为低期间请求一直存在（与真硬件一致，
     按住不放会反复进中断）。
  ------------------------------------------------------------------ */
  VM.prototype.serviceExternals = function* () {
    if (this.inIsr) return;
    var p3 = this.readPort('P3');
    var defs = [
      { bit: 2, vec: 0, itM: 0x01, flagM: 0x02, exM: 0x01 },
      { bit: 3, vec: 2, itM: 0x04, flagM: 0x08, exM: 0x04 }
    ];
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      var cur = (p3 >> d.bit) & 1;
      var prev = this.extPrev[d.vec];
      var edgeMode = (this.sfr.TCON & d.itM) !== 0;
      if (edgeMode) {
        if (prev === 1 && cur === 0) this.sfr.TCON |= d.flagM;   /* 锁存请求 */
      } else {
        /* 电平模式：标志跟着引脚走 */
        if (cur === 0) this.sfr.TCON |= d.flagM;
        else this.sfr.TCON &= ~d.flagM;
      }
      this.extPrev[d.vec] = cur;
      var f = this.isr[d.vec], ie = this.sfr.IE;
      if ((this.sfr.TCON & d.flagM) && (ie & 0x80) && (ie & d.exM) && f) {
        if (edgeMode) this.sfr.TCON &= ~d.flagM;    /* 转中断时自动清 IE */
        this.inIsr = true;
        try { yield* this.callFunction(f.name, [], this.line); }
        finally { this.inIsr = false; }
      }
    }
  };

  /* ---------------- 低电压检测 LVD（STC12 向量 6） ----------------
     PCON.LVDF 由低电压事件置 1，硬件不会自动清；IE.ELVD + EA 允许后
     进中断，ISR 里必须写 LVDF = 0，否则返回后会再次进入。
     setLvd(true) 是板级/测试注入低电压事件的入口；电压恢复不会自动清标志。
  ------------------------------------------------------------------ */
  VM.prototype.setLvd = function (low) {
    this.lvdLow = !!low;
    if (low) this.sfr.PCON |= 0x20;
  };
  VM.prototype.serviceLvd = function* () {
    if (!this.core.lvd || this.inIsr) return;
    var d = this.core.lvd;
    if (!(this.sfr[d.flagReg] & d.flagBit)) return;
    var ie = this.sfr.IE;
    if (!(ie & 0x80) || !(ie & d.enableBit)) return;
    var f = this.isr[d.vec];
    if (!f) return;
    this.inIsr = true;
    try { yield* this.callFunction(f.name, [], this.line); }
    finally { this.inIsr = false; }
  };

  /* ---------------- 串口接收 ----------------
     UI 把字节放进 rxQueue；每条语句检查一次：RI 是 0（上一字节已被程序
     读走并清零）就把下一字节送进 SBUF、置 RI=1；开了 ES+EA 且有 interrupt 4
     就直接转进串口中断（真硬件收完一字节也这么干）。
     receive(byte, { fe: true }) 注入一帧帧错误：SMOD0=1 时置 SCON.7(FE)，
     SMOD0=0 时先挂起，等切到 FE 可见再置位。
  ------------------------------------------------------------------ */
  VM.prototype.receive = function (byte, opts) {
    var fe = !!(opts && typeof opts === 'object' && opts.fe);
    if (this.rxQueue.length < 64) this.rxQueue.push({ byte: byte & 0xFF, fe: fe });
  };
  VM.prototype.serial1FrameMs = function () {
    var mode = this.uart1ModeNow();
    var bits = mode === 0 ? 8 : ((mode === 2 || mode === 3) ? 11 : 10);
    var baud = this.serialBaud();
    if (!(baud > 0) || !isFinite(baud)) return 0;
    return bits / baud * 1000;
  };
  VM.prototype.serviceSerial = function* () {
    if (this.inIsr) return;
    var s = this.sfr, trig = false, self = this;
    if (this.serial1RxReady) {
      if (!this.rxQueue.length || (s.SCON & 0x01)) return;   /* RI 还置着，等程序先消化 */
      this.serial1RxReady = false;
      var item = this.rxQueue.shift();
      var b = item && typeof item === 'object' ? item.byte : item;
      var fe = !!(item && typeof item === 'object' && item.fe);
      this.sfr.SBUF = b;
      this.sfr.SCON |= 0x01;                            /* RI = 1 */
      if (fe && this.core.uart1Fe) {
        if (this.sfr.PCON & 0x40) this.sfr.SCON |= 0x80; /* SMOD0=1：SCON.7 = FE */
        else this.uart1FePending = true;
      }
      trig = true;
    } else if (this.rxQueue.length && !this.serial1RxBusy && !(s.SCON & 0x01)) {
      /* 接收也按波特率走：先排一帧的时间，到点再送进 SBUF。 */
      this.serial1RxBusy = true;
      var arrive = function () {
        self.serial1RxBusy = false;
        self.serial1RxReady = true;
      };
      var fm = this.serial1FrameMs();
      if (fm > 0) this.scheduleEvent(this.vtime + fm, arrive);
      else arrive();
      return;
    }
    if (!trig) return;
    var f = this.isr[4], ie = this.sfr.IE;
    if ((ie & 0x80) && (ie & 0x10) && f) {
      this.inIsr = true;
      try { yield* this.callFunction(f.name, [], this.line); }
      finally { this.inIsr = false; }
    }
  };

  /* ---------------- 串口2（STC15） ----------------
     S2CON 的 S2RI/S2TI 和 SCON 一样要软件清零；中断向量 8，受 IE2.ES2 + EA 控制。
     波特率只由 T2 溢出率 / 4 决定，T2 跑 1T 还是 12T 看 AUXR.T2x12。
  ------------------------------------------------------------------ */
  VM.prototype.receive2 = function (byte, bit8) {
    if (byte && typeof byte === 'object') {
      bit8 = byte.bit8;
      byte = byte.byte;
    }
    if (this.rx2Queue.length < 64) {
      this.rx2Queue.push({ byte: byte & 0xFF, bit8: bit8 ? 1 : 0 });
    }
  };
  VM.prototype.uart2BitMode = function () {
    if (!this.core.uart2) return 0;
    /* S2SM1:S2SM0：00 方式 0（8 位移位）、01 方式 1（8 位 UART）、
       10 方式 2（9 位固定波特率）、11 方式 3（9 位可变波特率）。
       STC8 的 S2CON 没有 S2SM1，只靠 S2SM0 一位：0 是 8 位，1 是 9 位。 */
    if (this.core.uart2.sm0Only) return (this.sfr.S2CON & 0x80) ? 9 : 8;
    var mode = (this.sfr.S2CON >> 6) & 3;
    return (mode === 2 || mode === 3) ? 9 : 8;
  };
  VM.prototype.uart2FrameBits = function () {
    /* STC8 两个方式都是 UART 帧：8 位方式 1 起 1 停共 10 位，9 位方式共 11 位。 */
    if (this.core.uart2 && this.core.uart2.sm0Only) {
      return this.uart2BitMode() === 9 ? 11 : 10;
    }
    var mode = (this.sfr.S2CON >> 6) & 3;
    return mode === 0 ? 8 : (this.uart2BitMode() === 9 ? 11 : 10);
  };
  VM.prototype.uart2FrameMs = function () {
    var baud = this.serial2Baud();
    if (!(baud > 0) || !isFinite(baud)) return 0;
    return this.uart2FrameBits() / baud * 1000;
  };
  VM.prototype.transmit2 = function (v) {
    var b = v & 0xFF;
    var bit8 = (this.sfr.S2CON & 0x08) ? 1 : 0;   /* S2TB8 */
    var mode = this.uart2BitMode();
    /* STC8 没有移位寄存器方式，8 位方式也要按 1 起始 + 8 数据 + 1 停止发。 */
    var modeRaw = this.core.uart2.sm0Only ? 1 : ((this.sfr.S2CON >> 6) & 3);
    var self = this;
    this.serial2TxByte = b;       /* 发送缓冲：不碰接收缓冲 */
    this.sfr.S2BUF = b;           /* 调试面板显示最后一次写出的值 */
    this.sfr.S2CON &= ~0x02;      /* 写 S2BUF 启动发送，S2TI 先清零 */
    /* 真芯片要发完一帧才置 S2TI；按当前波特率逐位排事件，
       没有配置波特率（baud=0）时保持“写完即完成”，不影响只做语法演示的代码。 */
    var finish = function () {
      self.serial2LastFrame = { byte: b, bit8: bit8, mode: mode };
      self.serial2 += String.fromCharCode(b);
      if (self.serial2.length > 20000) self.serial2 = self.serial2.slice(-20000);
      self.serial2Dirty = true;
      self.sfr.S2CON |= 0x02;     /* S2TI = 1 */
    };
    var bitMs = this.uartBitMs(this.serial2Baud());
    if (bitMs > 0) {
      this.scheduleUartFrame('U2', b, bit8, mode === 9, modeRaw === 0, bitMs, finish);
    } else {
      this.traceUartLevel('U2', 1);
      finish();
    }
  };
  VM.prototype.serial2Baud = function () {
    if (!this.core.uart2) return 0;
    /* STC15 的 UART2 要靠 T2 装初值，S2CON 还是复位值时不拿它算假波特率；
       STC12 的方式 0/2 是固定分频，S2CON=0 本身就是合法的方式 0。 */
    if (!this.sfr.S2CON && this.core.uart2.baud !== 'brt') return 0;
    var mode = (this.sfr.S2CON >> 6) & 3;
    var baud;
    if (this.core.uart2.baud === 'brt') {
      /* STC12 串口2：方式 0 固定 Fosc/12；方式 2 固定 Fosc/64，
         S2SMOD=1 时 /32；方式 1/3 走 BRT 独立波特率发生器。 */
      if (mode === 0) {
        baud = this.core.clockHz / 12;
      } else if (mode === 2) {
        baud = this.core.clockHz / ((this.sfr.AUXR & 0x08) ? 32 : 64);
      } else {
        /* BRT 8 位重装，baud = SYSclk / 分频 / (256-BRT) / 32。
           BRTR=0 时发生器停着，按“没配波特率”处理；S2SMOD 再让波特率加倍。 */
        if (!(this.sfr.AUXR & 0x10)) return 0;
        var brt = this.sfr.BRT & 0xFF;
        var bdiv = (this.sfr.AUXR & 0x04) ? 1 : 12;   /* BRTx12 */
        baud = this.core.clockHz / bdiv / (256 - brt) / 32;
        if (this.sfr.AUXR & 0x08) baud *= 2;          /* S2SMOD */
      }
    } else {
      var reload = (((this.sfr.T2H || 0) & 0xFF) << 8) | ((this.sfr.T2L || 0) & 0xFF);
      if (reload === 0) return 0;                  /* T2 还没装初值，4 bps 没有参考意义 */
      var div = (this.sfr.AUXR & 0x04) ? 1 : 12;   /* T2x12：1T 还是 12T */
      baud = this.core.clockHz / div / (65536 - reload) / 4;
    }
    if (!(baud > 0) || !isFinite(baud)) baud = 9600;
    return baud;
  };
  VM.prototype.uart2Pins = function () {
    if (!this.core.uart2) return null;
    if (!this.core.uart2.switchBit) return this.core.uart2.pins;
    var reg = this.sfr[this.core.uart2.switchReg || 'P_SW2'] || 0;
    return (reg & this.core.uart2.switchBit)
      ? this.core.uart2.altPins : this.core.uart2.pins;
  };
  /* UART1 的引脚组只在带 uart1 描述的芯片上存在（当前是 STC8）。
     P_SW1.B7:B6 = 0/1/2/3 对应 P3.0·P3.1 / P3.6·P3.7 / P1.6·P1.7 / P4.3·P4.4；
     其它芯片 UART1 固定 P3.0/P3.1，返回 null 表示“没有可选引脚组”。 */
  VM.prototype.uart1Pins = function () {
    if (!this.core.uart1) return null;
    var u = this.core.uart1;
    if (!u.switchMask) return u.pins;
    var reg = this.sfr[u.switchReg || 'P_SW1'] || 0;
    var group = (reg & u.switchMask) >> (u.switchShift || 0);
    var table = u.groups || [];
    return table[group] || u.pins;
  };
  VM.prototype.serviceSerial2 = function* () {
    if (this.inIsr) return;
    var s = this.sfr, trig = false, self = this;
    /* S2REN=0 时不接收；9 位模式下 S2SM2=1 只收地址帧（第 9 位为 1），
       非地址帧直接丢弃，S2RI 保持 0。 */
    if (this.serial2RxReady) {
      this.serial2RxReady = false;
      if (this.rx2Queue.length && !(s.S2CON & 0x01) && (s.S2CON & 0x10)) {
        var frame = this.rx2Queue.shift();
        var mode9 = !!(s.S2CON & 0x80);
        if (mode9 && (s.S2CON & 0x20) && !frame.bit8) {
          trig = !!(s.S2CON & 0x02);
        } else {
          this.serial2RxByte = frame.byte;
          s.S2BUF = frame.byte;
          if (mode9 && frame.bit8) s.S2CON |= 0x04;   /* S2RB8 */
          else s.S2CON &= ~0x04;
          s.S2CON |= 0x01;            /* S2RI = 1 */
          this.serial2LastRxFrame = {
            byte: frame.byte,
            bit8: mode9 ? frame.bit8 : 0,
            mode: mode9 ? 9 : 8
          };
          trig = true;
        }
      }
    } else if (this.rx2Queue.length && !this.serial2RxBusy
      && !(s.S2CON & 0x01) && (s.S2CON & 0x10)) {
      /* 接收也按波特率走：先排一帧的时间，到点再送进 S2BUF。 */
      this.serial2RxBusy = true;
      var arrive = function () {
        self.serial2RxBusy = false;
        self.serial2RxReady = true;
      };
      var fm = this.uart2FrameMs();
      if (fm > 0) this.scheduleEvent(this.vtime + fm, arrive);
      else arrive();
    }
    /* 发送完成也走同一个向量；TI 没清就会一直申请，和真芯片一致 */
    if (!trig && (s.S2CON & 0x02)) trig = true;
    if (!trig) return;
    var ie2 = s.IE2 || 0, f = this.isr[this.core.uart2.vec];
    if ((s.IE & 0x80) && (ie2 & 0x01) && f) {
      this.inIsr = true;
      try { yield* this.callFunction(f.name, [], this.line); }
      finally { this.inIsr = false; }
    }
  };

  /* ---------------- 硬件 SPI（STC15） ----------------
     SPCTL.SPEN=1 且 MSTR=1 时，写 SPDAT 立刻完成 8 位交换：
     按 DORD 决定位序，按 P_SW1.SPI_S1:S0 选引脚组，按 SSIG 决定是否看 SS。
     虚拟从机由 hw.spiTransfer 提供（Flash / 回环）；SPIF 置位后由 serviceSpi
     按 IE2.ESPI + EA 转中断 9。
  ------------------------------------------------------------------ */
  /* 引脚组落到非法编号时的提示：STC15/STC12 只有三组，11 组合无效；
     STC8 四组都有效，走到这里说明核表组数与手册不一致。 */
  VM.prototype.spiBadGroupNote = function () {
    return this.core.spi && this.core.spi.groups.length > 3
      ? 'SPI 引脚组超出本芯片的有效组数；请重新选 P_SW1 里的 SPI_S 位'
      : 'P_SW1 选了 SPI 的 11 组合，真芯片上无效；请改成 00/01/10';
  };
  VM.prototype.spiPins = function () {
    if (!this.core.spi) return null;
    var reg = this.sfr[this.core.spi.switchReg || 'P_SW1'] || 0;
    var shift = this.core.spi.switchShift != null ? this.core.spi.switchShift : 2;
    var group = (reg & this.core.spi.switchMask) >> shift;
    if (!this.core.spi.groups[group]) return null;   /* 真芯片上 11 是无效组合 */
    return this.core.spi.groups[group];
  };
  VM.prototype.afterPinSwitch = function () {
    /* SPI 引脚组换了：旧片选状态作废，虚拟从机回到命令态。 */
    if (this.spi) this.spi.pending = null;
    if (this.hw && this.hw.spiReset) this.hw.spiReset(this);
    if (this.core.spi) this.spi.csPrev = this.spiPins() ? this.rawPin(this.spiPins().ss) : 1;
  };
  VM.prototype.spiClockHz = function () {
    if (!this.core.spi) return 0;
    var idx = this.sfr.SPCTL & 0x03;
    return this.core.clockHz / this.core.spi.speedDiv[idx];
  };
  /* CPOL/CPHA 的可见时序：CPHA=0 在第一个边沿采样，CPHA=1 在第二个边沿采样。 */
  VM.prototype.spiTiming = function () {
    if (!this.core.spi) return null;
    var ctl = this.sfr.SPCTL;
    var cpol = !!(ctl & 0x08), cpha = !!(ctl & 0x04);
    return {
      enabled: !!(ctl & 0x40),
      master: !!(ctl & 0x10),
      dord: !!(ctl & 0x20),
      cpol: cpol ? 1 : 0,
      cpha: cpha ? 1 : 0,
      idle: cpol ? 1 : 0,
      sampleEdge: cpha ? 'trailing' : 'leading',
      shiftEdge: cpha ? 'leading' : 'trailing',
      byteUs: this.spiClockHz() > 0 ? 8 / this.spiClockHz() * 1e6 : 0
    };
  };
  VM.prototype.rawPin = function (pin) {
    var m = /^P([0-5])\.([0-7])$/.exec(String(pin || ''));
    if (!m) return 1;
    var port = 'P' + m[1], bit = +m[2];
    return (this.portValue(port) >> bit) & 1;
  };
  /* 只改引脚电平，不触发板级器件回调；用于模拟外部 SPI 主机驱动引脚。 */
  VM.prototype.writeRawPin = function (pin, level) {
    var m = /^P([0-5])\.([0-7])$/.exec(String(pin || ''));
    if (!m) return;
    var port = 'P' + m[1], bit = +m[2], on = level ? 1 : 0;
    var old = this.portValue(port);
    var nv = on ? (old | (1 << bit)) : (old & ~(1 << bit));
    this.setPortValue(port, nv);
  };
  VM.prototype.noteSpiCs = function () {
    if (!this.core.spi) return;
    var pins = this.spiPins();
    var level = pins ? this.rawPin(pins.ss) : 1;
    if (this.spi.csPrev === 0 && level === 1 && this.hw && this.hw.spiCsHigh) {
      this.hw.spiCsHigh(this);
    }
    this.spi.csPrev = level;
  };
  VM.prototype.reverseBits8 = function (b) {
    b = b & 0xFF;
    b = ((b & 0xF0) >> 4) | ((b & 0x0F) << 4);
    b = ((b & 0xCC) >> 2) | ((b & 0x33) << 2);
    return ((b & 0xAA) >> 1) | ((b & 0x55) << 1);
  };
  /* 从模式：外部主机拉低 SS、打 8 个 SCLK，把 MOSI 上的字节送进来，
     同时把 SPDAT 里预装的字节从 MISO 移出去。CPOL/CPHA 决定采样边沿，
     但一整字节交换的最终结果相同；lastSlave 里保留边沿信息供验收。 */
  VM.prototype.spiSlaveExchange = function (masterByte) {
    if (!this.core.spi) return 0xFF;
    var ctl = this.sfr.SPCTL;
    var pins = this.spiPins();
    if (!(ctl & 0x40)) {
      this.log('SPI 从机交换需要先置 SPCTL.SPEN=1');
      return 0xFF;
    }
    if (ctl & 0x10) {
      this.log('SPCTL.MSTR=1 是主机模式；从机交换请先清 MSTR');
      return 0xFF;
    }
    if (!pins) {
      this.log(this.spiBadGroupNote());
      return 0xFF;
    }
    var timing = this.spiTiming();
    var master = masterByte & 0xFF;
    var tx = this.spi.slaveLoaded ? this.spi.slaveTx : (this.sfr.SPDAT & 0xFF);
    var rx = 0;
    if (!(ctl & 0x80)) this.writeRawPin(pins.ss, 0);   /* SSIG=0：主机拉低片选 */
    this.writeRawPin(pins.sclk, timing.idle);
    for (var i = 0; i < 8; i++) {
      var bit = timing.dord ? i : (7 - i);
      var mbit = (master >> bit) & 1;
      var sbit = (tx >> bit) & 1;
      this.writeRawPin(pins.mosi, mbit);
      this.writeRawPin(pins.miso, sbit);
      /* 第一个边沿 */
      this.writeRawPin(pins.sclk, timing.idle ? 0 : 1);
      if (timing.cpha) this.writeRawPin(pins.miso, sbit);
      else rx |= mbit << bit;
      /* 第二个边沿 */
      this.writeRawPin(pins.sclk, timing.idle);
      if (timing.cpha) rx |= mbit << bit;
    }
    if (!(ctl & 0x80)) this.writeRawPin(pins.ss, 1);
    this.sfr.SPDAT = rx;
    this.pushSpiRx(rx);
    this.sfr.SPSTAT = (this.sfr.SPSTAT | 0x80) & 0xFF;   /* SPIF=1 */
    this.spi.transfers++;
    this.spi.lastByte = master;
    this.spi.lastSlave = {
      master: master,
      slave: tx,
      received: rx,
      cpol: timing.cpol,
      cpha: timing.cpha,
      sampleEdge: timing.sampleEdge,
      dord: timing.dord ? 1 : 0
    };
    return tx;   /* 返回值是主机从 MISO 上读到的字节 */
  };
  /* 一个 SPI 字节大约占用几个“语句节拍”（5 µs 一条）。这个数字只用于
     说明慢时钟下传输会跨几条语句；真正的完成时刻由 event 队列按 SCLK 频率排。 */
  VM.prototype.spiByteTicks = function () {
    var hz = this.spiClockHz();
    if (!(hz > 0)) return 1;
    return Math.max(1, Math.ceil((8 / hz) / 0.000005));
  };
  /* 主机模式：按 SCLK 频率把 16 个半周期边沿排到事件队列里。
     VM 每 10 条语句才推进一次虚拟时间，但事件自带精确时间戳，
     时序图能看到真正的 8 个时钟，而不是“写完就结束”。 */
  VM.prototype.spiHalfEdge = function (p, idx) {
    if (!p || !p.pins) return;
    var bit = p.dord ? (idx >> 1) : (7 - (idx >> 1));
    if ((idx & 1) === 0) {
      this.writeRawPin(p.pins.mosi, (p.byte >> bit) & 1);
      this.writeRawPin(p.pins.sclk, p.idle ? 0 : 1);
    } else {
      this.writeRawPin(p.pins.sclk, p.idle);
    }
    p.edges++;
    this.traceSpiPins(p);
  };
  VM.prototype.traceSpiPins = function (p) {
    if (!this.hw || !this.hw.pushTrace || !p || !p.pins) return;
    var done = {};
    [p.pins.sclk, p.pins.mosi].forEach(function (pin) {
      var m = /^(P[0-3])\./.exec(String(pin || ''));
      if (!m || done[m[1]]) return;
      done[m[1]] = 1;
      this.hw.pushTrace(m[1], this.ports[m[1]], this.vtime);
    }, this);
  };
  /* 接收 2 级缓冲：第一字节留在接收寄存器，第二字节还能暂存一级；
     读 SPDAT 按到达顺序取走，第三字节覆盖暂存的那一级（真芯片同样会丢）。 */
  VM.prototype.pushSpiRx = function (b) {
    var q = this.spi.rx;
    if (!q) return;
    if (q.length < 2) q.push(b & 0xFF);
    else q[1] = b & 0xFF;
  };
  VM.prototype.readSpiData = function () {
    var q = this.spi.rx;
    if (q && q.length) return q.shift();
    return this.sfr.SPDAT;
  };
  /* 完成挂起的主机传输。WCOL 不会取消当前传输：新写入的字节丢掉，
     移位寄存器里原来的字节继续发完，这是 STC15 单缓冲的边界。 */
  VM.prototype.finishSpiTransfer = function () {
    var p = this.spi.pending;
    if (!p) return false;
    this.spi.pending = null;
    if (p.pins) this.writeRawPin(p.pins.sclk, p.idle ? 1 : 0);   /* 收尾回到空闲电平 */
    var tx = p.dord ? this.reverseBits8(p.byte) : p.byte;
    var rx = 0xFF;
    if (this.hw && this.hw.spiTransfer) rx = this.hw.spiTransfer(tx, this);
    else if (this.hw && this.hw.spiLoopback) rx = this.hw.spiLoopback(tx, this);
    else rx = tx;                                  /* 没有板级模型时按回环兜底 */
    this.sfr.SPDAT = p.dord ? this.reverseBits8(rx) : (rx & 0xFF);
    this.pushSpiRx(this.sfr.SPDAT);
    this.sfr.SPSTAT = (this.sfr.SPSTAT | 0x80) & 0xFF;   /* SPIF=1 */
    this.spi.transfers++;
    this.spi.lastMaster = {
      byte: p.byte,
      cpol: (p.ctl & 0x08) ? 1 : 0,
      cpha: (p.ctl & 0x04) ? 1 : 0,
      sampleEdge: (p.ctl & 0x04) ? 'trailing' : 'leading',
      edges: p.edges || 0,
      frameUs: p.frameMs * 1000
    };
    return true;
  };
  VM.prototype.spiWrite = function (v) {
    var b = v & 0xFF;
    if (!this.core.spi) { this.sfr.SPDAT = b; return; }
    var ctl = this.sfr.SPCTL;
    if (!(ctl & 0x40)) { this.sfr.SPDAT = b; return; }   /* SPEN=0：SPI 还没开 */
    var pins = this.spiPins();
    if (!(ctl & 0x10)) {
      /* 从模式：写 SPDAT 只是把要发出去的字节装进移位寄存器，
         等外部主机给 SCLK 才真正交换。SS 有效时再写会置 WCOL，
         新字节丢掉，原来预装的字节继续从 MISO 移出。 */
      if (!pins) {
        this.log(this.spiBadGroupNote());
        this.sfr.SPDAT = b;
        return;
      }
      if (!(ctl & 0x80) && this.rawPin(pins.ss) === 0) {
        this.sfr.SPSTAT = (this.sfr.SPSTAT | 0x40) & 0xFF;
        this.sfr.SPDAT = b;
        return;
      }
      this.sfr.SPDAT = b;
      this.spi.slaveTx = b;
      this.spi.slaveLoaded = true;
      return;
    }
    if (!pins) {
      if (!this.spi.groupWarned) {
        this.spi.groupWarned = true;
        this.log(this.spiBadGroupNote());
      }
      this.sfr.SPDAT = 0xFF;
      return;
    }
    /* SSIG=0 时 SS 是高电平就表示从机没被选中，主机收不到数据 */
    if (!(ctl & 0x80) && this.rawPin(pins.ss)) {
      this.sfr.SPDAT = 0xFF;
      return;
    }
    /* 单缓冲：上一字节还在移位，新的 SPDAT 写不进去，只置 WCOL。 */
    if (this.spi.pending) {
      this.sfr.SPDAT = b;
      this.sfr.SPSTAT = (this.sfr.SPSTAT | 0x40) & 0xFF;
      return;
    }
    this.sfr.SPDAT = b;
    this.spi.lastByte = b;
    var hz = this.spiClockHz();
    var frameMs = hz > 0 ? (8 / hz) * 1000 : 0;
    var p = {
      byte: b,
      dord: !!(ctl & 0x20),
      ctl: ctl,
      pins: pins,
      idle: (ctl & 0x08) ? 1 : 0,
      frameMs: frameMs,
      edges: 0
    };
    this.spi.pending = p;
    /* 快时钟一个字节不到一条语句（5 µs）：程序看不到过程，保留“写完即完成”。 */
    if (frameMs <= 0.005) { this.finishSpiTransfer(); return; }
    var self = this, start = this.vtime;
    for (var i = 0; i < 16; i++) {
      (function (idx) {
        self.scheduleEvent(start + frameMs * (idx + 1) / 16, function () {
          self.spiHalfEdge(p, idx);
        });
      })(i);
    }
    this.scheduleEvent(start + frameMs, function () { self.finishSpiTransfer(); });
  };
  VM.prototype.serviceSpi = function* () {
    if (this.inIsr) return;
    var s = this.sfr;
    if (!(s.SPSTAT & 0x80)) return;
    var f = this.isr[this.core.spi.vec], ie2 = s.IE2 || 0;
    if ((s.IE & 0x80) && (ie2 & 0x02) && f) {
      this.inIsr = true;
      try { yield* this.callFunction(f.name, [], this.line); }
      finally { this.inIsr = false; }
    }
  };

  /* ---------------- STC15 / STC12 ADC ----------------
     ADC_CONTR：B7 POWER / B6 SPEED1 / B5 SPEED0 / B4 FLAG / B3 START / B2..0 CHS。
     写 START=1 后，下一个语句节拍完成一次转换：按 ADRJ 把 10 位结果
     分装进 ADC_RES / ADC_RESL，置 FLAG、清 START；开了 EADC+EA 就转中断 5。
     ADRJ 的位置随芯片不同：STC15 在 CLK_DIV.5，STC12 在 AUXR1.2。
     转换时间没有按 SPEED 精确建模——教学代码都是轮询 FLAG 或等中断。
  ------------------------------------------------------------------ */
  /* 某一路 ADC 当前该出什么码值：普通通道取滑杆电压，内部基准通道
     （STC8 的 15）按 REFV/Vcc 折算，滑杆对它无效。 */
  VM.prototype.adcRawOf = function (ch) {
    var cfg = this.core.adc;
    if (!cfg) return 0;
    var bits = cfg.bits || 10;
    var maxRaw = (1 << bits) - 1;
    var idx = (ch | 0) & (cfg.chMask || 0x07);
    var raw;
    if (cfg.internalRefCh != null && idx === cfg.internalRefCh) {
      var mv = cfg.internalRefMillivolt || 1344;
      var vref = cfg.vrefMillivolt || 5000;
      raw = Math.round(mv * maxRaw / vref);
    } else {
      raw = 0;
      if (this.hw && this.hw.adcRead) raw = this.hw.adcRead(idx) | 0;
    }
    if (!(raw >= 0)) raw = 0;
    if (raw > maxRaw) raw = maxRaw;
    return raw;
  };
  VM.prototype.serviceAdc = function* () {
    var s = this.sfr, cfg = this.core.adc || {};
    var powerBit = cfg.powerBit || 0x80;
    var startBit = cfg.startBit || 0x08;
    var flagBit = cfg.flagBit || 0x10;
    var chMask = cfg.chMask || 0x07;
    var bits = cfg.bits || 10;
    if (!(s.ADC_CONTR & powerBit)) { this.adc.pending = false; return; }
    if (!(s.ADC_CONTR & startBit)) { this.adc.pending = false; return; }
    if (!this.adc.pending) { this.adc.pending = true; return; }
    var ch = s.ADC_CONTR & chMask;
    if (cfg.asfReg && !(s[cfg.asfReg] & (1 << ch)) && !this.adc.hinted[ch]) {
      this.adc.hinted[ch] = true;
      this.log('ADC 通道 ' + ch + ' 没在 ' + cfg.asfReg + ' 里打开模拟功能（' + cfg.asfReg + '=0x'
        + (s[cfg.asfReg] & 0xFF).toString(16).toUpperCase() + '），仍按该引脚电压转换');
    }
    var raw = this.adcRawOf(ch);
    if (cfg.internalRefCh != null && ch === cfg.internalRefCh && !this.adc.refHinted) {
      this.adc.refHinted = true;
      this.log('ADC 通道 ' + ch + ' 是片内 ' + ((cfg.internalRefMillivolt || 1344) / 1000).toFixed(3)
        + ' V 基准，按 Vcc ' + ((cfg.vrefMillivolt || 5000) / 1000).toFixed(2)
        + ' V 换算成 ' + raw + '，滑杆对它无效');
    }
    var rightAlign = cfg.alignReg
      ? !!(s[cfg.alignReg] & cfg.alignBit)
      : (cfg.adrjReg
        ? !!(s[cfg.adrjReg] & cfg.adrjBit)
        : !!(s.CLK_DIV & 0x20));
    if (bits === 12) {
      if (rightAlign) {                  /* RESFMT=1：RES 存高 4 位，RESL 存低 8 位 */
        s.ADC_RES = (raw >> 8) & 0x0F;
        s.ADC_RESL = raw & 0xFF;
      } else {                           /* RESFMT=0：RES 存高 8 位，RESL 高 4 位存低 4 位 */
        s.ADC_RES = (raw >> 4) & 0xFF;
        s.ADC_RESL = ((raw & 0x0F) << 4);
      }
    } else if (rightAlign) {             /* 10 位：RES 存高 2 位，RESL 存低 8 位 */
      s.ADC_RES = (raw >> 8) & 0x03;
      s.ADC_RESL = raw & 0xFF;
    } else {                             /* 10 位：RES 存高 8 位，RESL 存低 2 位 */
      s.ADC_RES = (raw >> 2) & 0xFF;
      s.ADC_RESL = raw & 0x03;
    }
    s.ADC_CONTR = (s.ADC_CONTR & ~startBit) | flagBit;
    this.adc.pending = false;
    var f = this.isr[cfg.vec || 5], ie = s.IE;
    if ((ie & 0x80) && (ie & 0x20) && f && !this.inIsr) {
      this.inIsr = true;
      try { yield* this.callFunction(f.name, [], this.line); }
      finally { this.inIsr = false; }
    }
  };

  /* ---------------- STC15 / STC12 PCA / CCP ----------------
     STC15 8 位 PWM：CCAPMn 的 ECOM+PWM 置位后，CCPn 引脚输出占空比
     PCA_PWMn.EBS 选 8/7/6 位 PWM，EPCnH/EPCnL 与 CCAPnH/CCAPnL 拼成
     9 位比较值；8 位模式在 CL 从 FF 回 00 时重装，7/6 位分别在 128/64
     计数回绕时重装。STC12 没有 EBS，固定为 9 位比较（EPCnL:CCAPnL），
     计数器仍按 256 个 PCA 时钟回绕。高速输出（ECOM+MAT+TOG）配合中断
     改写比较值，就是 9~16 位软件 PWM 的硬件基础。
     16 位捕获：CAPP/CAPN 选上升/下降沿，边沿到来时把 CH:CL 锁存到
     CCAPnH:CCAPnL，并置 CCFn。
     16 位比较/软件定时器：ECOM+MAT 时，CH:CL 与 CCAPnH:CCAPnL 相等
     置 CCFn；TOG=1 时同时翻转 CCPn 引脚。
     CCF0~2 由 CCAPMn.ECCF 允许，CF 由 CMOD.ECF 允许，共用中断 7。
  ------------------------------------------------------------------ */
  VM.prototype.pcaPins = function () {
    if (!this.core.pca) return null;
    var reg = this.sfr[this.core.pca.switchReg || 'P_SW1'] || 0;
    var shift = this.core.pca.switchShift != null ? this.core.pca.switchShift : 4;
    var group = (reg & this.core.pca.switchMask) >> shift;
    if (!this.core.pca.groups[group]) return null;   /* 真芯片上 11 是无效组合 */
    return this.core.pca.groups[group].pins;
  };
  VM.prototype.pcaPin = function (i) {
    var pins = this.pcaPins();
    return pins ? pins[i] : null;
  };
  VM.prototype.pcaEciPin = function () {
    if (!this.core.pca) return null;
    var reg = this.sfr[this.core.pca.switchReg || 'P_SW1'] || 0;
    var shift = this.core.pca.switchShift != null ? this.core.pca.switchShift : 4;
    var group = (reg & this.core.pca.switchMask) >> shift;
    var g = this.core.pca.groups[group];
    return g ? g.eci : null;
  };
  /* 板级信号源：在选定的 CCP 引脚上注入方波。
     和按键不同，方波按虚拟时间精确翻转，因此捕获到的是边沿时刻的
     CH:CL，而不是下一次 servicePca 才读到的滞后值。 */
  VM.prototype.setPcaSignal = function (opt) {
    if (!this.core.pca || !this.pca) return false;
    opt = opt || {};
    var p = this.pca, sig = p.signal;
    var channel = opt.channel != null ? (opt.channel | 0) : sig.channel;
    if (channel < 0) channel = 0;
    if (channel >= this.core.pca.modules.length) channel = this.core.pca.modules.length - 1;
    var hz = opt.hz != null ? +opt.hz : sig.hz;
    if (!isFinite(hz) || hz <= 0) hz = 100;
    var wasOn = sig.on;
    var changed = !wasOn || channel !== sig.channel || hz !== sig.hz;
    sig.channel = channel;
    sig.hz = hz;
    sig.on = !!opt.on;
    if (!sig.on) {
      if (wasOn) sig.gen = (sig.gen || 0) + 1;
      sig.next = Infinity;
      return true;
    }
    if (changed) {
      sig.gen = (sig.gen || 0) + 1;
      if (!wasOn) {
        sig.level = 0;
        sig.edges = 0;
      }
      sig.next = this.vtime + 1000 / (2 * hz);
      this.schedulePcaSignal();
    }
    return true;
  };
  VM.prototype.schedulePcaSignal = function () {
    var p = this.pca, sig = p.signal;
    if (!sig || !sig.on) return;
    var at = sig.next, gen = sig.gen, self = this;
    this.scheduleEvent(at, function () {
      if (self.pca.signal.gen !== gen) return;
      self.pcaSignalEdge(at);
    });
  };
  /* 边沿时刻的计数值：不推进 p.last/p.frac，只按已累计的小数部分
     估算，保证 servicePca 之后仍会从原位置继续计数。 */
  VM.prototype.pcaCountAt = function (t) {
    var s = this.sfr, p = this.pca;
    var dt = t - p.last;
    if (dt < 0) dt = 0;
    var hz = this.pcaClockHz ? this.pcaClockHz() : 0;
    if (!(hz > 0)) return ((s.CH & 0xFF) << 8) | (s.CL & 0xFF);
    var ticks = Math.floor(p.frac + dt * hz / 1000);
    return ((((s.CH & 0xFF) << 8) | (s.CL & 0xFF)) + ticks) & 0xFFFF;
  };
  VM.prototype.pcaSignalEdge = function (t) {
    var p = this.pca, sig = p && p.signal;
    if (!sig || !sig.on) return;
    sig.level = sig.level ? 0 : 1;
    sig.edges++;
    var pin = this.pcaPin(sig.channel);
    var m = /^P([0-5])\.([0-7])$/.exec(String(pin || ''));
    if (m) {
      this.setInputBit('P' + m[1], +m[2], sig.level, this.pcaCountAt(t));
    }
    var half = 1000 / (2 * sig.hz);
    sig.next = t + half;
    this.schedulePcaSignal();
  };
  VM.prototype.pcaSignalInfo = function () {
    if (!this.core.pca || !this.pca) return null;
    var sig = this.pca.signal;
    return {
      on: !!sig.on,
      hz: sig.hz,
      channel: sig.channel,
      pin: this.pcaPin(sig.channel),
      level: sig.level,
      edges: sig.edges
    };
  };
  /* ECI 外部时钟：每个上升沿让 PCA 计数器加 1。这里只把待处理的计数
     记进 p.frac，由下一步 servicePca 统一做比较/重装/中断，避免在
     端口写入路径里直接递归进 ISR。 */
  VM.prototype.notePcaEci = function (pn, old, nv) {
    if (!this.core.pca || !this.core.pca.eciClock) return;
    var eci = this.pcaEciPin();
    if (!eci) return;
    var em = /^P([0-5])\.([0-7])$/.exec(String(eci));
    if (!em || ('P' + em[1]) !== pn) return;
    if (((this.sfr.CMOD >> 1) & 0x07) !== 3) return;
    if (!(this.sfr.CCON & 0x40)) return;              /* CR=0：PCA 停 */
    var bit = +em[2];
    if (((old >> bit) & 1) || !((nv >> bit) & 1)) return;  /* 只认上升沿 */
    this.pca.frac += 1;
    var now = this.vtime;
    if (this.pca.eciLast != null && now > this.pca.eciLast) {
      var inst = 1000 / (now - this.pca.eciLast);
      this.pca.eciHz = this.pca.eciHz ? this.pca.eciHz * 0.6 + inst * 0.4 : inst;
    }
    this.pca.eciLast = now;
  };
  VM.prototype.notePcaEdge = function (port, old, nv, captureValue) {
    if (!this.core.pca) return;
    var pins = this.pcaPins();
    if (!pins) return;
    var pn = String(port);
    if (pn.charAt(0) !== 'P') pn = 'P' + pn;
    this.notePcaEci(pn, old, nv);
    if (!(this.sfr.CCON & 0x40)) return;              /* CR=0：捕获不锁存 */
    for (var i = 0; i < this.core.pca.modules.length; i++) {
      var bit = -1;
      for (var b = 0; b < 8; b++) {
        if (pins[i] === pn + '.' + b) { bit = b; break; }
      }
      if (bit < 0) continue;
      var m = this.core.pca.modules[i];
      var mode = this.sfr[m.mode] || 0;
      var fall = ((old >> bit) & 1) && !((nv >> bit) & 1);
      var rise = !((old >> bit) & 1) && ((nv >> bit) & 1);
      if ((fall && (mode & 0x10)) || (rise && (mode & 0x20))) {
        var cap = captureValue != null ? (captureValue & 0xFFFF)
          : (((this.sfr.CH & 0xFF) << 8) | (this.sfr.CL & 0xFF));
        this.sfr[m.l] = cap & 0xFF;
        this.sfr[m.h] = (cap >> 8) & 0xFF;
        this.sfr.CCON |= (1 << i);                /* CCF0~2 */
      }
    }
  };
  VM.prototype.togglePcaPin = function (i, cmp) {
    var pin = this.pcaPin(i);
    var m = /^P([0-5])\.([0-7])$/.exec(String(pin || ''));
    if (!m) return;
    var port = 'P' + m[1], bit = +m[2], old = this.portValue(port);
    var nv = old ^ (1 << bit);
    this.setPortValue(port, nv);
    /* 记录软件 PWM 的边沿：中断里改写 CCAPnH:CCAPnL 后，
       同一个电平的两次边沿能反推出真实周期和占空比。
       cmp 用触发这次翻转的比较值；固定比较值的普通 TOG
       两次边沿相同，测不出周期，仍由快照回退到寄存器值。 */
    if (cmp !== undefined && this.pca && this.pca.edges) {
      var es = this.pca.edges[i] || (this.pca.edges[i] = []);
      es.push({ cmp: cmp & 0xFFFF, level: (nv >> bit) & 1 });
      if (es.length > 64) es.shift();
    }
    if (this.hw) {
      if (this.hw.onBitWrite) this.hw.onBitWrite(port, bit, (nv >> bit) & 1, this);
      if (this.hw.onPortWrite) this.hw.onPortWrite(port, old, nv, this);
    }
    this.notePcaEdge(port, old, nv);
    this.noteSpiCs();
  };
  /* 判断 16 位比较值是否落在 (from, to] 这个计数区间里；区间可跨 0xFFFF 回绕。 */
  VM.prototype.pcaMatchInRange = function (from, to, cmp) {
    if (to <= from) return false;
    if (to - from >= 65536) return true;
    var a = (from + 1) & 0xFFFF, b = to & 0xFFFF;
    return a <= b ? (cmp >= a && cmp <= b) : (cmp >= a || cmp <= b);
  };
  VM.prototype.servicePcaInterrupt = function* () {
    var s = this.sfr, core = this.core, f = this.isr[core.pca.vec];
    if (!f || this.inIsr || !(s.IE & 0x80)) return;
    var source = !!(s.CCON & 0x80) && !!(s.CMOD & 0x01);
    for (var i = 0; i < core.pca.modules.length; i++) {
      var m = core.pca.modules[i];
      if ((s.CCON & (1 << i)) && (s[m.mode] & 0x01)) source = true;
    }
    if (!source) return;
    this.inIsr = true;
    try { yield* this.callFunction(f.name, [], this.line); }
    finally { this.inIsr = false; }
  };
  /* PCA 时钟：CMOD.CPS 选择 SYSclk/12、/2、/1、T0、ECI、/4、/6、/8。
     STC12 的 CPS 映射与 STC15 不同（010=T0 溢出，011=ECI，100=SYSclk/1），
     所以分频表由芯片描述表提供；T0 溢出按 T0 当前方式/初值算溢出率，
     ECI 外部时钟由引脚上升沿计数、频率按边沿间隔估算。 */
  VM.prototype.pcaT0ClockHz = function () {
    var s = this.sfr;
    if (!(s.TCON & 0x10)) return 0;              /* TR0=0，T0 不计数 */
    if (s.TMOD & 0x04) return 0;                 /* C/T0=1：外部脉冲计数，速率未知 */
    var mode = this.timerMode('T0');
    var span = mode === 3 ? 256 : this.timerSpan('T0');
    var reload;
    if (mode === 2) reload = s.TH0 & 0xFF;
    else if (mode === 3) reload = s.TL0 & 0xFF;  /* T0 方式 3：TL0 是 T0，TH0 是 T1 */
    else if (mode === 0) reload = (((s.TH0 & 0xFF) << 5) | (s.TL0 & 0x1F)) & 0x1FFF;
    else reload = (((s.TH0 & 0xFF) << 8) | (s.TL0 & 0xFF)) & 0xFFFF;
    var counts = span - (reload % span);
    if (counts <= 0) counts = span;
    return this.timerCountsPerUs('T0') * 1e6 / counts;
  };
  VM.prototype.pcaClockHz = function () {
    if (!this.core.pca) return 0;
    var cps = (this.sfr.CMOD >> 1) & 0x07;
    if (cps === 2 && this.core.pca.t0Clock) return this.pcaT0ClockHz();
    if (cps === 3 && this.core.pca.eciClock) return 0;   /* ECI 外部时钟，按边沿计数 */
    var divs = this.core.pca.clockDivs || [12, 2, 1, 12, 12, 4, 6, 8];
    var div = divs[cps] || 12;
    return this.core.clockHz / div;
  };
  VM.prototype.pcaPwmInfo = function (i) {
    var s = this.sfr, m = this.core.pca.modules[i], aux = s[m.aux] || 0;
    if (this.core.pca.fixedPwmBits === 9) {
      /* STC12 的 PCA_PWMn 只有 EPCnH/EPCnL，没有 STC15 的 EBS1:EBS0。
         9 位比较值 = {EPCnL, CCAPnL[7:0]}，与 8 位 CL 比较：
         CL < 比较值输出低，否则输出高；比较值 0x100 为常低、0 为常高。
         计数器仍在 256 个 PCA 时钟后回绕，所以频率还是 PCA 时钟 / 256。 */
      var cmp9 = ((aux & 0x01) << 8) | (s[m.l] & 0xFF);
      var duty9 = (256 - Math.min(cmp9, 256)) / 256;
      return {
        bits: 9, period: 256, mask: 255, cmp: cmp9,
        duty: duty9, reload: (aux & 0x02) >> 1
      };
    }
    var sel = (aux >> 6) & 0x03;
    var bits = sel === 1 ? 7 : (sel === 2 ? 6 : 8);
    if (sel === 3 && this.core.pca.pwm10Bit) bits = 10;
    var period = 1 << bits;
    var mask = period - 1;
    var cmp;
    if (bits === 10) {
      /* 10 位比较值 = {EPCnL, XCCAPnL[1:0], CCAPnL[7:0]}。 */
      cmp = ((aux & 0x01) << 10) | (((aux >> 2) & 0x03) << 8) | (s[m.l] & 0xFF);
    } else {
      cmp = ((aux & 0x01) << bits) | (s[m.l] & mask);
    }
    var duty = (period - Math.min(cmp, period)) / period;
    if (duty < 0) duty = 0;
    if (duty > 1) duty = 1;
    return {
      bits: bits,
      period: period,
      mask: mask,
      cmp: cmp,
      duty: duty,
      reload: (aux & 0x02) >> 1
    };
  };
  VM.prototype.pcaPwmReload = function (i) {
    var s = this.sfr, m = this.core.pca.modules[i], aux = s[m.aux] || 0;
    var info = this.pcaPwmInfo(i);
    if (info.bits === 10) {
      /* 10 位重装把 XCCAPnH 与 EPCnH 一并复制到比较侧。 */
      s[m.l] = s[m.h] & 0xFF;
      s[m.aux] = (aux & ~0x0D) | ((aux & 0x02) >> 1) | ((aux & 0x30) >> 2);
    } else {
      s[m.l] = s[m.h] & info.mask;
      s[m.aux] = (aux & ~0x01) | ((aux & 0x02) >> 1);
    }
  };
  /* 硬件 PWM 的输出电平：CL 的低 bits 位小于比较值输出低、否则输出高，
     比较值等于周期时恒低（0%），等于 0 时恒高（100%）。 */
  VM.prototype.pcaPwmLevel = function (i) {
    var info = this.pcaPwmInfo(i);
    if (!info) return 1;
    if (info.cmp >= info.period) return 0;
    var cnt = ((this.sfr.CH & 0xFF) << 8) | (this.sfr.CL & 0xFF);
    return (cnt & info.mask) >= info.cmp ? 1 : 0;
  };
  /* 把算出来的电平写回 CCPn：只在变化时动端口，避免每个节拍都刷板级回调。 */
  VM.prototype.drivePcaPwmPin = function (i) {
    var pin = this.pcaPin(i);
    var m = /^P([0-5])\.([0-7])$/.exec(String(pin || ''));
    if (!m) return;
    var port = 'P' + m[1], bit = +m[2], old = this.portValue(port);
    var level = this.pcaPwmLevel(i);
    if (((old >> bit) & 1) === level) return;
    var nv = level ? (old | (1 << bit)) : (old & ~(1 << bit));
    this.setPortValue(port, nv);
    if (this.hw) {
      if (this.hw.onBitWrite) this.hw.onBitWrite(port, bit, level, this);
      if (this.hw.onPortWrite) this.hw.onPortWrite(port, old, nv, this);
    }
    this.notePcaEdge(port, old, nv);
    this.noteSpiCs();
  };
  VM.prototype.servicePca = function* () {
    var s = this.sfr, core = this.core, p = this.pca;
    var running = !!(s.CCON & 0x40);
    if (!running) {
      p.last = this.vtime; p.frac = 0;
      p.edges = [];
      this.notifyPwm(false);
      yield* this.servicePcaInterrupt();
      return;
    }
    var dt = this.vtime - p.last;
    if (dt < 0) dt = 0;
    p.last = this.vtime;
    var cps = (s.CMOD >> 1) & 0x07;
    var fb = this.core.pca.fallback;
    if (fb && fb[cps] && !p.hinted) {
      p.hinted = true;
      this.log('PCA 时钟源 ' + fb[cps] + ' 还没建模，暂按 SYSclk/12 计算');
    }
    var hz = this.pcaClockHz();
    if (cps === 2 && core.pca.t0Clock && !(hz > 0) && !p.t0Hinted) {
      p.t0Hinted = true;
      this.log('PCA 选了 T0 溢出作时钟，但 T0 没在运行（或 C/T0=1），PCA 暂停');
    }
    p.frac += dt * hz / 1000;
    var ticks = Math.floor(p.frac);
    if (ticks <= 0) {
      yield* this.servicePcaInterrupt();
      return;
    }
    p.frac -= ticks;
    var total = ((s.CH & 0xFF) << 8) | (s.CL & 0xFF);
    var next = total + ticks;
    if (Math.floor(next / 65536) > Math.floor(total / 65536)) s.CCON |= 0x80;  /* CF */
    s.CL = next & 0xFF;
    s.CH = (next >> 8) & 0xFF;

    /* 16 位比较/软件定时器：命中区间就置 CCFn，TOG=1 时翻转引脚 */
    for (var mi = 0; mi < core.pca.modules.length; mi++) {
      var mm = core.pca.modules[mi];
      var mode = s[mm.mode] || 0;
      var isSoft = (mode & 0x4C) === 0x4C && !(mode & 0x02);
      if (!isSoft && p.edges[mi] && p.edges[mi].length) p.edges[mi] = [];
      if ((mode & 0x48) !== 0x48 || (mode & 0x02)) continue;
      var cmp = ((s[mm.h] & 0xFF) << 8) | (s[mm.l] & 0xFF);
      if (!this.pcaMatchInRange(total, next, cmp)) continue;
      s.CCON |= (1 << mi);
      if (mode & 0x04) this.togglePcaPin(mi, cmp);     /* TOG：高速输出 */
    }
    /* PWM 重装：8 位看 256 回绕，7 位看 128，6 位看 64；
       捕获/比较值是完整 16 位，不能被重装破坏。
       每个节拍再按新的计数把 CCPn 拉到该有的电平——这一步和真芯片一样
       由硬件自己完成，不需要中断里写引脚。 */
    for (var wi = 0; wi < core.pca.modules.length; wi++) {
      var wm = core.pca.modules[wi];
      if ((s[wm.mode] & 0x42) !== 0x42) continue;
      var info = this.pcaPwmInfo(wi);
      if (Math.floor(next / info.period) !== Math.floor(total / info.period)) {
        this.pcaPwmReload(wi);
      }
      this.drivePcaPwmPin(wi);
    }
    this.notifyPwm(true, (cps === 3 && core.pca.eciClock) ? (p.eciHz || 0) : hz);
    yield* this.servicePcaInterrupt();
  };

  /* 把每个模块的 PWM 状态同步给板子；只在开关/占空比/频率/引脚变化时回调 */
  VM.prototype.notifyPwm = function (running, hz) {
    var core = this.core, s = this.sfr, p = this.pca;
    if (!core.pca) return;
    var pins = this.pcaPins();
    for (var i = 0; i < core.pca.modules.length; i++) {
      var m = core.pca.modules[i];
      var pin = pins ? pins[i] : null;
      var on = !!running && !!pin && (s[m.mode] & 0x42) === 0x42;
      var info = this.pcaPwmInfo(i);
      var duty = info.duty;
      var freq = on && hz ? hz / info.period : 0;
      var prev = p.mods[i];
      if (prev && prev.on === on && Math.abs(prev.duty - duty) < 1e-9
        && Math.abs(prev.hz - freq) < 0.5 && prev.pin === pin
        && prev.bits === info.bits) continue;
      p.mods[i] = { on: on, duty: duty, hz: freq, pin: pin, bits: info.bits };
      if (this.hw && this.hw.setPwm) this.hw.setPwm(i, on, duty, freq, pin, info.bits);
    }
  };

  /* 给板级界面用的 PCA 快照：捕获/比较/PWM 三种模式与当前值。 */
  VM.prototype.pcaSnapshot = function () {
    var s = this.sfr, out = [];
    if (!this.core.pca) return out;
    for (var i = 0; i < this.core.pca.modules.length; i++) {
      var m = this.core.pca.modules[i];
      var mode = s[m.mode] || 0;
      var pwm = (mode & 0x42) === 0x42;
      var capture = !pwm && !!(mode & 0x30);
      var compare = !pwm && (mode & 0x48) === 0x48;
      var info = pwm ? this.pcaPwmInfo(i) : null;
      out.push({
        pin: this.pcaPin(i),
        mode: mode,
        pwm: pwm,
        capture: capture,
        compare: compare,
        bits: info ? info.bits : 0,
        period: info ? info.period : 0,
        cmp: info ? info.cmp : 0,
        duty: info ? info.duty : 0,
        tog: !pwm && !!(mode & 0x04),
        value: pwm ? (s[m.h] & 0xFF)
          : (((s[m.h] & 0xFF) << 8) | (s[m.l] & 0xFF)),
        ccf: !!(s.CCON & (1 << i))
      });
    }
    return out;
  };
  /* 16 位软件 PWM：PCA 高速输出（ECOM+MAT+TOG）每命中一次翻转一次引脚；
     中断里改 CCAPnH:CCAPnL 就能改周期/占空比，精度 9~16 位。
     这里给板级卡片一个只读快照，不假装它是硬件 PWM 寄存器。 */
  VM.prototype.softwarePwmSnapshot = function () {
    if (!this.core.pca) return null;
    for (var i = 0; i < this.core.pca.modules.length; i++) {
      var m = this.core.pca.modules[i];
      var mode = this.sfr[m.mode] || 0;
      var active = (mode & 0x4C) === 0x4C && !(mode & 0x02);
      if (!active) continue;
      var fallback = ((this.sfr[m.h] & 0xFF) << 8) | (this.sfr[m.l] & 0xFF);
      var period = fallback, duty = null, measured = false;
      var es = (this.pca.edges && this.pca.edges[i]) || [];
      /* 同一电平的两次边沿之间就是一个完整 PWM 周期；中间再找一次
         高电平持续时间，得到占空比。固定比较值的普通 TOG 两次边沿
         的 cmp 相同，测不出周期，继续回退到寄存器里的比较值。 */
      for (var k = es.length - 1; k >= 1 && !measured; k--) {
        for (var j = k - 1; j >= 0; j--) {
          if (es[j].level !== es[k].level) continue;
          var span = (es[k].cmp - es[j].cmp) & 0xFFFF;
          if (!span) break;
          var high = 0;
          for (var q = j; q < k; q++) {
            if (es[q].level === 1 && es[q + 1] && es[q + 1].level === 0) {
              high = (es[q + 1].cmp - es[q].cmp) & 0xFFFF;
            }
          }
          if (high > 0 && high <= span) {
            period = span;
            duty = high / span;
            measured = true;
          }
          break;
        }
      }
      return {
        channel: i,
        name: m.name,
        pin: this.pcaPin(i),
        period: period,
        hz: period > 0 ? this.pcaClockHz() / 2 / period : 0,
        duty: duty,
        measured: measured,
        edgeCount: es.length,
        on: !!(this.sfr.CCON & 0x40)
      };
    }
    return null;
  };

  /* ---------------- 串口：按波特率逐位发送 ----------------
     写 SBUF 只启动一帧：起始位 0、8/9 个数据位、停止位 1。
     TI 在停止位结束才置 1，所以 “SBUF = x; while (TI == 0); TI = 0;”
     会真的等一帧；示波器的 U1 泳道同时记录每个位的电平变化。
  ------------------------------------------------------------------ */
  VM.prototype.uart1ModeNow = function () {
    return this.core.uart1Fe ? this.uart1Mode : ((this.sfr.SCON >> 6) & 3);
  };
  VM.prototype.uartBitMs = function (baud) {
    if (!(baud > 0) || !isFinite(baud)) return 0;
    return 1000 / baud;
  };
  /* 只记电平真正变化的点，避免数据位连续为 1/0 时塞满重复记录。 */
  VM.prototype.traceUartLevel = function (unit, level) {
    var lv = level ? 1 : 0;
    if (this.uartLevel[unit] === lv) return;
    this.uartLevel[unit] = lv;
    if (this.hw && this.hw.uartTrace) this.hw.uartTrace(unit, lv, this.vtime);
  };
  VM.prototype.scheduleUartLevel = function (unit, level, t) {
    var self = this;
    if (t <= this.vtime + 1e-9) { this.traceUartLevel(unit, level); return; }
    this.scheduleEvent(t, function () { self.traceUartLevel(unit, level); });
  };
  /* mode0：8 位同步移位，没有起始/停止位；mode1：起始+8 数据+停止；
     mode9：起始+8 数据+第 9 位+停止。done 在整帧结束的同一时刻执行。 */
  VM.prototype.scheduleUartFrame = function (unit, byte, bit8, mode9, mode0, bitMs, done) {
    var b = byte & 0xFF, t0 = this.vtime, i, bits;
    if (mode0) {
      bits = 8;
      for (i = 0; i < 8; i++) this.scheduleUartLevel(unit, (b >> i) & 1, t0 + i * bitMs);
      this.scheduleUartLevel(unit, 1, t0 + 8 * bitMs);
    } else {
      bits = mode9 ? 11 : 10;
      this.traceUartLevel(unit, 0);                       /* 起始位 */
      for (i = 0; i < 8; i++) this.scheduleUartLevel(unit, (b >> i) & 1, t0 + (i + 1) * bitMs);
      if (mode9) this.scheduleUartLevel(unit, bit8 ? 1 : 0, t0 + 9 * bitMs);
      this.scheduleUartLevel(unit, 1, t0 + (bits - 1) * bitMs);
    }
    this.scheduleEvent(t0 + bits * bitMs, done);
  };
  VM.prototype.transmit = function (v) {
    var b = v & 0xFF, self = this;
    this.sfr.SBUF = b;
    this.sfr.SCON &= ~0x02;       /* 写 SBUF 启动发送，TI 先清零 */
    var mode = this.uart1ModeNow();
    var mode0 = mode === 0;
    var mode9 = mode === 2 || mode === 3;
    var bitMs = this.uartBitMs(this.serialBaud());
    var finish = function () {
      self.serial += String.fromCharCode(b);
      if (self.serial.length > 20000) self.serial = self.serial.slice(-20000);
      self.serialDirty = true;
      self.sfr.SCON |= 0x02;       /* 停止位结束，TI = 1 */
    };
    if (bitMs > 0) this.scheduleUartFrame('U1', b, 0, mode9, mode0, bitMs, finish);
    else {
      this.traceUartLevel('U1', 1);
      finish();
    }
  };

  VM.prototype.writeBitAlias = function (name, val) {
    var ba = this.core.bitAlias[name];
    if (!ba) throw new VmError('位名 “' + name + '” 不属于当前芯片', this.line);
    /* SPSTAT 的 SPIF/WCOL 写 1 才是清零，ss 位赋值不能按普通位处理 */
    if (name === 'SPIF' || name === 'WCOL') {
      if (val) this.sfr.SPSTAT = (this.sfr.SPSTAT || 0) & ~(1 << ba[1]);
      return;
    }
    var oldB = this.sfr[ba[0]];
    this.sfr[ba[0]] = val ? (oldB | (1 << ba[1])) : (oldB & ~(1 << ba[1]));
    if (name === 'TR0') this.switchTimer('T0', !!val);
    else if (name === 'TR1') this.switchTimer('T1', !!val);
    else if (name === 'T2R') this.switchTimer('T2', !!val);
    else if (name === 'ET0' && val) this.armT0Mode3Nmi();
    else if (name === 'SM0' || name === 'SM1') {
      if (this.core.uart1Fe && !(this.sfr.PCON & 0x40)) {
        this.uart1Mode = (this.sfr.SCON >> 6) & 3;
      }
    } else if (name === 'SMOD0' && this.core.uart1Fe) {
      this.applySmod0(!!(this.sfr.PCON & 0x40), !!(oldB & 0x40));
    } else if (name === 'PCA_P4' || name === 'SPI_P4' || name === 'S2_P4') {
      this.afterPinSwitch();
    }
  };
  /* SMOD0 切换时 SCON.7 的含义会变：0 时是 SM0，1 时是 FE。
     打开 SMOD0 只把挂起的 FE 放出来，没有错误就清掉 FE；
     关闭 SMOD0 时按工作方式锁存恢复 SM0，不拿 FE 当 SM0。 */
  VM.prototype.applySmod0 = function (on, wasOn) {
    if (on) {
      if (!wasOn) {
        if (this.uart1FePending) {
          this.sfr.SCON |= 0x80;
          this.uart1FePending = false;
        } else {
          this.sfr.SCON &= 0x7F;
        }
      } else if (this.uart1FePending) {
        this.sfr.SCON |= 0x80;
        this.uart1FePending = false;
      }
    } else {
      this.sfr.SCON = (this.sfr.SCON & 0x7F) | ((this.uart1Mode & 2) ? 0x80 : 0);
    }
  };
  VM.prototype.writeSfr = function (name, val) {
    /* 增强型 PWM 的四个普通 SFR：PWMCFG/PWMIF/PWMFDCR 的标志位写 1 清零，
       PWMCR.ENPWM 同时是“启动计数”开关，关掉再从 0 开始。 */
    if (this.pwm && this.core.pwm) {
      if (name === 'PWMIF') {
        this.sfr.PWMIF = (this.sfr.PWMIF || 0) & ~val;
        return;
      }
      if (name === 'PWMCFG') {
        var cfg = this.sfr.PWMCFG || 0;
        cfg = (cfg & ~(val & 0x80)) | (val & 0x40);
        this.sfr.PWMCFG = cfg & 0xC0;
        return;
      }
      if (name === 'PWMFDCR') {
        var fd = this.sfr.PWMFDCR || 0;
        this.sfr.PWMFDCR = ((fd & ~(val & 0x01)) | (val & 0xFE)) & 0xFF;
        return;
      }
      if (name === 'PWMCR') {
        this.sfr.PWMCR = val & 0xC0;
        if ((val & 0x80) && !this.pwm.enabled) {
          this.pwm.enabled = true;
          this.pwm.counter = 0;
          this.pwm.acc = 0;
          this.pwm.last = this.vtime;
          for (var i = 0; i < 8; i++) {
            var ch = this.pwm.ch[i];
            if (!(ch.cr & 0x80)) continue;
            ch.level = (ch.cr & 0x40) ? 1 : 0;
            this.pwmDrive(i);
          }
        } else if (!(val & 0x80)) {
          this.pwm.enabled = false;
          this.pwm.acc = 0;
        }
        return;
      }
    }
    /* 硬件 I2C 主机：写 I2CMSCR 低 3 位就是发一条命令，硬件执行完置 MSIF */
    if (this.i2c && this.core.i2c && name === this.core.i2c.mscr) { this.i2cCommand(val); return; }
    /* 喂狗：写 CLR_WDT=1 清计数，硬件随后自动清这一位 */
    if (name === 'WDT_CONTR' && this.core.wdt) {
      var wc = this.core.wdt;
      if (val & wc.clrBit) {
        this.wdt.count = 0;
        val = val & ~wc.clrBit;
      }
    }
    /* IAP 触发寄存器：必须按 5AH → A5H 顺序写，中间任何其他写都会取消这次操作 */
    if (name === 'IAP_TRIG') { this.iapTrigger(val); return; }
    /* IAP_CONTR.SWRST=1：软件复位，和看门狗复位同一条路径 */
    if (name === 'IAP_CONTR' && (val & 0x20)) {
      this.sfr.IAP_CONTR = val & ~0x20;
      this.resetBy = 'software';
      this.log('IAP_CONTR.SWRST=1：软件复位，程序从 main 重新开始。');
      this.done = true;
      return;
    }
    /* SPSTAT 的 SPIF/WCOL 是写 1 清零，不能像普通字节那样直接覆盖 */
    if (name === 'SPSTAT') {
      var oldStat = this.sfr.SPSTAT || 0;
      this.sfr.SPSTAT = oldStat & ~(val & 0xC0) & 0xFF;
      return;
    }
    var prev = this.sfr[name];
    this.sfr[name] = val & 0xFF;
    /* STC8 T0 模式 3：整字节写 IE 打开 ET0 也要锁存 NMI。 */
    if (name === 'IE' && (val & 0x02)) this.armT0Mode3Nmi();
    /* UART1 的 SM0/FE 共用 SCON.7：整字节写 SCON 视为重新配置工作方式；
       SMOD0=1 时硬件只置 FE 位，不会走 writeSfr，所以不会把 mode 改掉。 */
    if (name === 'SCON' && this.core.uart1Fe) {
      this.uart1Mode = (val >> 6) & 3;
    } else if (name === 'PCON' && this.core.uart1Fe) {
      this.applySmod0(!!(val & 0x40), !!(prev & 0x40));
    }
    /* 改 SPI 控制/引脚组会把正在移位的字节作废，避免旧时钟域的 pending 卡住 */
    if (name === 'SPCTL' && this.spi) this.spi.pending = null;
    /* 直接写 TCON / TMOD 也要让定时器跟着动，否则 TR0=1 和 TCON=0x10 的行为不一致 */
    if (name === 'TCON') {
      this.switchTimer('T0', !!(val & 0x10));
      this.switchTimer('T1', !!(val & 0x40));
    } else if (name === 'TMOD') {
      /* 离开 T0 模式 3 就清掉 NMI 锁存；进入时若 ET0 已经是 1 则立即锁存。 */
      if (this.timerMode('T0') === 3) this.armT0Mode3Nmi();
      else this.t0Mode3Nmi = false;
      var t0 = this.timers.T0.on, t1 = this.timers.T1.on;
      this.switchTimer('T0', false); if (t0) this.switchTimer('T0', true);
      this.switchTimer('T1', false); if (t1) this.switchTimer('T1', true);
    } else if (name === 'AUXR' && this.timers.T2) {
      /* STC15 的 T2 没有 TR2 位，跑不跑看 AUXR.4 */
      this.switchTimer('T2', !!(val & 0x10));
    } else if (name === 'P_SW1' && this.core.spi && this.core.spi.switchMask) {
      this.afterPinSwitch();
      if (this.core.pca && (val & this.core.pca.switchMask) === this.core.pca.switchMask
        && !this.pca.groupWarned) {
        this.pca.groupWarned = true;
        this.log('P_SW1 选了 CCP 的 11 组合，真芯片上无效；请改成 00/01/10');
      }
    } else if (name === 'AUXR1' && ((val ^ prev) & 0x70)) {
      /* PCA_P4 / SPI_P4 / S2_P4 任一位变化都要重新认引脚组。 */
      this.afterPinSwitch();
    } else if (name === 'P_SW2' && this.core.cmp) {
      /* CMPO_S 换脚后，比较器输出要立刻跟到新的引脚上 */
      if (this.sfr.CMPCR1 & 0x02) {
        var cinv = (this.sfr.CMPCR2 & 0x80) ? 1 : 0;
        this.writeCmpOut(cinv ? ((this.sfr.CMPCR1 & 1) ? 0 : 1) : (this.sfr.CMPCR1 & 1));
      }
    } else if (/^P[4-7]$/.test(name)) {
      /* P4~P7 没有进 ports 表，写字节时补一次端口回调和边沿检查 */
      if (this.hw && this.hw.onPortWrite) this.hw.onPortWrite(name, prev, val & 0xFF, this);
      this.notePcaEdge(name, prev, val & 0xFF);
      this.noteSpiCs();
    }
  };

  /* 绝对地址落在扩展 SFR 区（0xFE80 起）时返回寄存器名，其余返回 null。 */
  VM.prototype.xsfrName = function (addr) {
    var tbl = this.core.xsfr;
    return tbl && Object.prototype.hasOwnProperty.call(tbl, addr) ? tbl[addr] : null;
  };
  VM.prototype.xdataRead = function (addr, line) {
    var pw = this.pwmReadAddr(addr);
    if (pw !== null && pw !== undefined) return pw;
    var nm = this.xsfrName(addr);
    if (nm) return this.getVar(nm, line);   /* 走寄存器语义，读 I2CRXD 才对 */
    var v = this.xdata.get(addr);
    return v === undefined ? 0 : v;
  };
  VM.prototype.xdataWrite = function (addr, val, line) {
    if (this.pwmWriteAddr(addr, val)) return;
    var nm = this.xsfrName(addr);
    /* 走 setVar 才会命中 writeSfr 里的命令触发、写 1 清零等特殊行为 */
    if (nm) { this.setVar(nm, val, line); return; }
    this.xdata.set(addr, val & 0xFF);
  };
  VM.prototype.refGet = function (ref) {
    /* 赋值表达式写完会回读一次目标用来取“存储后的值”。SPDAT 的回读不能走接收缓冲，
       否则 `SPDAT = x;` 每次都会悄悄吃掉上一字节的接收数据。 */
    if (ref.kind === 'var' && ref.name === 'SPDAT') return this.sfr.SPDAT;
    if (ref.kind === 'var') return this.getVar(ref.name, ref.line);
    if (ref.kind === 'xdata') return this.xdataRead(ref.addr, ref.line);
    if (ref.kind === 'union') return unionRead(ref.obj, ref.name);
    if (ref.kind === 'unionElem') {
      var ua = unionRead(ref.obj, ref.name);
      if (!Array.isArray(ua)) throw new VmError('联合体成员「' + ref.name + '」不是数组', ref.line);
      return ua[ref.idx];
    }
    if (ref.kind === 'member') {
      var mv = ref.obj[ref.name];
      var w = bitWidth(ref.field);
      if (w > 0) {
        var bv = (mv | 0) & bitMask(w);
        if (ref.field.type && !ref.field.type.unsigned && ref.field.type.base === 'int' && w < 16 && (bv & (1 << (w - 1)))) bv -= (1 << w);
        return bv;
      }
      return mv;
    }
    if (ref.kind === 'elem') {
      if (!ref.arr || ref.idx < 0 || ref.idx >= ref.arr.length) {
        throw new VmError('指针越界：数组只有 ' + (ref.arr ? ref.arr.length : 0)
          + ' 项，却按第 ' + ref.idx + ' 项取值', ref.line);
      }
      return ref.arr[ref.idx];
    }
    return ref.arr[ref.idx];
  };
  VM.prototype.refSet = function (ref, v) {
    if (ref.kind === 'var') this.setVar(ref.name, v, ref.line);
    else if (ref.kind === 'xdata') this.xdataWrite(ref.addr, v, ref.line);
    else if (ref.kind === 'union') unionWrite(ref.obj, ref.name, v);
    else if (ref.kind === 'unionElem') {
      var ua = unionRead(ref.obj, ref.name);
      if (!Array.isArray(ua)) throw new VmError('联合体成员「' + ref.name + '」不是数组', ref.line);
      if (ref.idx < 0 || ref.idx >= ua.length) {
        throw new VmError('联合体数组成员「' + ref.name + '」越界：下标 ' + ref.idx + '，长度 ' + ua.length, ref.line);
      }
      ua[ref.idx] = v;
      unionWrite(ref.obj, ref.name, ua);
    } else if (ref.kind === 'elem') {
      if (!ref.arr || ref.idx < 0 || ref.idx >= ref.arr.length) {
        throw new VmError('指针越界写：数组只有 ' + (ref.arr ? ref.arr.length : 0)
          + ' 项，却要写第 ' + ref.idx + ' 项', ref.line);
      }
      if (ref.arr.__rom) {
        throw new VmError('这是字符串常量，存在只读区（code），改不了；要改先拷进自己的数组：char buf[16]; strcpy(buf, "…");', ref.line);
      }
      ref.arr[ref.idx] = typeof v === 'number' ? v : 0;
    } else if (ref.kind === 'member') {
      var w = bitWidth(ref.field);
      if (w > 0) ref.obj[ref.name] = ((ref.obj[ref.name] | 0) & ~bitMask(w)) | ((v | 0) & bitMask(w));
      else ref.obj[ref.name] = v;
    } else ref.arr[ref.idx] = typeof v === 'number' ? v : 0;
  };
  /* 指针自增 / 加减偏移：只对 "指向数组元素" 的指针有意义，越界直接报错 */
  VM.prototype.ptrStep = function (p, d, line) {
    if (p.kind === 'xdata') {
      /* 绝对地址指针按字节走，0~0xFFFF 之外直接报错，不绕回 */
      var a = p.addr + (d | 0);
      if (a < 0 || a > 0xFFFF) {
        throw new VmError('绝对地址指针移出了 0x0000~0xFFFF（算出来是 ' + a + '）', line || this.line);
      }
      return { __ref: true, kind: 'xdata', addr: a, line: p.line };
    }
    if (p.kind !== 'elem') throw new VmError('只有指向数组元素或绝对地址的指针才能做加减', line || this.line);
    var i = p.idx + (d | 0);
    if (i < 0 || i >= p.arr.length) {
      throw new VmError('指针移出了数组范围（下标 ' + i + '，数组长度 ' + p.arr.length + '）', line || this.line);
    }
    return { __ref: true, kind: 'elem', arr: p.arr, idx: i, line: p.line };
  };
  VM.prototype.incValue = function (v, d, line) {
    if (v && v.__ref) return this.ptrStep(v, d, line);
    return v + d;
  };
  VM.prototype.ptrOp = function (op, a, b) {
    var pa = !!(a && a.__ref), pb = !!(b && b.__ref);
    if (op === '+' && pa) return this.ptrStep(a, b, this.line);
    if (op === '-' && pa && !pb) return this.ptrStep(a, -b, this.line);
    if (op === '-' && pa && pb) {
      if (a.kind !== 'elem' || b.kind !== 'elem' || a.arr !== b.arr) {
        throw new VmError('两个指针相减时，必须指向同一个数组', this.line);
      }
      return a.idx - b.idx;
    }
    if (op === '==' || op === '!=') {
      var eq = pa && pb && a.kind === b.kind && a.arr === b.arr && a.idx === b.idx && a.name === b.name;
      return (op === '==' ? eq : !eq) ? 1 : 0;
    }
    throw new VmError('指针只能做加减偏移或相等比较', this.line);
  };

  VM.prototype._initGlobals = function* (ast) {
    for (var i = 0; i < ast.body.length; i++) {
      var d = ast.body[i];
      if (d.t === 'func') {
        this.funcs[d.name] = d;
        if (d.interrupt != null && d.interrupt !== '') this.isr[+d.interrupt] = d;
      } else if (d.t === 'sbit') this.sbits[d.name] = { port: d.port, bit: d.bit };
      else if (d.t === 'sfr') this.sfr[d.name] = 0;
      else if (d.t === 'globaldecl') {
        for (var j = 0; j < d.vars.length; j++) {
          var v = d.vars[j];
          this.globals[v.name] = yield* this.makeValue(v);
          this.gtypes[v.name] = v.type;
        }
      }
    }
  };
  VM.prototype.makeValue = function* (v) {
    var size = null;
    if (v.size) size = yield* this.evalExpr(v.size);
    var isStruct = v.type && (v.type.base === 'struct' || v.type.base === 'union');
    var val;
    if (size !== null) {
      val = [];
      for (var k = 0; k < size; k++) val.push(isStruct ? structDefault(v.type) : 0);
    } else {
      val = isStruct ? structDefault(v.type) : 0;
    }
    if (v.init) {
      if (v.init.t === 'array') {
        var items = [];
        for (var i = 0; i < v.init.items.length; i++) items.push(yield* this.evalExpr(v.init.items[i]));
        val = items;
      } else {
        val = yield* this.evalExpr(v.init);
      }
    }
    /* char buf[6] = "abc"; 是把常量拷进数组，副本可写；只有指针指着常量时才保持只读 */
    if (Array.isArray(val) && val.__rom && size !== null) val = val.slice();
    /* 初始化也要按声明类型截断：int n = 0xFFF6; 必须得到 -10 */
    return coerce(v.type, val);
  };

  VM.prototype.callValue = function* (fn, args, line) {
    if (fn && fn.__fn) return yield* this.callFunction(fn.__fn, args, line);
    if (fn && fn.__builtin) return yield* BUILTINS[fn.__builtin](this, args, line);
    if (typeof fn === 'string') return yield* this.callFunction(fn, args, line);
    throw new VmError('这个值不是函数指针，不能调用；先执行 fp = 函数名; 再 fp();', line || this.line);
  };

  VM.prototype.callFunction = function* (name, args, line) {
    if (BUILTINS[name]) return yield* BUILTINS[name](this, args, line);
    var f = this.funcs[name];
    if (!f) throw new VmError('函数 “' + name + '” 没有定义（虚拟机已内置 Delay、_nop_、_crol_、_cror_）', line);
    if (this.frames.length > 60) throw new VmError('函数调用层次过深，可能是递归没有出口', line);
    var frame = newFrame(name, line);
    for (var i = 0; i < f.params.length; i++) {
      var p = f.params[i];
      frame.vars[p.name] = p.isArr && Array.isArray(args[i]) ? args[i] : coerce(p.type, args[i]);
      frame.types[p.name] = p.type;
    }
    this.frames.push(frame);
    /* 进函数先把行号定位到函数声明那一行，并让出一拍：
       这样断点可以打在 void main() 这种函数头上，单步进入也能停在函数头。 */
    this.line = f.line || line;
    yield { entry: name };
    try {
      yield* this.execBlock(f.body);
      return 0;
    } catch (e) {
      if (e && e[SIG] && e.kind === 'return') return e.value;
      throw e;
    } finally {
      this.frames.pop();
    }
  };

  /* 当前串口波特率：由 SCON 的工作方式、PCON.SMOD 和 TH1 重装值算出来。
     引脚页要把这个值显示在串口卡片上；算不出来就给 9600 兜底。 */
  VM.prototype.serialBaud = function () {
    var mode = this.core.uart1Fe ? this.uart1Mode : ((this.sfr.SCON >> 6) & 3);
    var f = this.core.clockHz;
    var smod = ((this.sfr.PCON || 0) & 0x80) ? 2 : 1;
    var auxr = this.sfr.AUXR || 0;
    var baud = 0;
    if (mode === 0) {
      /* STC12 的 UART_M0x6=1 时，方式 0 的固定波特率从 Fosc/12 提到 Fosc/6；
         STC8A 同一位置 1 时是 Fosc/2，不能复用 STC12 的 /6。 */
      var m0div = 12;
      if (this.core.uart1M0x6Div && (auxr & 0x20)) m0div = this.core.uart1M0x6Div;
      else if (this.core.uart1Brt && (auxr & 0x20)) m0div = 6;
      baud = f / m0div;
    } else if (mode === 2) {
      baud = (f / 64) * smod;
    } else if (this.core.uart1Clock === 't2' && (auxr & 0x01)) {
      /* STC8：AUXR.S1ST2=1 时 UART1 用 T2 溢出率做波特率。
         T2 必须运行；T2x12=0 时 12 分频，=1 时不分频。 */
      if (!(auxr & 0x10)) return 0;
      var t2reload = (((this.sfr.T2H & 0xFF) << 8) | (this.sfr.T2L & 0xFF)) & 0xFFFF;
      var t2count = 65536 - t2reload;
      if (t2count <= 0) return 0;
      var t2div = (auxr & 0x04) ? 1 : 12;
      baud = f / t2div / t2count / 4;
    } else if (this.core.uart1Brt && (auxr & 0x01)) {
      /* STC12：AUXR.S1BRS=1 时串口1改用 BRT，不再看 TH1；
         BRT 溢出率同样受 BRTx12 和 BRTR 控制。 */
      if (!(auxr & 0x10)) return 0;
      var brt = this.sfr.BRT & 0xFF;
      var bdiv = (auxr & 0x04) ? 1 : 12;
      baud = (f / bdiv / (256 - brt)) * (smod / 32);
    } else {
      /* 没装初值、T1 也没启动时按“还没配置波特率”处理：给 9600 的
         教学兜底，避免只写 SCON 的演示代码卡在 122 bps 的 82 ms 一帧上。 */
      if (!(this.sfr.TH1 & 0xFF) && !(this.sfr.TCON & 0x40)) return 9600;
      var chong = 256 - (this.sfr.TH1 || 0);
      if (chong <= 0) chong = 256;
      /* T1 既是波特率发生器也会受 AUXR.T1x12 影响：1T 时同样 12 倍 */
      var t1 = this.core.timers && this.core.timers.T1;
      var div = (t1 && t1.divBit != null && (auxr & t1.divBit)) ? 1 : 12;
      baud = (f / (div * chong)) * (smod / 32);
    }
    if (!(baud > 0) || !isFinite(baud) || baud < 100) baud = 9600;
    return baud;
  };

  /* 每条语句的虚拟耗时（µs）。以前是每 10 条统一跳 50 µs，程序里读到的
     定时器计数只能落在 50 µs 网格上；现在按语句类型逐条推进，时间单位仍是
     1 µs，平均仍接近 5 µs/条，不改变整体运行速度。
     取值是教学级估算：赋值/声明 4~5 µs，带调用或除法 6 µs，循环控制 5 µs，
     复合语句块本身也占一拍，这样 while (1) { } 不会变成零耗时死循环。 */
  VM.prototype.stmtCost = function (s) {
    if (!s) return 3;
    switch (s.t) {
      case 'block': return 5;
      case 'empty': return 2;
      case 'decl': return 5;
      case 'expr': return 4 + this.exprExtraCost(s.e);
      case 'if': return 5;
      case 'while': return 5;
      case 'do': return 5;
      case 'for': return 5;
      case 'switch': return 6;
      case 'return': return 5;
      case 'break': return 2;
      case 'continue': return 2;
      case 'goto': return 4;
      default: return 4;
    }
  };
  /* 表达式复杂度只做小幅修正，避免把嵌套表达式算成几十微秒。 */
  VM.prototype.exprExtraCost = function (n) {
    if (!n || typeof n !== 'object') return 0;
    if (n.t === 'call') return 2;
    if (n.t === 'assign') return 1;
    if (n.t === 'bin') {
      if (n.op === '/' || n.op === '%') return 2;
      if (n.op === '*') return 1;
    }
    return 0;
  };

  /* ---------------- 看门狗 ---------------- */
  VM.prototype.wdtLimitUs = function () {
    var c = this.core.wdt;
    if (!c) return 0;
    var ps = (this.sfr[c.reg] || 0) & c.psMask;
    /* 12×32768×2^(PS+1)/SYSclk 秒；12MHz 时正好 32768×2^(PS+1) 微秒 */
    return c.countHz * Math.pow(2, ps + 1) / (this.core.clockHz / 1e6);
  };
  VM.prototype.serviceWdt = function (us) {
    var c = this.core.wdt, w = this.wdt;
    if (!c) return;
    var v = this.sfr[c.reg] || 0;
    if (!(v & c.enBit)) { w.count = 0; return; }
    w.count += (us > 0 ? us : 0);
    if (w.count < this.wdtLimitUs()) return;
    this.sfr[c.reg] = v | c.flagBit;      /* 溢出后置 WDT_FLAG，软件读得到 */
    w.resets++;
    this.resetBy = 'watchdog';
    this.log('看门狗溢出（第 ' + w.resets + ' 次）：芯片复位，程序从 main 重新开始。');
    this.done = true;
  };
  VM.prototype.wdtInfo = function () {
    var c = this.core.wdt;
    if (!c) return null;
    var v = this.sfr[c.reg] || 0;
    return {
      enabled: !!(v & c.enBit),
      ps: v & c.psMask,
      limitUs: this.wdtLimitUs(),
      countUs: this.wdt.count,
      resets: this.wdt.resets,
      flag: !!(v & c.flagBit)
    };
  };
  /* ---------------- 片内 EEPROM（IAP） ---------------- */
  VM.prototype.iapExec = function () {
    var c = this.core.iap, s = this.sfr, st = this.iap;
    if (!c) return;
    var cmd = s[c.cmd] & 0x03;
    var addr = (((s[c.addrh] & 0xFF) << 8) | (s[c.addrl] & 0xFF)) % c.size;
    if (!(s[c.contr] & 0x80)) {
      s[c.contr] |= 0x10;                /* CMD_FAIL */
      st.lastOp = { cmd: cmd, addr: addr, ok: false, why: 'IAPEN=0' };
      this.log('IAP 操作被丢弃：IAP_CONTR.IAPEN=0，EEPROM 还没开。');
      s[c.cmd] = 0;
      return;
    }
    if (cmd === 1) {
      s[c.data] = st.mem[addr] & 0xFF;
      st.lastOp = { cmd: 'read', addr: addr, ok: true };
    } else if (cmd === 2) {
      st.mem[addr] = s[c.data] & 0xFF;
      st.lastOp = { cmd: 'write', addr: addr, value: s[c.data] & 0xFF, ok: true };
    } else if (cmd === 3) {
      var base = addr - (addr % c.page), i;
      for (i = 0; i < c.page; i++) st.mem[base + i] = 0xFF;
      st.lastOp = { cmd: 'erase', addr: addr, page: base, ok: true };
    } else {
      st.lastOp = { cmd: cmd, addr: addr, ok: false, why: '命令 0 不做事' };
    }
    s[c.cmd] = 0;                        /* 命令执行完硬件清零 */
  };
  VM.prototype.iapTrigger = function (val) {
    var c = this.core.iap, s = this.sfr, st = this.iap;
    if (!c) return;
    s[c.trig] = val & 0xFF;
    if (val === 0x5A) { st.armed = true; return; }
    if (val === 0xA5 && st.armed) {
      st.armed = false;
      s[c.trig] = 0;
      this.iapExec();
      return;
    }
    st.armed = false;
    if (val === 0xA5) {
      s[c.contr] |= 0x10;
      this.log('IAP 触发序列不对：要先写 5AH 再写 A5H，本次操作被丢弃（CMD_FAIL=1）。');
    }
  };
  /* ---------------- 比较器 ---------------- */
  VM.prototype.cmpMillivolt = function (plus) {
    var c = this.core.cmp, v = this.sfr[c.cr1] || 0;
    if (plus) {
      if (!(v & 0x08)) return this.rawPin(c.plusPin) ? 5000 : 0;   /* PIS=0：P3.7 */
      var ch = (this.sfr.ADC_CONTR || 0) & 0x0F;                   /* PIS=1：ADC 通道 */
      return this.adcRawOf ? Math.round(this.adcRawOf(ch) * 5000 / 4095) : 0;
    }
    return (v & 0x04) ? (this.rawPin(c.minusPin) ? 5000 : 0) : c.refMillivolt;
  };
  VM.prototype.cmpResult = function () {
    return this.cmpMillivolt(true) > this.cmpMillivolt(false) ? 1 : 0;
  };
  VM.prototype.writeCmpOut = function (level) {
    var c = this.core.cmp, s = this.sfr;
    var idx = (s.P_SW2 & c.outSwitchBit) ? 1 : 0;
    var pin = c.outPins[idx];
    var m = /^P([0-5])\.([0-7])$/.exec(pin);
    if (!m) return;
    var port = 'P' + m[1], bit = +m[2], old = this.portValue(port);
    if (((old >> bit) & 1) === level) return;
    var nv = level ? (old | (1 << bit)) : (old & ~(1 << bit));
    this.setPortValue(port, nv);
    if (this.hw) {
      if (this.hw.onBitWrite) this.hw.onBitWrite(port, bit, level, this);
      if (this.hw.onPortWrite) this.hw.onPortWrite(port, old, nv, this);
    }
  };
  VM.prototype.serviceCmpInterrupt = function* () {
    var f = this.isr[this.core.cmp.vec];
    if (!f || this.inIsr || !(this.sfr.IE & 0x80)) return;
    this.inIsr = true;
    try { yield* this.callFunction(f.name, [], this.line); }
    finally { this.inIsr = false; }
  };
  VM.prototype.serviceCmp = function* () {
    var c = this.core.cmp, s = this.sfr, st = this.cmp;
    if (!c) return;
    var v = s[c.cr1] || 0;
    if (!(v & 0x80)) { st.last = 0; return; }
    var out = this.cmpResult();
    if (out) v |= 0x01; else v &= ~0x01;                 /* CMPRES 只读，跟着结果走 */
    if (out !== st.last) {
      st.edges++;
      if ((out === 1 && (v & 0x20)) || (out === 0 && (v & 0x10))) v |= 0x40;   /* PIE/NIE */
      st.last = out;
    }
    /* CMPOE 打开后输出要一直跟着结果走（writeCmpOut 只在电平变化时才动端口） */
    if (v & 0x02) {
      var inv = (s[c.cr2] || 0) & 0x80;
      this.writeCmpOut(inv ? (out ? 0 : 1) : out);
    }
    s[c.cr1] = v;
    if (v & 0x40) yield* this.serviceCmpInterrupt();
  };
  VM.prototype.cmpInfo = function () {
    var c = this.core.cmp;
    if (!c) return null;
    var v = this.sfr[c.cr1] || 0;
    return {
      enabled: !!(v & 0x80),
      plusMv: this.cmpMillivolt(true),
      minusMv: this.cmpMillivolt(false),
      result: v & 0x01,
      outPin: (this.sfr.P_SW2 & c.outSwitchBit) ? c.outPins[1] : c.outPins[0],
      output: !!(v & 0x02),
      edges: this.cmp.edges,
      flag: !!(v & 0x40)
    };
  };

  /* ---------------- 增强型 PWM（8 通道，两个翻转点） ---------------- */
  VM.prototype.pwmPeriod = function () {
    return this.pwm.period & 0x7FFF;
  };
  VM.prototype.pwmPinOf = function (n) {
    var cr = this.pwm.ch[n].cr;
    var sel = (cr >> 3) & 0x03;
    if (sel > 2) return null;
    return this.core.pwm.groups[sel] + '.' + n;
  };
  VM.prototype.pwmOutputLevel = function (ch) {
    if (ch.hld & 0x02) return 1;          /* HCnH：强制高 */
    if (ch.hld & 0x01) return 0;          /* HCnL：强制低 */
    return ch.level;
  };
  VM.prototype.pwmDrive = function (n) {
    var p = this.pwm, ch = p.ch[n];
    if (!(ch.cr & 0x80) || p.fault) return;   /* 没开输出 / 故障高阻时不动引脚 */
    var pin = this.pwmPinOf(n);
    var m = /^P([0-7])\.([0-7])$/.exec(String(pin || ''));
    if (!m) return;
    var port = 'P' + m[1], bit = +m[2];
    var level = this.pwmOutputLevel(ch);
    var old = this.portValue(port);
    if (((old >> bit) & 1) === level) { ch.pin = pin; return; }
    var nv = level ? (old | (1 << bit)) : (old & ~(1 << bit));
    this.setPortValue(port, nv);
    if (this.hw) {
      if (this.hw.onBitWrite) this.hw.onBitWrite(port, bit, level, this);
      if (this.hw.onPortWrite) this.hw.onPortWrite(port, old, nv, this);
    }
    ch.pin = pin;
  };
  /* 翻转点：T1 永远翻低；T2 翻高，但 T1==T2 时第二个点被硬件忽略 */
  VM.prototype.pwmFlip = function (n, which) {
    var p = this.pwm, ch = p.ch[n];
    if (which === 1 || ch.t1 === ch.t2) ch.level = 0;
    else ch.level = 1;
    this.sfr.PWMIF = (this.sfr.PWMIF || 0) | (1 << n);
    var ecn = ch.cr & 0x04;                      /* ECnI */
    if (ecn) {
      if (which === 1 && (ch.cr & 0x01)) { p.irq |= (1 << n); p.irqCh[n]++; }    /* ECnT1SI */
      if (which === 2 && (ch.cr & 0x02) && ch.t1 !== ch.t2) { p.irq |= (1 << n); p.irqCh[n]++; }
    }
    this.pwmDrive(n);
  };
  VM.prototype.pwmWrap = function () {
    var p = this.pwm, i;
    p.wraps++;
    p.counter = 0;
    this.sfr.PWMCFG = (this.sfr.PWMCFG || 0) | 0x80;    /* CBIF */
    if (this.sfr.PWMCR & 0x40) { p.irq |= 0x100; p.irqWrap++; }   /* ECBI 走同一向量 */
    for (i = 0; i < 8; i++) {
      var ch = p.ch[i];
      if (!(ch.cr & 0x80)) continue;
      ch.level = (ch.cr & 0x40) ? 1 : 0;                /* 每周期回到 CnINI */
      this.pwmDrive(i);
    }
  };
  VM.prototype.pwmAdvance = function (ticks) {
    var p = this.pwm, i, guard = 0;
    if (!(ticks > 0) || !p.enabled) return;
    var period = this.pwmPeriod();
    if (period < 1) period = 1;
    if (ticks > 200000) ticks = 200000;      /* 长时间空转后不追天文数字的账 */
    while (ticks > 0 && guard++ < 200000) {
      var limit = Math.min(p.counter + ticks, period + 1);
      var best = Infinity, bestCh = -1, bestWhich = 0;
      for (i = 0; i < 8; i++) {
        var ch = p.ch[i];
        if (!(ch.cr & 0x80)) continue;
        var t1 = ch.t1 & 0x7FFF, t2 = ch.t2 & 0x7FFF;
        if (t1 > p.counter && t1 <= limit && t1 <= period && t1 < best) {
          best = t1; bestCh = i; bestWhich = 1;
        }
        if (t2 !== t1 && t2 > p.counter && t2 <= limit && t2 <= period && t2 < best) {
          best = t2; bestCh = i; bestWhich = 2;
        }
      }
      var target = best < Infinity ? best : limit;
      var prev = p.counter;
      ticks -= (target - p.counter);
      p.counter = target;
      this.pwmAdcTrigger(prev, target);
      if (best < Infinity) this.pwmFlip(bestCh, bestWhich);
      if (p.counter >= period + 1) this.pwmWrap();
    }
  };
  /* ETADC：PWMCFG.B6=1 且 ADC 已上电时，计数器走到 TADC 就由硬件替
     软件把 ADC_CONTR 的 START 置 1，下一次语句节拍完成转换。
     这里按「区间跨过 TADC」判断，一次跨越只触发一次。 */
  VM.prototype.pwmAdcTrigger = function (prev, cur) {
    var p = this.pwm, cfg = this.core.adc;
    if (!p || !cfg) return;
    if (!(this.sfr.PWMCFG & 0x40)) return;              /* ETADC=0 */
    var tadc = p.tadc & 0x7FFF;
    if (tadc > this.pwmPeriod()) return;                 /* 触发点超出周期，永不比较成功 */
    if (!(cur >= tadc && prev < tadc)) return;
    if (!(this.sfr.ADC_CONTR & (cfg.powerBit || 0x80))) return;
    this.sfr.ADC_CONTR |= (cfg.startBit || 0x08);
    p.adcTrig++;
  };
  VM.prototype.pwmClockHz = function () {
    var ps = (this.pwm.cks & 0x0F);
    if (this.pwm.cks & 0x10) return 0;                 /* 选 T2 溢出时由定时器喂 */
    return this.core.clockHz / (ps + 1);
  };
  VM.prototype.pwmFaultActive = function () {
    var v = this.sfr.PWMFDCR || 0;
    if (!(v & 0x20)) return false;
    if ((v & 0x04) && this.core.cmp) {                 /* 比较器作故障源 */
      var r = this.cmpResult() ? 1 : 0;
      if (v & 0x80) r = r ? 0 : 1;                     /* INVCMP */
      if (r) return true;
    }
    if (v & 0x02) {                                    /* P3.5 电平作故障源 */
      var lv = this.rawPin('P3.5') ? 1 : 0;
      if (v & 0x40) lv = lv ? 0 : 1;                   /* INVIO */
      if (this.pwm.inject) lv = 1;                     /* 板级注入：直接给有效电平 */
      if (lv) return true;
    }
    return false;
  };
  VM.prototype.servicePwmFault = function () {
    var p = this.pwm, v = this.sfr.PWMFDCR || 0;
    var on = this.pwmFaultActive();
    if (on && !p.fault) {
      this.sfr.PWMFDCR = v | 0x01;                     /* FDIF */
      p.faults++;
      if (v & 0x08) p.irqFD = 1;                       /* EFDI */
      if (v & 0x10) {                                  /* FLTFLIO：输出转高阻 */
        p.fault = true;
        this.log('PWM 故障检测命中：8 路输出按 FLTFLIO=1 转高阻，停止驱动。');
      }
    }
    if (!on && p.fault) {
      p.fault = false;
      for (var i = 0; i < 8; i++) this.pwmDrive(i);
    }
  };
  /* 板级「故障注入」：模拟外部把 P3.5 拉到有效电平。仍然要 ENFD=1 且
     FDIO=1 才算故障源，松开就恢复；返回当前是否处于故障高阻。 */
  VM.prototype.pwmFaultInject = function (on) {
    var p = this.pwm;
    if (!p) return false;
    p.inject = !!on;
    this.servicePwmFault();
    return !!p.fault;
  };
  VM.prototype.servicePwmInterrupt = function* (vec) {
    var f = this.isr[vec];
    if (!f || this.inIsr || !(this.sfr.IE & 0x80)) return;
    this.inIsr = true;
    try { yield* this.callFunction(f.name, [], this.line); }
    finally { this.inIsr = false; }
  };
  VM.prototype.servicePwm = function* () {
    var p = this.pwm, core = this.core.pwm;
    if (!p) return;
    if (!p.enabled) { p.acc = 0; }
    else {
      if (p.cks & 0x10) {
        if (p.t2Pending > 0) {
          var n2 = p.t2Pending;
          p.t2Pending = 0;
          this.pwmAdvance(n2);
        }
      } else {
        var hz = this.pwmClockHz();
        /* vtime 的单位是毫秒，换算成秒要除 1e3；除 1e6 会让 PWM 慢 1000 倍 */
        p.acc += (this.vtime - (p.last || this.vtime)) * hz / 1e3;
        if (p.acc < 0) p.acc = 0;
        var ticks = Math.floor(p.acc);
        if (ticks > 0) { p.acc -= ticks; this.pwmAdvance(ticks); }
      }
    }
    p.last = this.vtime;
    this.servicePwmFault();
    if (p.irq) { p.irq = 0; yield* this.servicePwmInterrupt(core.vec); }
    if (p.irqFD) { p.irqFD = 0; yield* this.servicePwmInterrupt(core.vecFD); }
  };
  /* 扩展区寄存器读写：0xFF00~0xFF75 是 8 个通道，0xFFF0~0xFFF4 是周期/时钟/TADC */
  VM.prototype.pwmReadAddr = function (addr) {
    var p = this.pwm, i, off;
    if (!p) return null;
    if (addr === 0xFFF0) return (p.period >> 8) & 0x7F;
    if (addr === 0xFFF1) return p.period & 0xFF;
    if (addr === 0xFFF2) return p.cks & 0xFF;
    if (addr === 0xFFF3) return (p.tadc >> 8) & 0x7F;
    if (addr === 0xFFF4) return p.tadc & 0xFF;
    if (addr >= 0xFF00 && addr <= 0xFF75) {
      i = (addr >> 4) & 0x0F;
      off = addr & 0x0F;
      if (i > 7) return null;
      var ch = p.ch[i];
      if (off === 0) return (ch.t1 >> 8) & 0x7F;
      if (off === 1) return ch.t1 & 0xFF;
      if (off === 2) return (ch.t2 >> 8) & 0x7F;
      if (off === 3) return ch.t2 & 0xFF;
      if (off === 4) return ch.cr & 0xFF;
      if (off === 5) return ch.hld & 0x03;
      return null;
    }
    return null;
  };
  VM.prototype.pwmWriteAddr = function (addr, val) {
    var p = this.pwm, i, off, ch;
    if (!p) return false;
    val = val & 0xFF;
    if (addr === 0xFFF0) { p.period = ((val & 0x7F) << 8) | (p.period & 0xFF); return true; }
    if (addr === 0xFFF1) { p.period = (p.period & 0x7F00) | val; return true; }
    if (addr === 0xFFF2) { p.cks = val; p.acc = 0; return true; }
    if (addr === 0xFFF3) { p.tadc = ((val & 0x7F) << 8) | (p.tadc & 0xFF); return true; }
    if (addr === 0xFFF4) { p.tadc = (p.tadc & 0x7F00) | val; return true; }
    if (addr >= 0xFF00 && addr <= 0xFF75) {
      i = (addr >> 4) & 0x0F;
      off = addr & 0x0F;
      if (i > 7) return false;
      ch = p.ch[i];
      if (off === 0) { ch.t1 = ((val & 0x7F) << 8) | (ch.t1 & 0xFF); return true; }
      if (off === 1) { ch.t1 = (ch.t1 & 0x7F00) | val; return true; }
      if (off === 2) { ch.t2 = ((val & 0x7F) << 8) | (ch.t2 & 0xFF); return true; }
      if (off === 3) { ch.t2 = (ch.t2 & 0x7F00) | val; return true; }
      if (off === 4) {
        var wasOn = !!(ch.cr & 0x80);
        ch.cr = val;
        if (!wasOn && (val & 0x80)) { ch.level = (val & 0x40) ? 1 : 0; this.pwmDrive(i); }
        else if (val & 0x80) this.pwmDrive(i);
        return true;
      }
      if (off === 5) { ch.hld = val & 0x03; this.pwmDrive(i); return true; }
      return false;
    }
    return false;
  };
  /* 互补 + 死区预设：成对写 PWMn/PWMn+1 的翻转点。
     主通道 CnINI=1、T2=0、T1=高电平宽度；从通道 CnINI=0、T2=主下降+死区、T1=周期末-死区。
     这样两个换向沿各留出 dt 个计数，主从高电平等宽（周期扣掉两段死区再平分）。 */
  VM.prototype.pwmApplyComplementary = function (base, deadUs) {
    var p = this.pwm, n = base | 0;
    if (!p) return { ok: false, reason: '当前型号没有增强型 PWM' };
    if (n < 0 || n > 6 || (n & 1)) return { ok: false, reason: '主通道只能选 PWM0 / PWM2 / PWM4 / PWM6' };
    var plan = this.pwmComplementaryPlan(deadUs);
    if (!plan.ok) return plan;
    var period = plan.period, N = period + 1, hz = plan.hz, dt = plan.dt, high = plan.high;
    var lead = p.ch[n], trail = p.ch[n + 1];
    lead.cr = (lead.cr & 0x1F) | 0xC0;          /* ENCnO=1、CnINI=1 */
    lead.hld = 0;
    lead.t1 = high;
    lead.t2 = 0;
    trail.cr = (trail.cr & 0x1F) | 0x80;        /* ENCnO=1、CnINI=0 */
    trail.hld = 0;
    trail.t1 = Math.min(N - dt, period);        /* 死区为 0 时落在周期末 */
    trail.t2 = high + dt;
    if (p.enabled) {
      lead.level = 1;
      trail.level = 0;
      this.pwmDrive(n);
      this.pwmDrive(n + 1);
    }
    p.comp = { base: n, dt: dt, high: high, period: period, hz: hz, deadUs: deadUs > 0 ? deadUs : 0 };
    return {
      ok: true, base: n, dt: dt, high: high, period: period, hz: hz,
      leadT1: lead.t1, leadT2: lead.t2, trailT1: trail.t1, trailT2: trail.t2
    };
  };
  /* 四组一起套互补：三相六路常用 PWM0～PWM5，PWM6/7 顺手补齐。
     先算一遍计划，计划不过就直接返回，不会只改到一半。 */
  VM.prototype.pwmApplyComplementaryAll = function (deadUs) {
    var p = this.pwm, bases = [0, 2, 4, 6], i, r = null;
    if (!p) return { ok: false, reason: '当前型号没有增强型 PWM' };
    var plan = this.pwmComplementaryPlan(deadUs);
    if (!plan.ok) return plan;
    for (i = 0; i < bases.length; i++) {
      r = this.pwmApplyComplementary(bases[i], deadUs);
      if (!r.ok) return { ok: false, reason: r.reason, applied: i };
    }
    p.comp.base = 0;                            /* 波形带固定看第一组 */
    p.comp.all = true;
    p.comp.pairs = bases.length;
    r.all = true;
    r.pairs = bases.length;
    return r;
  };
  /* 互补参数的前置换算：周期、时钟、死区计数与高电平宽度，写寄存器前先过一遍 */
  VM.prototype.pwmComplementaryPlan = function (deadUs) {
    var period = this.pwmPeriod();
    if (period < 3) return { ok: false, reason: '周期太小，先把 PWMC 设到 3 以上' };
    var N = period + 1;
    var hz = this.pwmClockHz();
    if (!hz) {
      var info = this.pwmInfo();
      hz = info ? info.hz : 0;
    }
    if (!(hz > 0)) return { ok: false, reason: 'PWM 时钟是 0：先让 T2 跑起来，或把 PWMCKS.SELT2 清零' };
    var dt = Math.round((deadUs > 0 ? deadUs : 0) * hz / 1e6);
    if (dt > period) return { ok: false, reason: '死区 ' + dt + ' 个计数已经超过整个周期' };
    var high = Math.floor((N - 2 * dt) / 2);
    if (high < 1) return { ok: false, reason: '死区太大，一个周期放不下两段死区' };
    return { ok: true, dt: dt, high: high, period: period, hz: hz };
  };
  /* 高电平窗口 [a, a+w) 写成 T1/T2：跨零的窗口改用「低窗口」写法，避免一个窗口要两个翻转点 */
  VM.prototype.pwmSetWindow = function (n, a, w, N) {
    var ch = this.pwm.ch[n];
    a = ((a % N) + N) % N;
    ch.cr = (ch.cr & 0x1F) | 0x80;
    ch.hld = 0;
    if (w >= N) {
      ch.cr |= 0x40;
      ch.t2 = 0;
      ch.t1 = N - 1;
      ch.level = 1;
      return;
    }
    var b = a + w;
    if (a === 0) {
      ch.cr |= 0x40;            /* CnINI=1：窗口从 0 开始，T1 落、T2 抬 */
      ch.t1 = w;
      ch.t2 = 0;
    } else if (b < N) {
      ch.t2 = a;                /* 窗口在中间：先抬后落 */
      ch.t1 = b;
    } else if (b === N) {
      ch.cr |= 0x40;            /* 窗口顶到周期末：0 点落，a 点抬 */
      ch.t1 = 0;
      ch.t2 = a;
    } else {
      ch.cr |= 0x40;            /* 跨零：0 点高，b 点落，a 点抬 */
      ch.t1 = b - N;
      ch.t2 = a;
    }
    ch.level = this.pwmWindowLevel(a, w, N, this.pwm.counter);
  };
  VM.prototype.pwmWindowLevel = function (a, w, N, counter) {
    if (w >= N) return 1;
    var rel = ((counter - a) % N + N) % N;
    return rel < w ? 1 : 0;
  };
  /* 三相预设：PWM0/1、2/3、4/5 三组互补，三组高边相位差 120°，死区按当前 PWM 时钟换算。
     写完按当前计数把引脚电平摆正，运行中应用也不会闪一下。 */
  VM.prototype.pwmApplyThreePhase = function (deadUs) {
    var p = this.pwm, i, s, phases = [], N, dt, high, trailW, plan;
    if (!p) return { ok: false, reason: '当前型号没有增强型 PWM' };
    plan = this.pwmComplementaryPlan(deadUs);
    if (!plan.ok) return plan;
    N = plan.period + 1;
    dt = plan.dt;
    high = plan.high;
    trailW = N - 2 * dt - high;
    for (i = 0; i < 3; i++) {
      s = Math.round(i * N / 3) % N;
      phases.push(s);
      this.pwmSetWindow(i * 2, s, high, N);
      this.pwmSetWindow(i * 2 + 1, s + high + dt, trailW, N);
    }
    if (p.enabled) {
      for (i = 0; i < 6; i++) this.pwmDrive(i);
    }
    p.comp = {
      base: 0, dt: dt, high: high, period: plan.period, hz: plan.hz,
      deadUs: deadUs > 0 ? deadUs : 0, mode: 'three', phases: phases
    };
    return {
      ok: true, mode: 'three', dt: dt, high: high, period: plan.period, hz: plan.hz,
      phases: phases, leadT1: p.ch[0].t1, trailT2: p.ch[1].t2, trailT1: p.ch[1].t1
    };
  };
  VM.prototype.pwmHighCount = function (ch, period) {
    var init = (ch.cr & 0x40) ? 1 : 0;
    var t1 = ch.t1 & 0x7FFF, t2 = ch.t2 & 0x7FFF;
    var ev = [];
    if (t1 <= period) ev.push({ k: t1, lv: 0 });
    if (t2 !== t1 && t2 <= period) ev.push({ k: t2, lv: 1 });
    ev.sort(function (a, b) { return a.k - b.k; });
    var high = 0, cur = init, pos = 0, i;
    for (i = 0; i < ev.length; i++) {
      if (ev[i].k > pos && cur) high += ev[i].k - pos;
      pos = ev[i].k;
      cur = ev[i].lv;
    }
    if (cur) high += (period + 1) - pos;
    return high;
  };
  VM.prototype.pwmInfo = function () {
    var p = this.pwm, i, list = [];
    if (!p) return null;
    var period = this.pwmPeriod();
    var hz = 0;
    if (p.cks & 0x10) {
      var t2 = this.timers && this.timers.T2;
      if (t2 && t2.on) {
        var span = this.timerSpan('T2');
        var cpu = this.timerCountsPerUs('T2');
        hz = span > 0 ? 1e6 * cpu / span : 0;
      }
    } else {
      hz = this.core.clockHz / ((p.cks & 0x0F) + 1);
    }
    var freq = period > 0 && hz > 0 ? hz / (period + 1) : 0;
    for (i = 0; i < 8; i++) {
      var ch = p.ch[i];
      var duty = period > 0 ? this.pwmHighCount(ch, period) / (period + 1) : 0;
      if (p.fault) duty = 0;
      list.push({
        n: i,
        pin: this.pwmPinOf(i),
        on: !!(ch.cr & 0x80) && !p.fault,
        level: this.pwmOutputLevel(ch),
        duty: duty,
        t1: ch.t1 & 0x7FFF,
        t2: ch.t2 & 0x7FFF,
        cr: ch.cr,
        hld: ch.hld
      });
    }
    return {
      enabled: !!p.enabled,
      period: period,
      hz: hz,
      freq: freq,
      counter: p.counter,
      wraps: p.wraps,
      adcTrig: p.adcTrig,
      irqCh: p.irqCh.slice(),
      irqWrap: p.irqWrap,
      faults: p.faults,
      inject: p.inject,
      fdcr: this.sfr.PWMFDCR | 0,
      ecbi: !!(this.sfr.PWMCR & 0x40),
      etadc: !!(this.sfr.PWMCFG & 0x40),
      tadc: p.tadc & 0x7FFF,
      cks: p.cks,
      fault: p.fault,
      ch: list
    };
  };

  /* 同一根引脚被两个外设同时使能：真芯片上后使能的会吃掉引脚，
     仿真里两边各写各的、看起来“都对”，所以单独查一遍。 */
  VM.prototype.pinConflicts = function () {
    var map = {}, list = [];
    function add(pin, who) {
      if (!pin) return;
      (map[pin] = map[pin] || []).push(who);
    }
    var c = this.core;
    if (c.uart1 && (this.sfr.SCON & 0x10)) {
      var u1 = this.uart1Pins() || c.uart1.pins;
      add(u1.rxd, '串口1 接收'); add(u1.txd, '串口1 发送');
    }
    if (c.uart2 && (this.sfr.S2CON & 0x10)) {
      var p2 = (this.sfr.P_SW2 & c.uart2.switchBit) ? c.uart2.altPins : c.uart2.pins;
      add(p2[0], '串口2 接收'); add(p2[1], '串口2 发送');
    }
    if (c.spi && (this.sfr.SPCTL & 0x40)) {
      var sp = this.spiPins();
      if (sp) {
        add(sp.ss, 'SPI 片选'); add(sp.mosi, 'SPI MOSI');
        add(sp.miso, 'SPI MISO'); add(sp.sclk, 'SPI 时钟');
      }
    }
    if (c.pca) {
      for (var i = 0; i < c.pca.modules.length; i++) {
        var m = c.pca.modules[i];
        if ((this.sfr[m.mode] & 0x42) === 0x42) add(this.pcaPin(i), 'PCA ' + m.name + ' PWM');
      }
    }
    if (c.pwm) {
      for (var pi = 0; pi < 8; pi++) {
        if (this.pwm.ch[pi].cr & 0x80) add(this.pwmPinOf(pi), 'PWM' + pi + ' 输出');
      }
    }
    if (c.clockOut) {
      var iko = this.sfr[c.clockOutReg] || 0;
      for (var k in c.clockOut) {
        if (iko & c.clockOut[k].bit) add(c.clockOut[k].pin, k + ' 时钟输出');
      }
    }
    var ci = c.cmp ? this.cmpInfo() : null;
    if (ci && ci.enabled && ci.output) add(ci.outPin, '比较器输出');
    for (var pin in map) if (map[pin].length > 1) list.push({ pin: pin, users: map[pin] });
    return list;
  };

  /* 硬件 I2C 主机（I2CCFG/I2CMSCR/I2CMSST/I2CTXD/I2CRXD）：
     写 MSCMD[2:0] 发一条命令，执行完置 MSIF、清命令位；MSACKI=1 表示从机没应答。
     虚拟板上固定挂一颗 AT24C02（地址 0xA0），数据用片内 EEPROM 的前 256 字节。 */
  VM.prototype.i2cCommand = function (val) {
    var c = this.core.i2c, s = this.sfr, st = this.i2c;
    if (!c || !st) return;
    s.I2CMSCR = val & 0x80;                 /* 命令位执行完自动清 0，只剩 EMSI */
    var enabled = (s.I2CCFG & 0x80) && (s.I2CCFG & 0x40);   /* ENI2C=1 且 MSSL=1 */
    if (!enabled) {
      s.I2CMSST = 0x40;                     /* 没开主机：命令无效，只回一个“完成” */
      return;
    }
    var cmd = val & 0x0F, mem = this.stc8Eeprom;
    st.lastCmd = cmd;
    function start() { st.busy = true; st.addrGot = false; st.wordGot = false; }
    function send(byte) {
      if (!st.addrGot) {
        st.write = !(byte & 0x01);
        st.addrGot = true;
        st.wordGot = false;
        st.ack = ((byte & 0xFE) === (c.slaveAddr & 0xFE)) ? 0 : 1;
        return;
      }
      st.ack = 0;
      if (!st.write) return;                /* 读方向上送来的字节没有意义，吞掉 */
      if (!st.wordGot) {
        st.wordAddr = byte & 0xFF;
        st.wordGot = true;
        st.addrUsed = st.wordAddr;
        return;
      }
      if (mem) mem[st.wordAddr % c.memSize] = byte & 0xFF;
      st.wordAddr = (st.wordAddr + 1) % c.memSize;
    }
    function recv() {
      st.addrUsed = st.wordAddr % c.memSize;
      s.I2CRXD = mem ? mem[st.wordAddr % c.memSize] : 0xFF;
      st.wordAddr = (st.wordAddr + 1) % c.memSize;
      st.ack = 0;
    }
    switch (cmd) {
      case 1: start(); break;               /* START */
      case 2: send(s.I2CTXD); break;        /* 发一个字节 */
      case 3: break;                        /* 收 ACK：结果在 MSACKI */
      case 4: recv(); break;                /* 收一个字节 */
      case 5: st.ack = 0; break;            /* 发 ACK */
      case 6: st.busy = false; st.addrGot = false; break;   /* STOP */
      case 9: start(); send(s.I2CTXD); break;               /* START + 发 + 收 ACK */
      case 10: send(s.I2CTXD); break;                       /* 发 + 收 ACK */
      case 11: recv(); st.ack = 0; break;                   /* 收 + ACK(0) */
      case 12: recv(); st.ack = 1; break;                   /* 收 + NAK(1) */
      default: break;                       /* 0111/1000 保留 */
    }
    s.I2CMSST = (st.busy ? 0x80 : 0) | 0x40 | (st.ack ? 0x02 : 0);
  };

  VM.prototype.i2cInfo = function () {
    var c = this.core.i2c, st = this.i2c, s = this.sfr;
    if (!c || !st) return null;
    var mem = this.stc8Eeprom;
    var addr = (typeof st.addrUsed === 'number') ? (st.addrUsed % c.memSize) : (st.wordAddr % c.memSize);
    return {
      enabled: !!((s.I2CCFG & 0x80) && (s.I2CCFG & 0x40)),
      busy: !!st.busy,
      write: !!st.write,
      ack: st.ack ? 1 : 0,
      wordAddr: addr,
      lastCmd: st.lastCmd || 0,
      txd: s.I2CTXD & 0xFF,
      rxd: s.I2CRXD & 0xFF,
      cell: mem ? (mem[addr] & 0xFF) : null
    };
  };
  VM.prototype.tick = function* (line, costUs) {
    this.line = line;
    this.stepCount++;
    var us = (costUs === undefined) ? 5 : costUs;
    /* 看门狗按虚拟微秒计数，进中断也要照数（真芯片不会因为进 ISR 就停狗） */
    if (this.core.wdt) this.serviceWdt(us);
    if (this.hw && this.hw.service) this.hw.service(this);   /* 单总线等“按语句数计时”的器件 */
    if (!this.inIsr) {
      if (this.hasRunningTimer()) yield* this.serviceTimers();
      yield* this.serviceExternals();     /* 电平触发/标志位轮询式代码也要它喂 */
      if (this.core.lvd) yield* this.serviceLvd();
      if (this.core.adc) yield* this.serviceAdc();
      if (this.core.pca) yield* this.servicePca();
      if (this.core.pwm) yield* this.servicePwm();
      if (this.core.cmp) yield* this.serviceCmp();
      if (this.rxQueue.length) yield* this.serviceSerial();
      if (this.core.uart2) yield* this.serviceSerial2();
      if (this.core.spi) yield* this.serviceSpi();
    }
    if (us > 0) yield { wait: us / 1000, line: line };
    else yield { step: 1, line: line };
  };

  VM.prototype.execBlock = function* (b) {
    for (var i = 0; i < b.stmts.length; i++) yield* this.execStmt(b.stmts[i]);
  };

  VM.prototype.execStmt = function* (s) {
    yield* this.tick(s.line, this.stmtCost(s));
    var i, v, r;
    switch (s.t) {
      case 'empty': return;
      case 'block': yield* this.execBlock(s); return;
      case 'expr': yield* this.evalExpr(s.e); return;
      case 'decl':
        for (i = 0; i < s.vars.length; i++) {
          v = s.vars[i];
          if (v.stat) {
            /* static：只在第一次执行到这里时初始化，之后跨函数调用一直保留 */
            var skey = this.staticKey(v.name);
            if (!Object.prototype.hasOwnProperty.call(this.statics, skey)) {
              this.statics[skey] = yield* this.makeValue(v);
              this.stype[skey] = v.type;
            }
            continue;
          }
          var frame = this.frames[this.frames.length - 1];
          frame.vars[v.name] = yield* this.makeValue(v);
          frame.types[v.name] = v.type;
        }
        return;
      case 'if':
        if (truthy(yield* this.evalExpr(s.cond))) yield* this.execStmt(s.thenS);
        else if (s.elseS) yield* this.execStmt(s.elseS);
        return;
      case 'while':
        while (truthy(yield* this.evalExpr(s.cond))) {
          try { yield* this.execStmt(s.body); }
          catch (e) {
            if (e && e[SIG]) {
              if (e.kind === 'break') break;
              if (e.kind === 'continue') continue;
            }
            throw e;
          }
        }
        return;
      case 'do':
        do {
          try { yield* this.execStmt(s.body); }
          catch (e) {
            if (e && e[SIG]) {
              if (e.kind === 'break') break;
              if (e.kind === 'continue') { /* 落到条件判断 */ }
              else if (e.kind !== 'continue') throw e;
            } else throw e;
          }
          r = truthy(yield* this.evalExpr(s.cond));
        } while (r);
        return;
      case 'for':
        if (s.init) {
          if (s.init.t === 'decl') yield* this.execStmt(s.init);
          else yield* this.evalExpr(s.init);
        }
        while (s.cond ? truthy(yield* this.evalExpr(s.cond)) : true) {
          var brk = false;
          try { yield* this.execStmt(s.body); }
          catch (e) {
            if (e && e[SIG]) {
              if (e.kind === 'break') { brk = true; }
              else if (e.kind !== 'continue') throw e;
            } else throw e;
          }
          if (brk) break;
          if (s.post) yield* this.evalExpr(s.post);
        }
        return;
      case 'switch':
        v = yield* this.evalExpr(s.e);
        var start = -1, def = -1;
        for (i = 0; i < s.cases.length; i++) {
          var c = s.cases[i];
          if (c.match === null) def = i;
          else {
            var mv = yield* this.evalExpr(c.match);
            if (mv === v) { start = i; break; }
          }
        }
        if (start < 0) start = def;
        if (start >= 0) {
          try {
            for (i = start; i < s.cases.length; i++) {
              for (var j = 0; j < s.cases[i].stmts.length; j++) yield* this.execStmt(s.cases[i].stmts[j]);
            }
          } catch (e) {
            if (e && e[SIG] && e.kind === 'break') return;
            throw e;
          }
        }
        return;
      case 'return':
        v = s.e ? yield* this.evalExpr(s.e) : 0;
        var sig = {}; sig[SIG] = true; sig.kind = 'return'; sig.value = v;
        throw sig;
      case 'break':
        var sb = {}; sb[SIG] = true; sb.kind = 'break'; throw sb;
      case 'continue':
        var sc = {}; sc[SIG] = true; sc.kind = 'continue'; throw sc;
      default:
        throw new VmError('暂不支持的语句类型 ' + s.t, s.line);
    }
  };

  VM.prototype.evalRef = function* (n) {
    if (n.t === 'id') return { kind: 'var', name: n.v, line: n.line };
    if (n.t === 'deref') {
      var pv = yield* this.evalExpr(n.e);
      if (pv && pv.__ref) return pv;
      if (Array.isArray(pv)) return { kind: 'elem', arr: pv, idx: 0, line: n.line };
      if (pv === 0 || pv === null || pv === undefined) {
        throw new VmError('空指针：*p 之前 p 还没指向任何东西，先让它取 &变量、&数组元素或字符串首地址', n.line);
      }
      throw new VmError('“*” 前面不是指针：仿真里的指针要由 &变量、&数组元素或字符串得到，当前值是 '
        + String(pv), n.line);
    }
    if (n.t === 'member') {
      var base = yield* this.evalExpr(n.obj);
      if (!base || typeof base !== 'object' || Array.isArray(base)) {
        throw new VmError('「' + n.name + '」前面不是结构体或联合体变量', n.line);
      }
      var fld = base.__type ? unionField(base.__type, n.name) : null;
      if (!Object.prototype.hasOwnProperty.call(base, n.name) && !fld) {
        throw new VmError('结构体里没有成员「' + n.name + '」', n.line);
      }
      return { kind: base.__union ? 'union' : 'member', obj: base, name: n.name, field: fld, line: n.line };
    }
    if (n.t === 'index') {
      /* union 的数组字段：先把下标解析成 unionElem，写回共享字节区，
         不能先读成一个普通数组副本，否则 u.bytes[0] = x 会丢。 */
      if (n.obj.t === 'member') {
        var ub = yield* this.evalExpr(n.obj.obj);
        if (ub && ub.__union) {
          var uidx = yield* this.evalExpr(n.index);
          return { kind: 'unionElem', obj: ub, name: n.obj.name, idx: uidx | 0, line: n.line };
        }
      }
      var arr = yield* this.evalExpr(n.obj);
      var idx = yield* this.evalExpr(n.index);
      if (arr && arr.__ref) {
        if (arr.kind === 'xdata') {
          /* 绝对地址指针加下标：低 16 位内偏移，越界直接报错 */
          var xa = arr.addr + (idx | 0);
          if (xa < 0 || xa > 0xFFFF) {
            throw new VmError('绝对地址指针用下标后超出了 0x0000~0xFFFF（算出来是 ' + xa + '）', n.line);
          }
          return { kind: 'xdata', addr: xa, line: n.line };
        }
        if (arr.kind !== 'elem') throw new VmError('这个指针没有可用的下标（只有指向数组元素或绝对地址的指针能这样用）', n.line);
        idx = arr.idx + (idx | 0);
        arr = arr.arr;
      }
      if (!Array.isArray(arr)) throw new VmError('只有数组才能用下标', n.line);
      idx = idx | 0;
      if (idx < 0 || idx >= arr.length) {
        throw new VmError('数组越界：这个数组只有 ' + arr.length + ' 项（下标 0~' + (arr.length - 1) + '），却用了下标 ' + idx, n.line);
      }
      return { kind: 'elem', arr: arr, idx: idx, line: n.line };
    }
    throw new VmError('这个表达式的结果不能被赋值', n.line);
  };

  VM.prototype.evalExpr = function* (n) {
    var a, b, ref, old;
    switch (n.t) {
      case 'num': return n.v;
      case 'str':
        var codes = [];
        for (var i = 0; i < n.v.length; i++) codes.push(n.v.charCodeAt(i) & 0xFF);
        codes.push(0);
        codes.__rom = true;             /* 字符串常量落在 code 区，真芯片写不进去 */
        return codes;
      case 'id': return this.getVar(n.v, n.line);
      case 'cast':
        var cv = yield* this.evalExpr(n.e);
        /* 显式写 (unsigned char xdata *)addr 就是绝对地址，addr=0 也算地址 0 */
        if (n.type && n.type.ptr && typeof cv === 'number') {
          return { __ref: true, kind: 'xdata', addr: cv & 0xFFFF };
        }
        return coerce(n.type, cv);
      case 'addr':
        var r = yield* this.evalRef(n.e);
        r.__ref = true;                 /* 指针值 = 带标记的引用 */
        return r;
      case 'deref':
        ref = yield* this.evalRef(n);
        return this.refGet(ref);
      case 'index':
      case 'member':
        ref = yield* this.evalRef(n);
        return this.refGet(ref);
      case 'call':
        var args = [];
        for (var k = 0; k < n.args.length; k++) args.push(yield* this.evalExpr(n.args[k]));
        if (n.name && !this.isValueName(n.name)) return yield* this.callFunction(n.name, args, n.line);
        var fnv = yield* this.evalExpr(n.callee);
        return yield* this.callValue(fnv, args, n.line);
      case 'assign':
        ref = yield* this.evalRef(n.left);
        a = yield* this.evalExpr(n.right);
        if (n.op !== '=') {
          old = this.refGet(ref);
          a = this.binOp(n.op.slice(0, -1), old, a);
        }
        this.refSet(ref, a);
        return this.refGet(ref);
      case 'cond':
        return truthy(yield* this.evalExpr(n.c)) ? yield* this.evalExpr(n.a) : yield* this.evalExpr(n.b);
      case 'un':
        a = yield* this.evalExpr(n.e);
        if (n.op === '-') return -a;
        if (n.op === '+') return +a;
        if (n.op === '!') return truthy(a) ? 0 : 1;
        if (n.op === '~') return ~a;
        throw new VmError('不支持的一元运算符 ' + n.op, n.line);
      case 'pre':
        ref = yield* this.evalRef(n.e);
        a = this.incValue(this.refGet(ref), n.op === '++' ? 1 : -1, n.line);
        this.refSet(ref, a);
        return a;
      case 'post':
        ref = yield* this.evalRef(n.e);
        old = this.refGet(ref);
        this.refSet(ref, this.incValue(old, n.op === '++' ? 1 : -1, n.line));
        return old;
      case 'bin':
        if (n.op === '&&') {
          a = yield* this.evalExpr(n.left);
          if (!truthy(a)) return 0;
          return truthy(yield* this.evalExpr(n.right)) ? 1 : 0;
        }
        if (n.op === '||') {
          a = yield* this.evalExpr(n.left);
          if (truthy(a)) return 1;
          return truthy(yield* this.evalExpr(n.right)) ? 1 : 0;
        }
        a = yield* this.evalExpr(n.left);
        b = yield* this.evalExpr(n.right);
        return this.binOp(n.op, a, b, exprIsFloat(this, n));
      default:
        throw new VmError('暂不支持的表达式 ' + n.t, n.line);
    }
  };

  VM.prototype.binOp = function (op, a, b, isFloat) {
    if ((a && a.__ref) || (b && b.__ref)) return this.ptrOp(op, a, b);
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/':
        if (b === 0) throw new VmError('除以 0：请检查除数是否可能为零', this.line);
        return isFloat ? a / b : Math.trunc(a / b);
      case '%':
        if (b === 0) throw new VmError('对 0 取余', this.line);
        return a % b;
      case '<<': return a << b;
      case '>>': return a >> b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '==': return a === b ? 1 : 0;
      case '!=': return a !== b ? 1 : 0;
      case '<': return a < b ? 1 : 0;
      case '>': return a > b ? 1 : 0;
      case '<=': return a <= b ? 1 : 0;
      case '>=': return a >= b ? 1 : 0;
      default: throw new VmError('暂不支持的运算符 ' + op, this.line);
    }
  };

  /* 事件队列：按绝对虚拟时间排序，时间推进时逐条触发。
     句子的时间粒度是平均 5 µs，但事件可以落在更细的点上（SPI 的 1.33 µs 半周期）。 */
  VM.prototype.scheduleEvent = function (t, fn) {
    var ev = this.events, i = ev.length;
    while (i > 0 && ev[i - 1].t > t) i--;
    ev.splice(i, 0, { t: t, fn: fn });
  };
  VM.prototype.advanceTime = function (ms) {
    var end = this.vtime + ms;
    while (this.events.length && this.events[0].t <= end) {
      var e = this.events.shift();
      if (e.t > this.vtime) this.vtime = e.t;
      try {
        e.fn();
      } catch (err) {
        this.error = '定时事件出错：' + (err && err.message ? err.message : err);
        this.done = true;
        return;
      }
    }
    this.vtime = end;
  };

  /* 驱动一帧：最多 stepsBudget 条语句、timeBudget 毫秒虚拟时间 */
  VM.prototype.pump = function (stepsBudget, timeBudget, shouldStop) {
    var steps = 0, timeUsed = 0;
    while (steps < stepsBudget && !this.done && !this.error) {
      if (this.waitMs > 0) {
        var remaining = timeBudget - timeUsed;
        if (remaining <= 0) break;
        var c = Math.min(this.waitMs, remaining);
        this.waitMs -= c;
        this.advanceTime(c);
        timeUsed += c;
        if (this.waitMs > 0.0001) break;
        this.waitMs = 0;
      }
      var r;
      try {
        r = this.gen.next();
      } catch (e) {
        this.error = e instanceof VmError ? e.toString() : ('运行出错：' + (e.message || e));
        this.done = true;
        break;
      }
      if (r.done) { this.done = true; break; }
      steps++;
      if (r.value && r.value.wait !== undefined) this.waitMs = r.value.wait;
      /* 断点/单步：每执行完一条语句问一次要不要停，停的位置是“下一条语句执行前” */
      if (shouldStop && shouldStop(this)) {
        return { steps: steps, timeUsed: timeUsed, stopped: true };
      }
    }
    return { steps: steps, timeUsed: timeUsed, stopped: false };
  };

  /* ---------------- 工程级编译：逐文件解析 + 链接 ---------------- */
  function baseName(p) { return String(p).split('/').pop(); }
  function cmpName(a, b) {
    return String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  }
  function rankOf(p) { return /(^|\/)main\.c$/i.test(p) ? 1 : 0; }

  function walkAst(node, fn) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(function (x) { walkAst(x, fn); }); return; }
    fn(node);
    Object.keys(node).forEach(function (k) { walkAst(node[k], fn); });
  }
  function shiftLines(ast, offset) {
    walkAst(ast, function (n) {
      if (typeof n.line === 'number' && n.line > 0) n.line += offset;
    });
  }
  function renameSymbols(ast, nameMap) {
    if (!Object.keys(nameMap).length) return;
    walkAst(ast, function (n) {
      if (n.t === 'id' && nameMap[n.v]) n.v = nameMap[n.v];
      else if (n.t === 'call' && nameMap[n.name]) n.name = nameMap[n.name];
      else if ((n.t === 'func' || n.t === 'sbit' || n.t === 'sfr') && nameMap[n.name]) n.name = nameMap[n.name];
      else if (n.t === 'globaldecl' && n.vars) {
        n.vars.forEach(function (v) { if (nameMap[v.name]) v.name = nameMap[v.name]; });
      }
    });
  }

  /* 把一个 .c 展开成翻译单元：工程内的 #include "x.h" 就地展开，
     同一头文件在一个单元里只展开一次；系统头留空行占位。
     每行都记着它在原文件里的行号，编译错误才能定位回具体文件。 */
  function expandUnit(file, files) {
    var byPath = {}, byBase = {};
    files.forEach(function (f) {
      if (!/\.h$/i.test(f.path)) return;
      byPath[f.path] = f;
      var b = baseName(f.path).toLowerCase();
      if (!byBase[b]) byBase[b] = f;
    });
    var out = [], map = [], seen = {}, missing = [];
    function pushLine(text, f, line) { out.push(text); map.push({ file: f, line: line }); }
    function walk(f, depth) {
      if (depth > 8) return;
      String(f.content == null ? '' : f.content).replace(/\r\n?/g, '\n').split('\n').forEach(function (row, i) {
        var m = /^\s*#\s*include\s*([<"])([^>"]+)[>"]/.exec(row);
        if (!m) { pushLine(row, f.path, i + 1); return; }
        var hit = byPath[m[2]] || byBase[baseName(m[2]).toLowerCase()];
        if (!hit) {
          pushLine('', f.path, i + 1);
          /* 引号头找不到是错误；尖括号头只有内置系统头可以放行，
             自定义头（headfile.h、led.h 等）找不到也必须报错。 */
          if (m[1] === '"' || !isSystemHeader(m[2])) {
            missing.push({ file: f.path, line: i + 1, name: m[2] });
          }
          return;
        }
        if (seen[hit.path]) { pushLine('', f.path, i + 1); return; }
        seen[hit.path] = 1;
        pushLine('/* ===== ' + hit.path + ' ===== */', f.path, i + 1);
        walk(hit, depth + 1);
      });
    }
    walk(file, 0);
    return { path: file.path, src: out.join('\n'), lines: out.length, map: map, missing: missing };
  }

  /* files: [{path, content}] → 可执行的合并 AST。
     static 符号按文件改名隔离；重名定义报错；调用没有定义的函数按硬错误处理。 */
  function compileProject(files) {
    var srcs = (files || []).filter(function (f) { return /\.(c|inc)$/i.test(f.path); });
    srcs.sort(function (a, b) { return rankOf(a.path) - rankOf(b.path) || cmpName(a.path, b.path); });
    var units = [], errors = [], warnings = [], map = [], body = [], offset = 0;

    srcs.forEach(function (f, i) {
      var u = expandUnit(f, files);
      u.idx = i;
      try {
        u.ast = parseUnit(u.src);
      } catch (e) {
        var ln = (e && e.line) || 0;
        var r = u.map[ln - 1];
        errors.push({ file: f.path, line: r ? r.line : ln, msg: e && e.message ? e.message : String(e) });
        u.ast = null;
      }
      units.push(u);
    });

    units.forEach(function (u) {
      if (u.ast) {
        var statics = {};
        u.ast.body.forEach(function (d) {
          if (d.t === 'func' && d.stat) statics[d.name] = 1;
          if (d.t === 'globaldecl') d.vars.forEach(function (v) { if (v.stat) statics[v.name] = 1; });
        });
        var nameMap = {};
        Object.keys(statics).forEach(function (n) { nameMap[n] = n + '$' + u.idx; });
        renameSymbols(u.ast, nameMap);
        shiftLines(u.ast, offset);
      }
      map = map.concat(u.map);
      offset += u.lines;
      if (u.ast) u.ast.body.forEach(function (d) { body.push(d); });
    });

    function where(line) {
      var r = map[(line || 0) - 1];
      return r ? { file: r.file, line: r.line } : { file: '', line: line || 0 };
    }

    var defined = {};
    function declare(name, loc, kind) {
      if (!name) return;
      if (defined[name]) {
        var hint = /\.h$/i.test(loc.file)
          ? '（定义写在头文件里，会被每个包含它的 .c 各复制一份；把定义放回 .c，头文件里只留 extern 声明）'
          : '';
        errors.push({
          file: loc.file, line: loc.line,
          msg: kind + '「' + name + '」重复定义：' + loc.file + '(' + loc.line + ') 与 '
            + defined[name].file + '(' + defined[name].line + ')' + hint
        });
        return;
      }
      defined[name] = loc;
    }
    var regKey = {};
    var externRef = {};
    var drop = [];
    body.forEach(function (d) {
      if (d.t === 'func') {
        declare(d.name, where(d.line), '函数');
      } else if (d.t === 'globaldecl') {
        var lg = where(d.line);
        d.vars.forEach(function (v) {
          if (v.ext) {
            /* extern 只是声明，不进定义表；最后再检查有没有人真的定义它 */
            externRef[v.name] = lg;
            drop.push(d);
            return;
          }
          declare(v.name, lg, '变量');
        });
      } else if (d.t === 'sbit' || d.t === 'sfr') {
        var ls = where(d.line);
        var key = d.t === 'sbit' ? ('sbit ' + d.port + '^' + d.bit) : ('sfr ' + d.name);
        if (regKey[d.name] !== undefined) {
          /* 头文件被多个 .c 包含时，同一条 sbit 会出现很多次，属于重复声明 */
          if (regKey[d.name] !== key) {
            errors.push({
              file: ls.file, line: ls.line,
              msg: '寄存器「' + d.name + '」在两处定义不一致：' + ls.file + '(' + ls.line + ') 与 '
                + defined[d.name].file + '(' + defined[d.name].line + ')'
            });
          }
          drop.push(d);
          return;
        }
        regKey[d.name] = key;
        declare(d.name, ls, '寄存器位');
      }
    });
    if (drop.length) {
      body = body.filter(function (d) { return drop.indexOf(d) < 0; });
    }

    var missSeen = {};
    units.forEach(function (u) {
      (u.missing || []).forEach(function (mi) {
        var key = mi.file + ':' + mi.name;
        if (missSeen[key]) return;
        missSeen[key] = 1;
        errors.push({ file: mi.file, line: mi.line, msg: '找不到头文件「' + mi.name + '」' });
      });
    });

    Object.keys(externRef).forEach(function (n) {
      if (defined[n]) return;
      errors.push({
        file: externRef[n].file, line: externRef[n].line,
        msg: '变量「' + n + '」声明为 extern，但工程里没有它的定义'
      });
    });

    if (!defined.main) {
      errors.push({ file: 'main.c', line: 0, msg: '没有找到 main 函数：工程里需要一个 void main() 作为入口' });
    }

    var builtin = {};
    Object.keys(BUILTINS).forEach(function (n) { builtin[n] = 1; });
    /* 局部函数指针也是“可调用名字”，链接检查不能把它当成缺失函数。 */
    var localFnPtr = {};
    body.forEach(function (d) {
      walkAst(d, function (n) {
        if (n.t === 'decl' && n.vars) {
          n.vars.forEach(function (v) { if (v.type && v.type.fnPtr) localFnPtr[v.name] = 1; });
        }
      });
    });
    var warned = {};
    body.forEach(function (d) {
      walkAst(d, function (n) {
        if (n.t !== 'call' || !n.name) return;
        if (defined[n.name] || builtin[n.name] || localFnPtr[n.name] || warned[n.name]) return;
        warned[n.name] = 1;
        var w = where(n.line);
        errors.push({
          file: w.file, line: w.line,
          msg: '函数「' + n.name + '」没有定义；链接阶段会失败，运行到这一句也会出错'
        });
      });
    });

    return {
      ast: { t: 'program', body: body },
      map: map, units: units, errors: errors, warnings: warnings, count: srcs.length
    };
  }

  /* 单独编译一个 .c：预处理 + 词法 + 语法，返回 AST。
     供工程的「逐文件编译 → 链接」流程使用。 */
  function parseUnit(src) {
    return new Parser(tokenize(preprocess(src))).parseProgram();
  }

  /* 把整个工程压成一个翻译单元：工程内的头文件按包含顺序各展开一次，
     源文件排在后面（main.c 最后）。引脚板那套精简解释器只认单个文件，
     用这个函数喂它，就不必再复制一份工程级链接器。
     它不做 static 改名、也不查重复定义，所以只适合教学规模的小工程；
     调用方应先 parseUnit() 试一遍，解析失败就退回当前文件。 */
  function flattenProject(files) {
    var list = (files || []).filter(function (f) { return /\.(c|h|inc)$/i.test(f.path); });
    var byPath = {}, byBase = {};
    list.forEach(function (f) {
      if (!/\.h$/i.test(f.path)) return;
      byPath[f.path] = f;
      var b = baseName(f.path).toLowerCase();
      if (!byBase[b]) byBase[b] = f;
    });
    var out = [], seenH = {}, seenReg = {};
    function emit(f) {
      out.push('/* ===== ' + f.path + ' ===== */');
      String(f.content == null ? '' : f.content).replace(/\r\n?/g, '\n').split('\n').forEach(function (row) {
        var inc = /^\s*#\s*include\s*"([^"]+)"/.exec(row);
        if (inc) {
          var hit = byPath[inc[1]] || byBase[baseName(inc[1]).toLowerCase()];
          if (hit) { emitHeader(hit, 0); return; }
          out.push('');
          return;
        }
        /* 头文件被多个 .c 包含时 sbit / sfr 会重复声明，按声明内容去重 */
        var reg = /^\s*(?:sbit|sfr)\s+([^;]+);/.exec(row);
        if (reg) {
          var key = reg[1].replace(/\s+/g, '');
          if (seenReg[key]) { out.push(''); return; }
          seenReg[key] = 1;
        }
        out.push(row);
      });
    }
    function emitHeader(h, depth) {
      if (!h || depth > 8 || seenH[h.path]) return;
      seenH[h.path] = 1;
      emit(h);
    }
    list.filter(function (f) { return /\.h$/i.test(f.path); }).forEach(function (h) { emitHeader(h, 0); });
    var srcs = list.filter(function (f) { return !/\.h$/i.test(f.path); });
    srcs.sort(function (a, b) { return rankOf(a.path) - rankOf(b.path) || cmpName(a.path, b.path); });
    srcs.forEach(function (f) { emit(f); });
    return out.join('\n');
  }

  return { VM: VM, VmError: VmError, preprocess: preprocess, tokenize: tokenize,
           parseUnit: parseUnit, compileProject: compileProject, flattenProject: flattenProject,
           core: MCS51_CORE, cores: CORES, coreList: CORE_LIST,
           defaultChipId: DEFAULT_CHIP_ID, resolveCore: resolveCore,
           builtinNames: Object.keys(BUILTINS),
           sfrNames: SFR_NAMES.slice(), bitNames: Object.keys(BIT_ALIAS) };
});
