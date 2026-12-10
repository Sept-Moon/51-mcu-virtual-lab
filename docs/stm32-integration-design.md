# STM32F103C8T6 接入设计（预览版）

> 状态：M0 已完成（ARM Thumb 最小核 + 26 项指令级回归）；M1 已完成（`src/stm32f103.js` 内核 + `src/stm32-demo.js` 示例固件 + 切芯菜单里的独立预览面板）；M2 第一步 TIM2 PWM、第二步 EXTI、第三步 ADC1、第四步 SPI1、第五步 MDK-ARM 工程导出均已完成（388 项内核回归 + 127 项浏览器验收），面板左侧是带 35 格排针的开发板视图，右侧是 TIM2 PWM、EXTI、ADC1、SPI1 四张卡片。预览面板不进 `coreList`、不写工程、不参与编译；导出只产出工程包，不烧写。
> 目标芯片：STM32F103C8T6（Cortex-M3，72 MHz，64 KB Flash，20 KB SRAM）。
> 本文只描述接入方案与验收口径，不代表当前版本已支持 STM32。

## 1. 为什么不能沿用 8051 外壳

现有 VM 的寄存器、SFR 表、指令节拍都围绕 8051 设计。STM32 换的是指令集与内存模型：

| 维度 | 8051 / STC | STM32F103 |
| --- | --- | --- |
| 指令集 | 变长 8051 机器码 | 定长 16 位 Thumb + 32 位 Thumb-2 |
| 寄存器 | A/B/DPTR/R0~R7 + SFR | R0~R15 + xPSR + 特殊寄存器 |
| 中断 | 固定向量表在 Flash 低地址 | NVIC，向量表可重定位 |
| 时钟 | 晶振直接分频 | RCC 时钟树（HSI/PLL/AHB/APB） |
| 存储器 | 64 KB 统一寻址 | Flash 0x08000000、SRAM 0x20000000、外设 0x40000000 |
| 工程 | Keil C51 / SDCC | MDK-ARM / CubeIDE |

因此 STM32 走独立 `ISA Core + Chip Model + Board Profile`，不修改现有 8051 路径，也不在 8051 板的引脚表里加 STM32 引脚。

## 2. 分层

```
┌──────────────────────────────────────────────┐
│ 界面：切芯、代码页、开发板、串口、时序        │
├──────────────────────────────────────────────┤
│ 芯片模型 stm32f103c8t6.js                    │
│   RCC / GPIO / USART1 / TIM2 / SysTick / NVIC │
├──────────────────────────────────────────────┤
│ 板级描述 board-stm32f103.js                  │
│   LED、按键、串口引脚、丝印、面包板连接       │
├──────────────────────────────────────────────┤
│ ARM Thumb 核 src/arm.js（M0 已完成）          │
│   寄存器、内存映射、Thumb 指令、周期估算      │
└──────────────────────────────────────────────┘
```

### 2.1 ARM Thumb 核（M0，已完成）

文件：`src/arm.js`，导出 `ARM.ThumbCore`，不依赖 DOM，可在 Node 与浏览器运行。

已实现：

- 存储器：Flash 64 KB（只读）、SRAM 20 KB，8/16/32 位读写，未映射地址报错并带地址
- 复位：从 `0x08000000` 取初始 SP、`0x08000004` 取复位向量，自动清 Thumb 位
- 16 位 Thumb：移位立即数、ADD/SUB、MOV/CMP/ADD/SUB 立即数、数据处理（AND/EOR/移位/ADC/SBC/ROR/TST/NEG/CMP/CMN/ORR/MUL/BIC/MVN）、高寄存器 ADD/CMP/MOV、BX、LDR 字面量、寄存器偏移与 5 位立即数寻址、半字访问、SP 相对、ADR、ADD SP、PUSH/POP、CBZ/CBNZ、LDM/STM、条件分支、B、BL
- 标志位：N/Z/C/V 按 ARM 规则更新；`SVC` 先挂起并停机，作为异常模型的入口
- 周期：按指令类别估算（ALU 1、访存 2、分支 3、BL 4），后续由芯片模型换算虚拟时间

未实现（明确报错，不静默执行）：

- 32 位 Thumb-2 的绝大多数编码（仅 BL 两半字）
- 异常入口、NVIC、SysTick、位带、独占访问、浮点
- 外设寄存器（`0x40000000` 起）：由芯片模型接管，核本身不猜

