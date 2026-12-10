# 多芯片架构约定

> 状态：草案 v0.3（STC15 内核、IDE 型号切换、引脚板同步已落地）
> 基线：v1.7.0（51 完备版）
> 日期：2026-12-02
> 范围：架构约定 + 第一颗新增芯片的内核、工程绑定与界面切换；“只读查看 / diff 迁移”仍待实现

## 1. 目标

这个项目以后会增加更多芯片。目标不是“每来一颗芯片就复制一套页面”，而是：

- 一个 IDE 外壳、一套项目格式、一套串口/示波器/引脚板。
- 一个指令集一套解释器；同一指令集下的芯片只换描述表。
- 芯片、开发板、外设三者解耦。
- 新增芯片主要是加数据、加测试、加文档，而不是改引擎。
- 老项目、老芯片的行为不能被静默改变。

明确不做：

- 不做 cycle-accurate 的全芯片仿真。
- 不追求一次覆盖某颗芯片的全部外设。
- 不做“万能仿真平台”的过度抽象。
- 不为每颗芯片复制 `vm15.js` 或独立 `stc15.html`。
- 不把 STM32 这类不同指令集硬塞进 8051 的 SFR 表。

## 2. 三层模型

```text
┌──────────────────────────────────────────────┐
│ UI 外壳 / 项目格式 / 串口 / 示波器 / 引脚板    │
└──────────────────────┬───────────────────────┘
                       │ chipId + boardId
┌──────────────────────▼───────────────────────┐
│ Board Profile（板级）：引脚、接线、外设绑定     │
└──────────────────────┬───────────────────────┘
                       │ 逻辑引脚 / 总线
┌──────────────────────▼───────────────────────┐
│ Chip Model（芯片）：SFR、定时器、向量、引脚复用 │
└──────────────────────┬───────────────────────┘
                       │ 读写寄存器 / 步进
┌──────────────────────▼───────────────────────┐
│ ISA Core（指令集）：8051 / ARM Cortex-M        │
└──────────────────────────────────────────────┘
```

四个概念要分清：

| 概念 | 例子 | 职责 |
| --- | --- | --- |
| ISA Core | 8051、ARM Cortex-M | 取指、译码、执行、基本时序 |
| Chip Model | STC89C52RC、STC15F2K60S2、STC12C5A60S2、STC8A8K64S4A12、STM32F103C8T6 | 内存、SFR、定时器、向量、引脚复用 |
| Board Profile | McuLab 开发板、STM32F103 完整开发板（28 项板载资源） | 板上有哪些器件、逻辑引脚怎么接 |
| Peripheral Model | LCD1602、LCD12864、DS18B20、AT24C02、NRF24L01 | 器件行为，不关心主控型号 |

关键约束：

- **Chip Model 不认识 LCD。**
- **Board Profile 不认识 SFR 地址。**
- **Peripheral Model 不出现 `if (chip === 'stc15')`。**
- **ISA Core 不出现具体芯片名字。**

## 3. 当前基线

v1.7.0 的现状：

- `src/vm.js` 里的 `MCS51_CORE` 已经集中了 89C52 的型号、主频、端口、SFR、位别名、T0/T1 和向量。
- 但 `VM` 构造函数、`serviceTimers`、`readTimerByte`、`writeTimerByte`、`writeBitAlias`、`writeSfr` 仍然直接写死 `T0/T1`、`TCON/TMOD` 和 P0～P3。
- `src/app.js` 的 `build()` 直接 `new C51.VM('', hw, unit.ast)`，界面也直接写死 `Build target 'STC89C52RC'`。
- `src/hardware.html` 同样直接构造 `VM`，并自己维护一套开发板状态。
- `src/hw.js` 的 `createHardware()` 是外设模型入口，外设通过 `hw.syncAll(vm)` 和端口变化推进。

结论：当前结构适合一颗芯片，第二颗芯片之前必须先抽出“芯片描述表”，但不能顺手重写整个引擎。

## 4. ISA Core 契约

### 4.1 注册表

在 `src/vm.js` 内增加一个只读注册表：

