/* ARM Thumb 最小核回归：复位向量、ALU、存储器访问、分支、PUSH/POP、BL、异常出口。
   这一层只验证指令语义，不代表完整 STM32；外设与异常在后续阶段接入。 */
const fs = require('fs');
const path = require('path');

function load(file) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'window', 'self',
    fs.readFileSync(path.join(__dirname, 'src', file), 'utf8'))(mod, mod.exports, {}, {});
  return mod.exports;
}
const ARM = load('arm.js');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}

const FLASH = 0x08000000;

function image(words, data) {
  const bytes = new Uint8Array(0x200);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(0, 0x20005000, true);       /* 初始 SP */
  dv.setUint32(4, FLASH + 0x101, true);    /* 复位向量，Thumb 位 */
  for (let i = 0; i < words.length; i++) dv.setUint16(0x100 + i * 2, words[i], true);
  if (data) {
    for (const [off, value] of data) dv.setUint32(off, value, true);
  }
  return bytes;
}

function vmWith(words, data) {
  const vm = new ARM.ThumbCore();
  vm.loadImage(image(words, data));
  vm.reset();
  return vm;
}

/* ---------- 复位 ---------- */
{
  const vm = vmWith([0x2005]);
  ok(vm.get(13) === 0x20005000, '复位从向量表取初始 SP：0x20005000');
  ok(vm.get(15) === FLASH + 0x100, '复位向量去掉 Thumb 位后 PC=0x08000100');
  ok(vm.cycles === 0 && !vm.error, '复位后周期归零、无错误');
}

/* ---------- 8 位立即数 ALU ---------- */
{
  const vm = vmWith([0x2005, 0x3003, 0x3808, 0x2801]);
  vm.step();
  ok(vm.get(0) === 5, 'MOVS r0,#5');
  vm.step();
  ok(vm.get(0) === 8, 'ADDS r0,#3 → 8');
  vm.step();
  ok(vm.get(0) === 0 && vm.z && !vm.n, 'SUBS r0,#8 → 0，Z=1');
  vm.step();
  ok(vm.z === false && vm.n === true && vm.c === false, 'CMP r0,#1：0-1 借位，N=1、C=0、Z=0');
  ok(vm.cycles === 4, '四条 ALU 指令合计 4 个估算周期');
}

/* ---------- 寄存器加法与进位/溢出 ---------- */
{
  const vm = vmWith([0x2180, 0x2280, 0x1888]);   /* MOVS r1,#0x80; MOVS r2,#0x80; ADDS r0,r1,r2 */
  vm.run(3);
  ok(vm.get(0) === 0x100 && !vm.v, 'ADDS r0,r1,r2：0x80+0x80=0x100，同号相加不进符号位，V=0');
}

/* ---------- LDR 字面量 ---------- */
{
  /* 0x4801: LDR r0,[pc,#4]；数据放在 0x108 */
  const vm = vmWith([0x4801], [[0x108, 0x12345678]]);
  vm.step();
  ok(vm.get(0) === 0x12345678, 'LDR 字面量按 PC 对齐后取数：0x12345678');
}

/* ---------- STR/LDR 字偏移 ---------- */
{
  const words = [
    0x4802,   /* LDR r0,[pc,#8] → 数据在 0x10C */
    0x4903,   /* LDR r1,[pc,#12] → 0x20000000 */
    0x6008,   /* STR r0,[r1,#0] */
    0x680A    /* LDR r2,[r1,#0] */
  ];
  const vm = vmWith(words, [[0x10C, 0xA5A55A5A], [0x110, 0x20000000]]);
  vm.run(4);
  ok(vm.read32(0x20000000) === 0xA5A55A5A, 'STR 把字写进 SRAM');
  ok(vm.get(2) === 0xA5A55A5A, 'LDR 从 SRAM 读回同一个字');
}

/* ---------- PUSH/POP ---------- */
{
  const vm = vmWith([0x2007, 0xB401, 0x2000, 0xBC01]);  /* MOVS r0,#7; PUSH {r0}; MOVS r0,#0; POP {r0} */
  const sp0 = vm.get(13);
  vm.step();
  vm.step();
  ok(vm.get(13) === sp0 - 4, 'PUSH {r0} 让 SP 减 4');
  vm.step();
  vm.step();
  ok(vm.get(0) === 7 && vm.get(13) === sp0, 'POP {r0} 恢复 r0=7 与 SP');
}

/* ---------- 条件分支循环 ---------- */
{
  const words = [
    0x2000,   /* 0x100 MOVS r0,#0 */
    0x2103,   /* 0x102 MOVS r1,#3 */
    0x3001,   /* 0x104 ADDS r0,#1 */
    0x3901,   /* 0x106 SUBS r1,#1 */
    0xD1FC    /* 0x108 BNE 0x104：偏移以 PC=0x10C 为基准，-8 */
  ];
  const vm = vmWith(words);
  vm.run(11);
  ok(vm.get(0) === 3 && vm.get(1) === 0, 'BNE 循环执行三次：r0=3、r1=0');
  ok(vm.z === true, '最后一次 SUBS 结果为 0，Z=1');
}

/* ---------- CBZ ---------- */
{
  const words = [
    0x2000,   /* 0x100 MOVS r0,#0 */
    0xB100,   /* 0x102 CBZ r0, +0（PC=0x106，跳过 0x104） */
    0x2109,   /* 0x104 MOVS r1,#9（应被跳过） */
    0x2205    /* 0x106 MOVS r2,#5 */
  ];
  const vm = vmWith(words);
  vm.run(4);
  ok(vm.get(1) === 0, 'CBZ 在 r0=0 时跳过下一条');
  ok(vm.get(2) === 5, '跳过后继续执行 r2=5');
}