回归：`node test-arm.js`，26 项，覆盖复位、ALU 标志、LDR/STR、PUSH/POP、循环、CBZ、BL、STM/LDM、未实现指令地址、未映射地址、SVC 挂起。

### 2.2 芯片模型（M1）

新增 `src/stm32f103.js`，提供与现有 `VM` 对齐的最小接口：

- `load(bytes)`：把 HEX/BIN 装进 Flash，按向量表复位
- `pump(statements, ms)`：执行指令直到时间片用完，维护虚拟毫秒
- `read/write`：外设窗口分发到各模块
- 事件输出：GPIO 电平变化、USART1 发送字节、TIM2 计数，供界面画波形与串口

第一批外设只做「能点灯、能串口打印」所需（2026-12-06 已全部落地并通过 `node test-stm32.js`）：

| 模块 | 范围 | 验收 |
| --- | --- | --- |
| RCC | HSI 8 MHz、PLL×9 → 72 MHz、AHB/APB1/APB2 分频、GPIOA/B/C、USART1、TIM2 时钟使能 | 读回频率正确，未使能的外设写入无效 |
| GPIO | A/B/C 端口，CRL/CRH 模式与上下拉，ODR/IDR/BSRR/BRR | 推挽输出点亮 LED，输入读按键 |
| USART1 | PA9/PA10，8N1，波特率由 BRR 与 PCLK2 计算，TXE/TC/RXNE | 发送 `S` 能在串口页看到，波特率误差 < 2% |
| SysTick | LOAD/VAL/CTRL，递减到 0 置 COUNTFLAG 并触发异常 | 1 ms 节拍驱动延时 |
| NVIC | 使能/挂起/优先级，SysTick 与 USART1 向量 | 中断能进、能返回 |
| TIM2 | 向上计数、影子寄存器、输出比较 8 种 OCxM、PWM1/PWM2、CCxP 极性、更新中断（异常 44）、引脚复用输出、`TIM2_REMAP` 三组引脚 | 占空比、周期、边沿时间戳与计算值一致；向量 44 能进能返回 |
| EXTI | 16 条线（IMR/EMR/RTSR/FTSR/PR/SWIER），`AFIO_EXTICR1–4` 选端口，上升/下降/双沿采样，线 0–4 → IRQ 6–10、5–9 → IRQ 23、10–15 → IRQ 40 | PR 写 1 清、与 IMR 解耦；按键真的进异常 22 并在处理函数里清 PR；`SWIER` 软件触发同路 |
| NVIC（扩到 64 根） | ISER0/ISER1、ISPR0/ISPR1、ICER0、ICPR0，跨两组使能与挂起 | IRQ 40（EXTI15_10）经 ISER1 进异常 56；ICER 写 1 是真关而不是被当 OR |
| ADC1 | 规则通道序列（SQR1–SQR3，1~16 个通道）、每通道采样时间（SMPR1/SMPR2，1.5~239.5 周期）、ADON/CONT/CAL/RSTCAL、EXTSEL=111 的 SWSTART 软件触发、ALIGN 左对齐、EOC/AWD 标志与 `IRQ 18 / 异常 34`、模拟看门狗 HTR/LTR | 通道 0–7 → PA0–PA7、8/9 → PB0/PB1；ADCCLK = PCLK2/2/4/6/8（示例取 /6 = 12 MHz）；转换耗时 = 采样 + 12.5 个 ADC 时钟；读 DR 清 EOC；校准期间启动被忽略 |
| SPI1 | 主机帧级收发：CR1 的 MSTR/SPE/BR（八档分频）/CPOL/CPHA/LSBFIRST/DFF/SSM/SSI、CR2 的 SSOE/RXNEIE/TXEIE/ERRIE、SR 的 TXE/RXNE/BSY/OVR/MODF/CRCERR；`IRQ 35 / 异常 51`；`AFIO_MAPR` bit0 把 NSS/SCK/MISO/MOSI 从 PA4–PA7 挪到 PA15/PB3/PB4/PB5 | 一帧 = 8 位（DFF=1 时 16 位）× 1 个 SCK，SCK = PCLK2/BR（72 MHz 下 /128 = 562.5 kHz，一帧 1024 个内核周期）；一帧结束 TXE 回 1、BSY 清，RXNE 已满则置 OVR（旧数据留、新数据丢），否则 `rx = tx`（虚拟从机把 MOSI 回环到 MISO）；SPE=0 中止在途帧；MSTR && !SSM && !SSOE 且 NSS 被拉低 → MODF 并清 SPE/MSTR |