```js
var CORES = {
  stc89c52rc: MCS51_CORE,
  stc15f2k60s2: STC15_CORE   // 第二阶段才加
};
```

导出：

```js
C51.cores          // 注册表
C51.core           // 默认核心，保持向旧代码兼容
C51.resolveCore(id) // 找不到时给出明确错误，不静默回退
```

`C51.core` 必须继续指向 89C52，现有测试和外部代码不需要改。

### 4.2 构造参数

保持现有三参数调用不变，增加可选第四参数：

```js
new C51.VM(source, hw, ast, { chipId: 'stc15f2k60s2' })
```

不传 `chipId` 时等价于 `stc89c52rc`。`VM` 实例上至少暴露：

- `vm.chipId`
- `vm.core`
- `vm.vtime`（虚拟毫秒）
- `vm.waitMs`
- `vm.done`
- `vm.error`
- `vm.gen`（现有生成器）
- `vm.readPort(name)` / `vm.writePort(name, value)`（若当前没有公开，按现有内部方法整理）
- `vm.readSfr(name)` / `vm.writeSfr(name, value)`（同上）

### 4.3 引擎与芯片的边界

引擎负责：

- 解析后的语句执行。
- 端口读写、SFR 读写、位别名。
- 定时器计数与中断调度。
- 串口、外部中断的通用调度。

芯片描述表负责：

- 有哪些端口、哪些 SFR、哪些位别名。
- 定时器有哪些、分频位在哪、重装方式、中断向量。
- 外部中断引脚和标志位。
- 时钟频率、机器周期。
- 能力开关和工具链信息。

如果某个行为只有一颗芯片有，优先做成描述表字段；只有确实无法数据化时才加 `quirks` 小钩子。禁止在 `serviceTimers` 里堆 `if (chipId === ...)`。

## 5. Chip Model 字段

建议的最小字段：

```js
{
  id: 'stc15f2k60s2',
  name: 'STC15F2K60S2',
  family: '8051',
  isa: 'mcs51',
  clockHz: 12000000,
  ports: ['P0', 'P1', 'P2', 'P3', 'P4', 'P5'],
  sfrNames: [...],
  bitAlias: {...},
  vectors: [
    { n: 0, name: 'INT0' },
    { n: 1, name: 'T0' },
    { n: 2, name: 'INT1' },
    { n: 3, name: 'T1' },
    { n: 4, name: 'UART' },
    { n: 12, name: 'T2' }
  ],
  timers: {...},
  externals: [...],
  uartVec: 4,
  caps: {
    gpio: true,
    timers: ['T0', 'T1', 'T2'],
    uart: 1,
    adc: false,
    pwm: false,
    spi: false,
    i2c: false,
    eeprom: false
  },
  toolchain: {
    compiler: 'keil-c51',
    download: 'stc-isp',
    targetLabel: 'STC15F2K60S2'
  },
  notes: '教学级模型，非 cycle-accurate'
}
```

### 5.1 定时器描述

定时器不能只写“有 T2”，要写清楚引擎需要的差异：

```js
timers: {
  T0: {
    idx: 0, th: 'TH0', tl: 'TL0',
    tfBit: 0x20, etBit: 0x02, vec: 1,
    divBit: 0x80,          // AUXR.T0x12；没有则为 null
    runBit: 0x10,          // TCON.TR0
    mode: 'tmod'
  },
  T1: {
    idx: 1, th: 'TH1', tl: 'TL1',
    tfBit: 0x80, etBit: 0x08, vec: 3,
    divBit: 0x40,
    runBit: 0x40,
    mode: 'tmod'
  },
  T2: {
    th: 'T2H', tl: 'T2L',
    tfBit: 0, etBit: 0x04, etReg: 'IE2', vec: 12,
    divBit: 0x04,          // AUXR.T2x12
    runBit: 0x10,          // AUXR.T2R
    mode: 'auto-reload'
  }
}
```

约定：