/* ---------- BL ---------- */
{
  const words = [0xF000, 0xF802];   /* BL +4，目标 0x108 */
  const vm = vmWith(words);
  vm.step();
  ok(vm.get(15) === FLASH + 0x108, 'BL 跳到 0x08000108');
  ok(vm.get(14) === (FLASH + 0x104) + 1, 'BL 把返回地址写进 LR，并置 Thumb 位');
}

/* ---------- STM/LDM ---------- */
{
  const words = [
    0x4804,   /* LDR r0,[pc,#16] → 0x20000000 */
    0x4601,   /* MOV r1,r0 */
    0x2211,   /* MOVS r2,#0x11 */
    0x2311,   /* MOVS r3,#0x11 */
    0xC10C,   /* STM r1!,{r2,r3} */
    0x4605,   /* MOV r5,r0（另一路基址从同一地址读） */
    0xCD18    /* LDM r5!,{r3,r4} */
  ];
  const vm = vmWith(words, [[0x114, 0x20000000]]);
  vm.run(7);
  ok(vm.get(3) === 0x11 && vm.get(4) === 0x11, 'STM/LDM 一次存取两个字');
  ok(vm.get(5) === 0x20000008, 'LDM 带写回：基址前进 8 字节');
}

/* ---------- 未实现指令给出地址 ---------- */
{
  const vm = vmWith([0xDE00]);   /* UDF 仍然未实现 */
  vm.step();
  ok(!!vm.error && vm.error.addr === FLASH + 0x100, '未实现指令在错误里带上 PC 地址');
  ok(/UDF/.test(vm.error.message), '错误信息说明是未定义指令');
}

/* ---------- 0xBF00 是 NOP，不是未实现 ---------- */
{
  const vm = vmWith([0xBF00, 0x2107]);
  vm.step();
  ok(!vm.error, '0xbf00 按 NOP 执行');
  vm.step();
  ok(vm.get(1) === 7, 'NOP 之后的下一条照常执行');
}

/* ---------- 0xAF00 是 ADD r7, SP, #0，不是 PC 相对 ADR ---------- */
{
  const vm = vmWith([0xAF00]);   /* 编译器给帧指针的标准开场 */
  vm.set(13, 0x20005000);
  vm.step();
  ok(vm.get(7) === 0x20005000, 'ADD r7, SP, #0 取的是 SP，不是 PC');
  const vm2 = vmWith([0xA702]);  /* ADR r7, [pc, #8] */
  vm2.step();
  ok(vm2.get(7) === FLASH + 0x10C, 'ADR 仍然按 PC 对齐后加偏移');
}

/* ---------- 32 位立即数展开（真实编译器产物用到的三种形状） ---------- */
{
  const words = [
    0xF04F, 0x6200,   /* mov.w r2, #0x08000000 */
    0xF04F, 0x5200,   /* mov.w r2, #0x20000000 */
    0xF043, 0x7380,   /* orr.w r3, r3, #0x01000000 */
    0xF043, 0x7300    /* orr.w r3, r3, #0x02000000 */
  ];
  const vm = vmWith(words);
  vm.step();
  ok(vm.get(2) === 0x08000000, 'mov.w 立即数按 imm3 旋转：0x08000000');
  vm.r[15] = FLASH + 0x104;
  vm.step();
  ok(vm.get(2) === 0x20000000, 'mov.w 立即数按 imm3 旋转：0x20000000');
  vm.r[15] = FLASH + 0x108;
  vm.set(3, 0);
  vm.step();
  ok(vm.get(3) === 0x01000000, '旋转量含 imm8 最高位：0x01000000');
  vm.r[15] = FLASH + 0x10C;
  vm.set(3, 0);
  vm.step();
  ok(vm.get(3) === 0x02000000, 'imm8 最高位为 0：0x02000000');
}

/* ---------- MOVW 的 i 位不能漏 ---------- */
{
  const vm = vmWith([0xF646, 0x0268]);   /* movw r2, #0x6868 */
  vm.step();
  ok(vm.get(2) === 0x6868, 'MOVW 带上 i 位拼出 0x6868');
}

/* ---------- CMP.W 立即数（i=1 的数据处理） ---------- */
{
  const vm = vmWith([0xF5B3, 0x6F00, 0xBF00]);   /* cmp.w r3, #0x800 */
  vm.set(3, 0x800);
  vm.step();
  ok(vm.z === true && !vm.error, 'cmp.w 立即数相等时置 Z');
}

/* ---------- UBFX / SBFX ---------- */
{
  const vm = vmWith([0xF3C3, 0x030B, 0xF343, 0x0303]);
  vm.set(3, 0x12345ABC);
  vm.step();
  ok(vm.get(3) === 0xABC, 'ubfx 取低 12 位');
  vm.r[15] = FLASH + 0x104;
  vm.set(3, 0x00000008);
  vm.step();
  ok(vm.get(3) === 0xFFFFFFF8, 'sbfx 取 4 位并按符号扩展');
}

/* ---------- 未映射地址 ---------- */
{
  const words = [
    0x4801,   /* LDR r0,[pc,#4] → 0x40000000 */
    0x6801    /* LDR r1,[r0,#0] */
  ];
  const vm = vmWith(words, [[0x108, 0x40000000]]);
  vm.run(2);
  ok(!!vm.error && /外设尚未建模/.test(vm.error.message), '访问未建模外设报错，不会静默读到 0');
}

/* ---------- SVC 作为后续异常入口 ---------- */
{
  const vm = vmWith([0xDF00]);
  vm.step();
  ok(vm.svcPending && vm.halted && !vm.error, 'SVC 先挂起并停机，等异常模型接入');
}

console.log('\nARM Thumb 最小核回归：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);