### 2.3 板级描述（M1）

新增独立 Board Profile，不改 8051 板：

- LED：PC13（低电平点亮）
- 按键：PA0（上拉，按下接地）
- 电位器：PA4（ADC_IN4，默认停在中点 1.65 V，面板上可直接拧）
- 串口：PA9 TX / PA10 RX，接虚拟串口监视器
- 排针：按端口列出 PA0–PA15、PB0–PB15、PC13–PC15 共 35 根，标「排针 · 按端口列出」
- 引脚读数：点任一引脚显示「模式 · 速度 · 电平」；TIM2 通道落在的引脚额外读占空比
- 时钟树：HSE/PLL/SYSCLK、APB1、APB2 实时读数
- 面包板：先只接 LED、按键、串口三处，避免一上来铺满

> 引脚图刻意不按 LQFP48 的 1–48 脚物理顺序排，只按端口分组。物理顺序依赖数据手册，记错就是硬伤；按端口分组与寄存器视角一致，标注也诚实。

### 2.4 界面接入（M1 已完成，M2 前五步已落地）

- 切芯菜单末尾新增「STM32F103C8T6 · Cortex-M3 · 72 MHz · 独立预览」入口，不加入 `C51.coreList`
- 打开的是独立面板（`#dlg-arm`），当前工程、芯片选择、编辑器和 localStorage 都不变
- 面板左侧是开发板视图：板卡外框（四角安装孔 + `USB` / `3V3 / 5V` 标签）、芯片块（`STM32F103C8T6` / `LQFP48 · Cortex-M3` / pin-1 圆点）、PA / PB / PC 三组排针引脚图（2.3.23 起板卡换成 28 项板载资源的完整开发板，可点 GPIO 33 个，PA13 / PA14 改由 SWD 排针体现）、板载器件行（PC13 LED、PA0 按键、PA9/PA10 USART1）、时钟树
- 引脚格交互：点一下选中并读「模式 · 速度 · 电平」，带 TIM2 通道的引脚额外读「TIM2_CHn 占空比」；引脚下方 2 px 色条按该通道真实占空比伸缩；正在被 ADC 采样的引脚换成蓝色电压条（0~3.3 V 映射满格）并在焊盘描一圈模拟口标记；SPI1 使能后 SCK/MISO/MOSI 三根脚在焊盘描一圈亮边（不逐位画电平），点开详情补 `SPI1_SCK` / `SPI1_MISO` / `SPI1_MOSI` 角色，软件管理 NSS 时 NSS 脚不标角色
- 引脚格颜色语义：高电平 → 蓝色焊盘 + 亮字；端口时钟未使能 → 整格压暗；选中 → 描边加粗；不靠悬停传达信息
- 板级全貌见 [stm32-preview.png](screenshots/stm32-preview.png)，PWM 态（三路占空比条 + PA1 详情）见 [stm32-board-pwm.png](screenshots/stm32-board-pwm.png)
- 引脚数据全部读内核：`gpioClockOn`、`pinMode`（CRL/CRH 的 MODEy/CNFy）、`readGpio`（IDR，含复用输出与上/下拉/按键语义）、`tim2Channel`（重映射后的真实 port/pin）、`extiInfo`（使能的 EXTI 线与 IRQ）
- 右侧六格状态：系统时钟、内核周期、虚拟时间、中断次数、USART1 发送字节、运行状态
- 七个内置示例固件（`src/stm32-demo.js` 手写 Thumb 机器码）：点灯、串口 `Hello STM32`、SysTick 1 ms 计数、TIM2 PWM、EXTI 按键中断、ADC 采样、SPI1 主机交替发字节
- TIM2 PWM 卡片：频率读数、更新事件计数、三路波形 canvas、PA1/PA2/PA3 占空比、PA1 占空比滑杆（直接写 `TIM2_CCR2`，影子寄存器下个周期生效）；TIM2 没使能时滑杆禁用、读数让位给「—」
- EXTI 卡片：按 `extiInfo()` 列出使能的线（引脚、单/双沿、IRQ 与异常号、PR 或「已开」），头部给置挂起次数与上/下沿计数、NVIC 已进的中断次数；「软件触发」按钮走 `extiTrigger()`（等价 SWIER 写 1），按住 PA0 按键则真的进异常 22
- 引脚详情在 EXTI 源引脚上补「EXTI0 双边沿 → IRQ 6」，避免只看到上拉输入猜不到中断归属
- ADC1 卡片：标出正在采的通道与引脚（如 `ADC_IN4 · PA4 · 连续`）、转换次数、最近一次 12 位码值与引脚电压、电压条（按码值占 4095 伸缩）、PA4 电压滑杆（直接写 `analogSet`，等价拧电位器）；底部写清 VREF+、采样周期与 ADCCLK。ADC 没上电时整卡灰化、滑杆禁用、读数让位给「—」
- ADC 示例的判据走内核真实结果：主循环把每次转换值存 `0x20000004`、次数存 `0x20000008`，码值过半量程（bit11=1）就点亮 PC13，所以拧滑杆能看到灯跟着变
- SPI1 卡片：头部给已完成的帧数、SCK 频率与分频；位流条按当前帧宽（8/16 格）画出最近一帧的 MOSI 位（`LSBFIRST` 时从右往左），高电平格用主色填；下面三行是本次发送 / 接收字节（两位十六进制）与 OVR / MODF 状态；底部两颗胶囊标「主机 · 模式 n · 位宽」与「SCK / MISO / MOSI 引脚」，脚注写明「虚拟从机把 MOSI 回环到 MISO」和一帧占多少内核周期。SPI 没使能时整卡灰化、位流条只留占位符
- SPI 示例的判据同样走内核：主循环交替发 `0xA5` / `0x5A`，等 RXNE 后读 DR（回环），字节存 `0x20000000`、帧数存 `0x20000004`；PA5/PA7 配成复用推挽，PA4 保持浮空输入（软件管理 NSS，避开板上电位器口）
- 用 `requestAnimationFrame` 每帧推进 2 ms 虚拟时间，不追真实 72 MHz，保证不同机器上节奏一致
- 面板底部一行：左边说明「不改当前工程、只含已建模外设、可载入固件、示例可导出」，右边五个按钮「载入固件 / 导出工程 / 运行 / 复位 / 关闭」；「载入固件」见 §2.6，「导出工程」按当前示例生成 zip，按钮当场换成「已导出 n 个文件」再复原，同时写一条日志
- 关闭面板即停帧、置暂停；重新打开会复位并自动运行当前示例