- `divBit` 为空表示固定 12T。
- `runBit` 的宿主寄存器由描述表说明（TCON 或 AUXR）。
- 自动重装定时器的初值来自 `TH/TL`，溢出后重新装载。
- 中断向量号必须来自描述表，UI 不再写死 `[0,1,2,3,4]`。
- 定时器溢出标志位为 `0` 表示该定时器没有可写的 TF 位（例如 T2 的 TF2 不在 TCON 中）；引擎按描述表处理，不硬编码。

### 5.2 SFR 与位别名

- `sfrNames` 是“没有 `#include` 也能直接用的名字”。
- `bitAlias` 是“位名 → [字节寄存器, 位号]”。
- 非位寻址寄存器上的教学别名（例如 `ET2`）必须标注为“教学别名”，不能假装它和真实位寻址完全一致。
- 直接写寄存器（如 `AUXR = 0x80`）和写位别名（如 `T0x12 = 1`）必须走同一条副作用路径。

### 5.3 能力开关

`caps` 是 UI、导出器、文档的共同事实来源：

- 定时器下拉只显示 `caps.timers`。
- 中断向量提示来自 `vectors`。
- ADC/PWM/SPI 未实现时，界面显示“该型号暂未实现”，而不是静默失败。
- 导出说明按 `toolchain` 生成，不写“通用 C51”。

## 6. Board Profile 字段

Board Profile 描述“板子”，不描述“芯片”：

```js
{
  id: '51lab',
  name: 'McuLab 开发板',
  supportedChips: ['stc89c52rc', 'stc15f2k60s2'],
  pins: {
    'P1.0': { net: 'LCD_D4' },
    'P1.1': { net: 'LCD_D5' },
    'P3.0': { net: 'RXD' },
    'P3.1': { net: 'TXD' }
  },
  peripherals: [
    { type: 'lcd1602', pins: ['P0.0-P0.7', 'P2.5', 'P2.6', 'P2.7'] },
    { type: 'keypad4x4', pins: ['P1.0-P1.7'] }
  ]
}
```

规则：

- 同一块 McuLab 板可以挂 89C52 和 STC15；板级接线不变。
- P4/P5 这类 40 脚封装没有引出的端口，可以存在于芯片描述表，但不进入板级 `pins`。
- 未来 STM32 板是新的 Board Profile，不修改 McuLab 的引脚表。
- 换芯片时，Board Profile 不变；换板时，Chip Model 可以不变。

## 7. Peripheral Model 契约

外设模型只关心“引脚/总线发生了什么”：

- 输入：端口电平、边沿、总线字节、控制面板参数。
- 输出：端口电平、串口字节、显示状态、测量值。
- 不读取芯片型号。
- 不直接访问 SFR 地址。
- 需要时序推进的外设，使用 `vm.vtime` 或引擎提供的虚拟时间。

当前 `src/hw.js` 的 `createHardware()`、`syncAll(vm)` 和 `hw` 状态对象可以作为过渡接口保留。第二阶段不要求重写 `hw.js`；只要保证新芯片的端口读写仍然通过同一套 `vm.readPort` / `vm.writePort` 进入外设即可。

## 8. UI 外壳契约

### 8.1 只保留一个外壳

- 一个 IDE 页面（`index.html`）。
- 一个硬件实验室页面（`hardware.html`），通过 iframe 嵌入。
- 不新增 `stc15.html`、`stm32.html` 这类按芯片复制的页面。
- 页面地址可以带 `?chip=stc15f2k60s2&board=51lab`，用于分享和调试，但不是独立页面。

### 8.2 选择与同步

- `chipId` 存在项目数据中，随 `free` 存档、分享链接和快照一起保存；不另建一份独立的“当前芯片”键。
- 旧数据没有 `chipId` 时默认 `stc89c52rc`。
- IDE 顶部的型号下拉显示 `C51.coreList`；切换不直接改值，先弹确认。
- IDE 与硬件实验室通过 `postMessage` 同步：
  - `{ type: 'hw:code', text, chipId, chipName }`：下发源码时同时下发芯片；引脚板据此选核。
  - `{ type: 'hw:chip', chipId }`：只换芯片、保留当前源码。
  - `{ type: 'hw:reset' }`：切芯后让旧 VM 失效，避免继续跑旧核。
- 两边都只认 `chipId`，不各自维护一套型号字符串；板面丝印和详情从 `C51.resolveCore(chipId).name` 派生。

### 8.3 切换芯片的语义

切换芯片不是把当前项目原地改一个 `chipId`，而是“保存旧项目，再进入新芯片上下文”。

当前已实现（v2.0.0 切芯语义）：

1. 当前工程先保存；保存失败则中止切换，下拉回退到原芯片。
2. 保存成功后，把原工程写入「快照」，名称形如 `切芯前 · 工程名 · STC89C52RC`。
3. 弹窗只给两条安全路径：
   - 新建空白工程（默认；空白 `main.c`，立即写盘）
   - 复制源码并新建（源码、文件名、分组一起带到新工程，工程名追加目标芯片名）
4. 取消不改变任何工程数据；弹窗打开时下拉先回退，避免视觉上“已经切了”。
5. 新工程/复制工程完成后同步型号下拉、Build target、功能板主控丝印、引脚板 iframe 芯片与丝印。
6. 引脚板还开着时，切芯后先下发 `hw:chip`（空白工程也能同步芯片号），再下发 `hw:code` + `hw:reset`，旧 VM 不会继续跑旧核。
7. 只读试用：用目标芯片全屏打开 `hardware.html?chip=…`，载入当前源码可运行/停止；工程、快照、`localStorage` 全程不写，退出回原工程。
8. 复制迁移预检：扫描源文件里目标核不支持的 SFR、位名和中断号，按 `文件:行` 列出（最多 14 条）；只提示不自动改写，确认后仍逐字复制。
9. 多工程槽位：注册表 `c51lab.slots.v1`，工程本体 `c51lab.project.v1.slot.<id>`；当前工作区仍是 `free`，切换先保存当前再载入目标，删除当前槽位只清 `slotId`，刷新后恢复活动槽位。快照、导入、分享不带槽位归属，上限 8 个。

当前未实现（下一步）：

- 运行中的“停止运行并切换？”确认；现在保存后会直接停止旧 VM。
- 复制迁移时的已知头文件/SFR 自动替换；现在只做预检和原样复制，不改写源码。

规则：

- 不覆盖原工程，不静默改写用户源码。
- 切换完成后停止旧 VM、作废旧编译结果，保留工程源码、引脚接线、面板配置。
- 普通瞬时外设状态会在下一次运行时按现有 `build()` 生命周期重建；不承诺跨编译保留。
- RTC、AT24C02 这类有“电池/掉电保持”语义的模型继续保留。
- 不调用会清空整块板状态的 `resetBoardState()`。
- 如果新芯片不支持当前程序用到的 SFR，编译阶段给出明确错误，不静默改写成别的寄存器。
- 刷新页面/关闭浏览器使用 `beforeunload`，与切换芯片的弹窗分开处理。

### 8.4 界面显示

- Build target 行显示当前芯片名。
- 中断向量提示来自 `vectors`。
- 自动补全的 SFR/位名来自当前芯片描述表。
- 板上主控丝印、引脚板芯片名来自 `chip.name`。
- 未实现能力置灰，并显示“暂未实现”，不显示成可用。

## 9. 项目格式与版本

项目保存时至少包含：

```js
{
  formatVersion: 1,
  chipId: 'stc89c52rc',
  boardId: '51lab',
  modelVersion: '1.7.0',
  files: [...],
  settings: {...}
}
```

规则：

- 没有 `chipId` 的旧项目按 `stc89c52rc` 打开。
- 分享链接、导入导出都携带 `chipId`，否则别人打开会跑错核。
- 新增芯片是 minor version。
- 改变已有芯片的定时/中断语义，必须升 `modelVersion` 并在 CHANGELOG 写清楚。
- 不静默改变已有芯片的行为。

## 10. 工具链

工具链属于芯片描述表，不属于 UI：