暂不做（留到 M2 后续）：代码页绑定编译器、工程保存、串口页联动。导出走 §2.5 的独立工程包。

### 2.5 工程导出（M2 第五步，已完成）

- 面板底部「导出工程」按当前示例打一个 zip：`stm32f103c8-<示例>.uvprojx`、`main.c`、`system_stm32f103.c`、`stm32f103_regs.h`、`startup_stm32f103c8.s`、`readme.md`，外加 `Objects/`、`Listings/` 两个空目录占位；按钮样式见 [screenshots/stm32-export.png](screenshots/stm32-export.png)
- 工程文件按 uVision5 工程格式写：器件 STM32F103C8、IRAM 0x20000000/20 KB、IROM 0x08000000/64 KB、Cortex-M3；启动文件按汇编类型（FileType 2）入组，头文件搜索路径指向工程根目录
- 寄存器头是手写的，只覆盖已建模外设（RCC / FLASH / GPIO / AFIO / EXTI / TIM2 / ADC1 / USART1 / SPI1 / SysTick / SCB），基址与 `src/stm32f103.js` 导出的常量逐项核对；不引厂商库、不含 `HAL_*`
- 启动文件 59 项向量（16 系统 + 43 外设，含 11~15 号保留位），默认中断是死循环，`main.c` 里同名函数即接管；复位流程是 `SystemInit` → `__main`
- 每个示例的 `main.c` 都按面板上跑的那套参数写：PWM 是 PSC 71 / ARR 999 / CCR 250·500·750，ADC 是 ADCPRE /6 + 通道 4 + 55.5 周期 + 连续转换，SPI 是 /128 分频 + SSM/SSI + TXE→RXNE 轮询
- 不导出未建模外设（DMA、低功耗、从机 SPI 等），避免「导出能编译、仿真不认」；本工具不烧写，说明里写清
- 未做真编译验证：本机只有 51 的编译器，没有 ARM 工具链，导出包是否能编过要在装了 ARM 编译器的环境里再确认；离线只补了两项：下载到的 zip 用 `zipfile` 验过 CRC，七个示例的 `main.c` 与 `system_stm32f103.c`（14 个 .c）用预处理器加语法解析器跑过一遍，都通过