| 芯片 | 编译器 | 下载/烧录 | 说明 |
| --- | --- | --- | --- |
| STC89C52RC | Keil C51 / SDCC | STC-ISP | 现有路径 |
| STC15F2K60S2 | Keil C51 / SDCC | STC-ISP | 仍走 C51 语法，但 SFR/头文件不同 |
| STC12C5A60S2 | Keil C51 / SDCC | STC-ISP | 60 KB Flash / 1280 B SRAM；P4 切脚只在 SFR 层 |
| STC8A8K64S4A12 | Keil C51 / SDCC | STC-ISP | 2.3.12：内置运行、引脚预览、C51/SDCC 导出闭环；第一批 L4 接入 16 路 12 位 ADC（通道 15 按片内 1.344 V 基准折算）与 4 路 PCA/CCP/PWM（0～10 位 PWM 逐拍驱动引脚），第二批 L4 接入硬件 SPI（四组引脚）与串口2（`S2SM0` 单选 8/9 位，波特率来自 T2），并补 UART1 的 `P_SW1.B7:B6` 四组引脚；2.3.15 接入第 19 章 Enhanced PWM 8 通道（双翻转点、`Cn_S` 引脚切换、`PWMnHLD`、中断 22/23、故障检测）与导出宏 |
| STM32F103C8T6 | Keil MDK / CubeIDE | ST-Link | 独立 ISA，独立工程模板 |

导出器按 `toolchain` 生成 README 和工程文件；不要用一份“通用 C51”说明覆盖所有芯片。

当前实现：C51 导出按工程 `chipId` 选择器件、Flash/SRAM、寄存器文件和 README；STC15F2K60S2 生成 `STC15F2K60S2.H` 说明与 `include/REGX52.H` 兼容垫片。SDCC 包除 8051 兼容头外，还会按 `SDCC_CHIP_HEADERS` 生成 `include/STC15F2K60S2.H` / `include/STC12C5A60S2.H` 及 `STC15.H` / `STC12.H` 转发头：标准 SFR 由 `<8051.h>` 提供，扩展 SFR 与位用 `__sfr __at` / `__sbit __at` 写入。导出副本会把 `sfr` / `sbit` / `sfr16` / `interrupt` / `using` 与 `code` / `data` / `xdata` 等 C51 写法转成 SDCC 关键字，注释和字符串不改；`sfr16` 按低字节地址打包成 `__sfr16 __at (0xCDCC)`，STC15 头还会带入 `PWMC`、`PWMCH`、`PWMCL`、`PWMCKS` 和 `PWM2T1`~`PWM7CR` 扩展 RAM 宏，宏体里的 `xdata` 改成 `__xdata`；这些扩展 RAM 宏读写前需置 `P_SW2 |= 0x80`，16 位宏沿用芯片资料的 `unsigned int` 写法，SDCC 为小端，需要固定字节顺序时请改用对应的 H/L 宏。芯片头是地址表生成，不是芯片资料头逐字复制；芯片资料头文件里的其它自定义宏不会逐条搬运。已用导出器实际生成 STC12 / STC15 两套 ZIP，在 SDCC 4.0.0 上完成编译、Makefile 链接与 `packihx`，分别生成 440 B / 448 B `firmware.hex`。STC12 的 P4.0~P4.3 仍在 SFR 与引脚标签层，40 脚封装不新增排针。STC-ISP 6.86 默认把头文件装在 `C51\INC\STC`；Keil 默认只查 `C51\INC`，C318 时需把该子目录加入 Include Paths，或把 `STC15.H` / `STC15F2K60S2.H` 复制到 `C51\INC`。

## 11. 测试策略

### 11.1 分层

| 层 | 测什么 | 例子 |
| --- | --- | --- |
| Core conformance | 指令集本身 | 8051 指令、位操作、中断返回 |
| Chip descriptor | 芯片差异 | STC15 T2 自动重装、AUXR 1T、向量 12 |
| Board integration | 板级接线 | LCD1602、矩阵键盘、NRF24L01 |
| UI contract | 选择/同步/迁移 | 切芯、刷新、分享链接 |
| Project migration | 老项目 | 没有 chipId 时默认 89C52 |

### 11.2 每颗芯片的最小验收套件

新芯片至少通过：

1. 启动 + GPIO 点灯。
2. T0 1ms 中断，12T 和 1T 各一次，示波器周期正确。
3. T1 或 T2 自动重装，验证重装值和中断号。
4. UART 回环。
5. 一个板级外设（LCD1602 / DS18B20 / AT24C02 任选）。
6. 复位值、SFR 读写、端口上电状态断言。

没有这组测试，不进入 README 的支持矩阵。

### 11.3 回归规则

- 现有 135 条 VM 断言必须能在显式 `chipId: 'stc89c52rc'` 下全绿。
- 不传 `chipId` 的旧调用也必须全绿，证明默认路径没变。
- 新增芯片测试放独立文件（例如 `test-chip.js`），不把 89C52 的断言改写成条件分支。
- 测试打标签：`@core`、`@chip`、`@board`、`@peripheral`；不做全排列组合。

## 12. 支持级别

对外不要只说“支持/不支持”，建议四级：

| 级别 | 含义 | 验收 |
| --- | --- | --- |
| L1 核心 | 启动、GPIO、基本指令 | 点灯、端口读写 |
| L2 定时器/中断 | T0/T1/T2、外部中断 | 定时中断、向量正确 |
| L3 串口/总线 | UART、I2C、SPI | 回环、读写外设 |
| L4 模拟/高级 | ADC、PWM、比较器、EEPROM | 实测波形/数值 |

README 放“芯片 × 能力”矩阵，UI 显示当前芯片的支持级别。这样不会因为“能选 STC15”就误以为 ADC 也能跑。

## 13. 加一颗芯片的步骤

1. 从数据手册摘出：内存、SFR 地址、位寻址、向量、定时器、时钟、引脚复用。
2. 写 `chips/<id>.js` 描述表，先不改引擎。
3. 跑核心回归；如果必须改引擎，先补 core 测试，再改。
4. 复用现有 Board Profile；只有封装/接线不同才新建板级描述。
5. 接 UI 选择器、Build target、向量提示、自动补全。
6. 跑最小验收套件 + 浏览器 1440/390 验收。
7. 写 `docs/chips/<id>.md`：已实现、未实现、已知偏差、测试证据。
8. 更新 README 支持矩阵和 CHANGELOG。
9. minor version 发布；不改旧芯片语义。

## 14. 目录与构建演进

第一阶段（当前）不拆文件：

- 保留 `src/vm.js` 单文件。
- 在文件内增加 `CORES` 注册表和 `STC15_CORE` 数据。
- 保留 `C51.core` 默认导出。
- 构建仍是 `build.py` 拼单文件。

等第 4 颗及以后同族芯片明显推高维护成本，或 `vm.js` 明显过长时，再考虑拆：

```text
src/
├── cores/
│   └── mcs51.js          # 8051 解释器
├── chips/
│   ├── stc89c52rc.js     # 芯片描述表
│   └── stc15f2k60s2.js
├── boards/
│   └── 51lab.js
├── peripherals/
│   ├── lcd1602.js
│   └── nrf24l01.js
└── vm.js                 # 组装 + 导出
```

`build.py` 按依赖顺序拼接，仍然输出单文件 HTML。不要为了目录好看提前拆分；拆分的触发条件应该是“第 4 颗及以后芯片明显推高维护成本”或“单文件维护成本明显上升”。

构建体积提醒：当前单 HTML 约 1 MB。芯片多了以后，如果超过约 1.5 MB，再按 family 做懒加载；现在不做。

## 15. 当前决策

- 8051 家族共用一套引擎，不为 STC15 复制 `vm15.js`。
- 不做独立 `stc15.html`；同板同页，芯片下拉切换。
- 默认芯片永远是 `stc89c52rc`，旧项目不受影响。
- STC15 第一版只做核心差异：T0/T1 的 12T/1T、T2 自动重装、`AUXR`/`IE2`、`P4/P5` SFR、型号切换。
- STC15 复位后默认 12T，由程序通过 `AUXR` 切 1T。
- P4/P5 只作为 SFR 存在，不假装 40 脚板上引出了这些引脚。
- ADC、PWM、SPI、UART2 不进入第一版。
- 切换芯片不重置工程和接线；普通瞬时外设状态随下一次运行重建。
- 切换前检查未保存代码；保存成功后默认新建项目，不在原项目上静默换芯。
- “复制迁移”下一步必须预览 diff；“仅查看”不修改 `project.chipId`。