### 2.6 固件装载（M3，已完成）

导出的工程编出来的 `.hex` 要能回到面板里跑，这条路才算闭环。新增 `src/stm32-firmware.js`（UMD，和 `stm32-export.js` 同构）负责「读、验、写」，面板只做选择与状态。

- `parseHex`：逐行校验长度与校验和，记录类型 `00/01/02/03/04/05` 都认，缺结束记录直接报错，不做「读到哪算哪」的宽容解析
- `parseBin`：裸二进制按 `0x08000000` 起铺；`inspect` 查四件事——向量表完整性（`0x08000000` 起 8 字节）、SP 落在 `0x20000000..0x20005000` 且 4 字节对齐、Reset 的 bit0 = 1、镜像不越界 64 KB
- `loadInto`：整片 Flash 先清零再写段，然后 `cpu.reset()` 按新向量表起跑——不残留上一份镜像的尾巴，也就不需要「擦除失败」这类假状态
- 面板：底部「载入固件」按钮 + 隐藏文件框（`.hex` / `.bin`）+ 状态条（文件名 · 字节数 · SP · 入口 · 清除）；载入成功把示例按钮全部取消高亮，`demo='external'`
- 外部固件下「导出工程」被拒（没有对应源码），「复位」不是重置寄存器而是重写同一份镜像再按向量表重来并停在暂停，「清除」收起状态条回到点灯示例
- 校验不过就停在原地：状态条转红、日志写第一条原因，上一份镜像继续跑，不拿半截镜像顶上去
- 指令集同步扩容（见 §4「指令覆盖」）：真实产物一上来就死在 20～29 步，根因是 `ADD Rd,SP,#imm8` 被当成 `ADR`、32 位数据处理的 `i` 位判据漏号、`thumbExpandImm` 展开规则整个错、`MOVW/MOVT` 的 `i` 位缺失、`UBFX/SBFX` 未实现、IT 块未执行；芯片侧则缺 `FLASH` 接口与 `RCC` 的 `PLLRDY` 就绪位（真实固件卡在等 PLL 锁定的循环里空转二十万步）
- `docs/firmware/` 放 7 份真实产物（572～752 B），既当样本也当夹具；回归里遍历整个目录，加样本自动纳入
- 截图：[stm32-firmware.png](screenshots/stm32-firmware.png)（载入 `blink.hex` 后的状态条与面板）、[stm32-firmware-uart.png](screenshots/stm32-firmware-uart.png)（载入 `uart.hex` 后 USART1 发出 13 B）