## 16. 已定事项（v1.8.0–v2.0.0）

1. `VM` 第四参数用 `{ chipId }`，旧三参数调用行为不变。
2. 芯片选择器放在运行工具条；工程绑定 `chipId`，默认 `stc89c52rc`。
3. `project` 对象已带 `chipId` / `boardId`；旧工程缺省补 `stc89c52rc`。
4. STC15 复位后默认 12T，由程序通过 `AUXR` 切 1T；P4/P5 只做 SFR。
5. 切芯先保存并写快照，再选择“新建空白工程”或“复制源码并新建”，不原地改旧工程。
6. 只读试用只开目标芯片的引脚板，不写工程、快照和 `localStorage`。
7. 复制前先做迁移预检，只列出目标核不支持的写法，不自动改写源码。
8. 槽位是并存的书架副本，当前工作区仍是 `c51lab.project.v1.free`；切换先保存当前再载入目标，上限 8 个。

已完成（2.2.0）：C51 导出按 `chipId` 生成 STC15 器件与头文件说明；讲义补 UART2 + SPI Flash、16 位软件 PWM、PCA 16 位捕获、UART2 9 位帧地址过滤、PCA 16 位比较软件定时器、SPI 主机 WCOL 单缓冲写冲突、UART2 第 9 位奇偶校验七条例程，并通过 VM、浏览器与真实 Keil 验证。

## 17. 下一步