## 3. 里程碑与验收

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| M0（已完成） | ARM Thumb 核、存储器、复位、26 项回归 | `node test-arm.js` 全过；未实现指令必须报错 |
| M1（已完成） | 芯片模型 RCC/GPIO/USART1/SysTick/NVIC + 独立板级面板 + 三个示例固件 | `node test-stm32.js` 48 项、`node tools/check-stm32-ui.js` 21 项全过：LED 翻转、`Hello STM32`、SysTick 1 ms、按键、复位、关闭后工程不变 |
| M2 第一步（已完成） | TIM2：影子寄存器、输出比较/PWM1/PWM2、CCxP 极性、更新中断（异常 44）、引脚复用输出与重映射、边沿记录；面板 PWM 卡片与 PA1 滑杆、`pwm` 示例固件；开发板视图（35 格排针、引脚读数、占空比条） | `node test-stm32.js` 102 项、`node tools/check-stm32-ui.js` 41 项全过：1 kHz、占空比 25/50/75%、滑杆改占空比后读数跟随、向量 44 进出、未建模模式写 `board.faults`；引脚图 35 格顺序正确、占空比条对齐三路 PWM、点 PA1 读 `TIM2_CH2` |
| M2 第二步（已完成） | EXTI：16 条线、EXTICR 选端口、双沿采样、PR/IMR 解耦、SWIER 软件触发；NVIC 扩到 ISER1/ISPR1（IRQ 40 → 异常 56）；面板 EXTI 卡片（线列表、上/下沿计数、软件触发按钮）、`exti` 示例固件（按键翻转 PC13 + SRAM 计数） | `node test-stm32.js` 159 项、`node tools/check-stm32-ui.js` 61 项全过：PR 写 1 清、IMR 关闭仍置 PR、ICER 真关、IRQ 9 进异常 25、IRQ 40 经 ISER1 进异常 56、按键按下/松开各一次、软件触发一次；面板卡片读到 `PA0 双边沿 IRQ 6 · 异常 22`、PA0 详情带 `EXTI0` |
| M2 第三步（已完成） | ADC1：规则通道序列与逐通道采样时间、ADON/CAL/RSTCAL 时序、SWSTART 软件触发、ALIGN 左对齐、EOC/AWD 与 IRQ 18（异常 34）、模拟通道 0–9 映射到 PA0–PA7/PB0/PB1、PA4 电位器；面板 ADC 卡片（通道/码值/电压条/滑杆）、`adc` 示例固件（轮询 EOC、存值与计数、半量程点灯） | `node test-stm32.js` 228 项、`node tools/check-stm32-ui.js` 87 项全过：ADCPRE 四档频率、55.5+12.5=68 个 ADCCLK、1.65 V→2048、3.3 V→4095、EXTSEL≠111 时 SWSTART 无效、校准期间启动被忽略、单次与连续模式、左对齐 0xFFF0、AWD 置位与 SR 的 rc_w0、EOC 进异常 34 且读 DR 后不重入；面板卡片读到 `ADC_IN4 · PA4 · 连续`、滑杆从 1.650 V 拖到 0.300 V 时码值 2048→372、PC13 跟着灭 |
| M2 第四步（已完成） | SPI1 主机：CR1/CR2/SR/DR 与八档 BR、模式 0~3、8/16 位、SSM/SSOE、TXE/RXNE/BSY/OVR/MODF、`IRQ 35 / 异常 51`、`AFIO_MAPR` bit0 两组引脚；面板 SPI1 卡片（帧数、位流条、收发字节、异常）、`spi` 示例固件（交替发 A5/5A + 回环接收） | `node test-stm32.js` 285 项、`node tools/check-stm32-ui.js` 106 项全过：八档分频、562.5 kHz 下 1023 周期不出帧 / 1024 周期出一帧、16 位帧走两拍、TXE=0 写 DR 记告警、第二帧未读置 OVR 且旧值保留、读 DR 后再读 SR 清 OVR、SPE=0 中止在途帧、MODF 清 SPE/MSTR、SSM=1 与 SSOE=1 不误触、RXNE 进异常 51 且读 DR 后不重入；面板读到 `SCK 562.5 kHz · /128`、位流条 `10100101` 与 `0xA5` 收发一致、切走后卡片灰化归零 |
| M2 第五步（已完成） | MDK-ARM 工程导出：`src/stm32-export.js` 按当前示例生成 `.uvprojx` + `main.c` + `system_stm32f103.c` + 手写寄存器头 + 59 项向量启动文件 + 说明；面板底部「导出工程」按钮 | `node test-stm32.js` 388 项、`node tools/check-stm32-ui.js` 127 项全过：七个示例都能导、文件清单固定、uvprojx 标签配对且器件/存储区正确、寄存器基址与内核常量逐项一致、每个 `main.c` 用到的大写标识符都在头文件里有定义、各示例关键数值与面板一致；浏览器里真下载到 `stm32f103c8-spi.zip` 并检查 PK 头、六个文件名、器件行、SPI 启动向量与 `0xA5/0x5A`，切到 ADC 后文件名和内容跟着换 |
| M2（完成） | 后续只剩发版（用户说「发」才推） | 未做真编译：本机无 ARM 工具链，`.uvprojx` 的可编译性待有编译器的环境复核 |
| M3 固件导入闭环（已完成） | 指令集扩到能跑真实产物（32 位立即数展开、`MOVW/MOVT`、`UBFX/SBFX`、IT 块、`ADD Rd,SP` 修正）；芯片补 `FLASH` 接口与 `RCC` 就绪位；新增 `src/stm32-firmware.js`（hex/bin 解析、向量表与 SP 校验、整片重写后复位）；面板「载入固件」+ 状态条 | `node test-stm32.js` 424 项、`node tools/check-stm32-ui.js` 146 项全过：7 套真实产物各跑 2 万步零错误，PC13 亮、串口出 `Hello STM32`、TIM2 起更新、ADC 出码值、SPI 出帧；坏镜像被拒且旧镜像继续跑；外部固件下导出被拒、复位走重载、清除回示例 |
| M3 之后（未定） | 顺序建议：先接第 5 颗正式芯片（`project.chipId`、工程保存），再补外设广度 | — |