1. STC15 L4 剩余：UART2 接收溢出/接收超时/发送移位寄存器；UART1 FE 已建模（`SMOD0=1` 时 `SCON.7`），但仍是整帧投递。程序可见时间自 2.3.8 起按语句耗时表逐条推进（空语句 2 µs、控制语句 5 µs，平均约 5 µs/条），不再按 50 µs 节拍量化；SPI 位级边沿和 UART 逐位帧都进波形时间戳。
2. STC12C5A60S2 已接入 L4（GPIO/P4 切脚、T0/T1 12T·1T、INT0/INT1、UART1（含 FE/BRT 源/UART_M0x6）/2（方式 0/1/2/3）、硬件 SPI、8 路 ADC、2 路 PCA 9 位 PWM/捕获/比较、PCA 的 SYSclk 分频/T0 溢出/ECI 边沿时钟、LVD 中断 6 与板级注入/清标志入口）；P4.0~P4.3 只存在于 SFR 与引脚标签层，40 脚板不引出。STC8A8K64S4A12 已开放 C51/SDCC 导出，并接入核表、P0～P7、T0/T1/T2、UART1（含四组引脚）、16 路 12 位 ADC（通道 15 为片内 1.344 V 基准）、4 路 PCA/CCP/PWM（6/7/8/9/10 位 PWM 均按语句节拍逐拍驱动引脚）、硬件 SPI（四组引脚）与串口2（8/9 位，T2 波特率）；2.3.14 再接入看门狗（PS 分频、溢出复位与 `WDT_FLAG`）、片内 EEPROM 1 KB/512 B 页（IAP 读写擦、`CMD_FAIL`、`SWRST`）与模拟比较器（向量 21、CMPO 可走 P3.4/P4.1），并给 P4～P7 加了板级字节与位图卡片；2.3.15 接入 Enhanced PWM 8 通道（15 位周期、双翻转点、`Cn_S` 切 P2/P1/P6、故障检测、中断 22/23）；2.3.16 补互补 + 死区一键预设（单组、四组整批与三相互补 120°）；2.3.17 再接 ETADC（PWM 计数走到 TADC 由硬件触发 ADC）、板级故障注入（按住即八路高阻、波形压灰）、中断 22 按通道统计与 PWM 触发 ADC 示例工程，并给波形加相位参考线与计数游标，同时把 PWM 计数从「毫秒当微秒」改回真实速率（12 MHz、SYSclk/1 下每毫秒 12000 个计数）；CAN 留到后续版本。
3. STM32F103C8T6 进入 M0：独立 ARM Thumb 最小核（`src/arm.js`）已支持复位向量、存储器映射、常用 16 位指令、BL/CBZ/PUSH/POP/LDM/STM，并用 `test-arm.js` 26 项回归锁住语义；核不猜外设，`0x40000000` 起统一报「尚未建模」。M1 已接 RCC/GPIOA·B·C/USART1/SysTick/NVIC 与切芯菜单里的独立预览面板（不写工程、不参与编译），四个手写 Thumb 示例固件见 `src/stm32-demo.js`。M2 第一步已完成 TIM2（影子寄存器、输出比较 8 种模式、PWM1/PWM2、CCxP 极性、更新中断 44、引脚复用与 `TIM2_REMAP`、边沿记录），面板新增 PWM 卡片与 PA1 占空比滑杆，左栏升级为开发板视图（板卡外框 + 芯片块 + 35 格排针 + 板载器件 + 时钟树，点引脚读模式/速度/电平，TIM2 引脚读占空比并显示占空比条）；M2 第二步已完成 EXTI 外部中断（16 条线、`AFIO_EXTICR` 选端口、双沿采样、PR 写 1 清且与 IMR 解耦、SWIER 软件触发、线 0–4/5–9/10–15 分别走 IRQ 6–10/23/40，NVIC 扩到 ISER1/ISPR1 以覆盖异常 56），面板新增 EXTI 卡片（线列表、上/下沿计数、软件触发按钮）与 `exti` 示例固件（按键进异常 22 后清 PR、翻转 PC13、SRAM 计数），159 项内核回归 + 61 项浏览器验收；M2 第三步再接 ADC1（规则通道序列 SQR1–SQR3、逐通道采样时间 SMPR1/SMPR2、ADON/CAL/RSTCAL 时序、EXTSEL=111 时 SWSTART 软件触发、ALIGN 左对齐、EOC/AWD 与 IRQ 18 异常 34、ADCCLK 由 PCLK2/2·4·6·8 分频且示例取 12 MHz、通道 0–9 落在 PA0–PA7/PB0/PB1、PA4 板载电位器），面板新增 ADC 卡片（通道、12 位码值、引脚电压、电压条、PA4 电压滑杆）与 `adc` 示例固件（轮询 EOC、值存 0x20000004、次数存 0x20000008、过半量程点亮 PC13），累计 228 项内核回归 + 87 项浏览器验收，方案见 `docs/stm32-integration-design.md`。M2 第四步再接 SPI1 主机（CR1/CR2/SR/DR 与八档 BR、模式 0~3、8/16 位帧、SSM/SSOE、TXE/RXNE/BSY/OVR/MODF、`AFIO_MAPR` bit0 两组引脚、IRQ 35 异常 51；一帧 = 位宽 × 1 个 SCK，虚拟从机把 MOSI 回环到 MISO），面板新增 SPI1 卡片（帧数、位流条、收发字节、异常状态）与 `spi` 示例固件（交替发 0xA5/0x5A 并回读），累计 285 项内核回归 + 106 项浏览器验收；从机模式、半双工、只收、硬件 CRC、I2S 与逐位引脚电平都按未建模记 `board.faults`。M2 第五步补 MDK-ARM 工程导出（`src/stm32-export.js`）：面板底部「导出工程」按当前示例打 zip，内含 `.uvprojx`（器件 STM32F103C8、20 KB SRAM / 64 KB Flash、Cortex-M3）、`main.c`、`system_stm32f103.c`、手写寄存器头（基址与内核常量逐项对齐）、59 项向量的启动文件与说明；只含已建模外设、不引厂商库，本机无 ARM 工具链所以未做真编译，累计 388 项内核回归 + 127 项浏览器验收。
4. 运行中切芯的“停止并切换”确认。
4. 迁移预检后的已知 SFR / 头文件自动替换。