## 4. 风险与边界

- **指令覆盖**：M3 已把 Thumb-2 扩到「能跑裸机真实产物」——7 套导出工程编出来的固件全部跑过 2 万步。仍未实现：`REV.W`、`SXTB/SXTH` 的 32 位形式、`TBB/TBH`、`BFI/BFC`、`LDRD/STRD`、`ADR.W`、`hw2` bit11=0 的负偏移单寄存器形式；遇到会抛「未实现的 Thumb-2 指令」并停机，不静默跳过。带 `printf`、浮点、RTOS 的产物没试过，别当成「什么都能跑」。
- **性能**：逐指令解释 72 MHz 目标，实时性靠「虚拟时间」而非真实主频，界面按语句片让步；高频定时器中断要限制每片最多触发的次数。
- **外设精度**：USART 波特率、TIM 周期按寄存器计算，不模拟模拟量误差；ADC 只做「电压 → 12 位码值」的线性映射（VREF+ 3.3 V、满量程 4095），不模拟噪声、失调与温漂，校准只走 83 个 ADC 时钟的时序与 CAL 自清，不产生偏移量；内部温度/参考通道给固定读数。
- **命名与商标**：界面只出现芯片型号与工程格式，不出现厂商 Logo、IDE 品牌名；导出文件格式说明按功能性事实描述。
- **不破坏现有路径**：所有 STM32 代码放在独立模块，8051 的 `vm.js`、板级、测试不改行为；切芯只多一个分支。
- **SPI 只做帧级**：逐位不驱动 SCK/MOSI 引脚电平（面板 2 ms 才渲染一次，只看噪声），改用位流条呈现最近一帧；MISO 用「虚拟从机把 MOSI 回环」代替真实从机，读回的必然是刚发出去的字节，面板与文档都写明，不能当成接了一颗真 Flash；从机模式、半双工、只收、硬件 CRC、I2S 一律写 `board.faults`，不静默。
- **导出包已经真编译过**：7 套导出工程用 arm-none-eabi 工具链在裸机配置下编出了 `.hex`（572～752 B），装回虚拟核各跑 2 万步无错，产物留在 `docs/firmware/` 当样本与夹具。但 `.uvprojx` 本身没在 IDE 里打开过——工程文件字段按格式要求填，能不能被 IDE 认要在装了该 IDE 的环境复核；导出包也不含烧写器和器件包。
- **装载只认裸机镜像**：要求 `0x08000000` 起有完整向量表、SP 在 SRAM 区间、Reset 的 bit0 为 1。带 bootloader 偏移、做了重定位、或镜像分片跨过 64 KB 的固件会被拒绝——这是刻意的，宁可拒绝也不跑半截。

## 5. 下一步

1. ~~EXTI：外部中断线与引脚复用、挂起/屏蔽位，接按键做「按下即中断」~~（已完成，见 §3 M2 第二步）
2. ~~ADC1：规则通道 + 滑杆输入，接现有波形卡片~~（已完成，见 §3 M2 第三步）
3. ~~SPI1 主机：只做发送与状态位，不接 Flash 模型也能验收~~（已完成，见 §3 M2 第四步）
4. ~~MDK-ARM 工程导出：`.uvprojx` + `main.c` + 启动文件，只含已建模外设~~（已完成，见 §3 M2 第五步）
5. ~~固件导入闭环：`.hex` / `.bin` 装进虚拟 Flash 运行，产物可回灌~~（已完成，见 §2.6）
6. 第 5 颗正式芯片（`project.chipId`、工程保存、切芯后源码跟着换）优先；外设广度（DMA、输入捕获、I2C）排在其后

TIM2 未建模项（向下计数、中央对齐、从模式、输入捕获）一律写 `board.faults` 并停表，不静默算错。