/* 讲义：每讲包含目标、要点、示例代码和判定标识。
   带 chipId 的课可以在讲义页载入并运行，其余只读、支持复制。 */
window.LESSONS = [
  {
    id: "led-on",
    title: "点亮第一个 LED",
    chapter: "端口输出与低电平点亮",
    goal: "运行后，开发板上 D1（P2.0）保持点亮，其余 7 个熄灭。",
    points: [
      "P2 口并联 8 个 LED，端口写 0 时对应 LED 导通点亮，写 1 时熄灭。",
      "0xFE 展开成二进制是 1111 1110，只有 bit0 为 0，所以只有 D1 亮。",
      "8051 的端口灌电流能力通常强于拉电流，低电平驱动 LED 更常见。",
      "main 末尾的无限循环不能省；否则 main 返回后程序会跑飞。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "led-on",
    code: `#include <REGX52.H>

void main(void)
{
    P2 = 0xFE;
    for (;;) {
    }
}`
  },
  {
    id: "led-blink",
    title: "LED 闪烁与软件延时",
    chapter: "闪烁与软件延时",
    goal: "D1 以大约 1 秒为周期闪烁（亮 500 ms、灭 500 ms）。",
    points: [
      "闪烁由“亮、等待、灭、等待”四步循环组成，等待时间决定闪烁快慢。",
      "软件延时靠嵌套空循环消耗指令周期，延时长度会随晶振和编译器变化。",
      "虚拟机会把空循环折算成虚拟时间，不需要真的执行几十万次。",
      "需要精确计时时应改用定时器，软件延时只适合对时间要求不高的场合。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "led-blink",
    code: `#include <REGX52.H>

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void main(void)
{
    for (;;) {
        P2 = 0xFE;
        WaitMs(500);
        P2 = 0xFF;
        WaitMs(500);
    }
}`
  },
  {
    id: "led-flow",
    title: "流水灯",
    chapter: "流水灯",
    goal: "亮点从 D1 依次移动到 D8，循环往复。",
    points: [
      "流水灯的本质是让唯一的 0 在 8 个端口位之间轮流出现。",
      "用一张 8 项的图案表最直观：每项只有一位为 0，查表后写入 P2 即可。",
      "表索引到 8 后要回到 0，否则会越界读到表外的数据。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "led-flow",
    code: `#include <REGX52.H>

unsigned char LedPattern[8] = {
    0xFE, 0xFD, 0xFB, 0xF7,
    0xEF, 0xDF, 0xBF, 0x7F
};

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void main(void)
{
    unsigned char i = 0;

    for (;;) {
        P2 = LedPattern[i];
        WaitMs(200);
        i++;
        if (i >= 8) {
            i = 0;
        }
    }
}`
  },
  {
    id: "key-led",
    title: "独立按键控制 LED",
    chapter: "独立按键与消抖",
    goal: "点住开发板上的 K1~K4，对应的 LED 亮起；松手后保持最后按下的那一路。",
    points: [
      "K1~K4 分别接 P3.1、P3.0、P3.2、P3.3，按下时对应引脚被拉低。",
      "一次读取 P3 的低 4 位就能知道哪一路按键正在按下。",
      "机械按键会抖动，读到低电平后隔十几毫秒再确认一次。",
      "确认按下后还要等待松手，否则主循环会反复执行同一分支。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "key-led",
    code: `#include <REGX52.H>

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void main(void)
{
    unsigned char key;

    P2 = 0xFF;
    for (;;) {
        key = P3 & 0x0F;
        if (key != 0x0F) {
            WaitMs(15);
            key = P3 & 0x0F;
            if (key != 0x0F) {
                if (key == 0x0D) {
                    P2 = 0xFE;
                } else if (key == 0x0E) {
                    P2 = 0xFD;
                } else if (key == 0x0B) {
                    P2 = 0xFB;
                } else if (key == 0x07) {
                    P2 = 0xF7;
                }
                while ((P3 & 0x0F) != 0x0F) {
                }
            }
        }
    }
}`
  },
  {
    id: "led-flow-key",
    title: "流水灯 + 按键全亮",
    chapter: "流水灯与按键组合",
    goal: "LED1~LED8 依次流水，每个 200 ms；按住 K1 时 8 个灯全亮，松开后从 LED1 重新流水。",
    points: [
      "流水图案仍然用 8 项查表生成，主循环只负责推进索引。",
      "把 200 ms 拆成 200 个 1 ms，才能在流水过程中及时检查 K1。",
      "K1 接 P3.1，按下为低；按住时写 P2=0x00，让 8 个 LED 全亮。",
      "松手后把索引清零，下一轮从 D1 重新开始。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "led-flow-key",
    code: `#include <REGX52.H>

unsigned char LedPattern[8] = {
    0xFE, 0xFD, 0xFB, 0xF7,
    0xEF, 0xDF, 0xBF, 0x7F
};

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void main(void)
{
    unsigned char i = 0;
    unsigned char t;

    P2 = 0xFF;
    for (;;) {
        P2 = LedPattern[i];
        for (t = 0; t < 200; t++) {
            WaitMs(1);
            if ((P3 & 0x02) == 0) {
                P2 = 0x00;
                while ((P3 & 0x02) == 0) {
                }
                i = 0;
                break;
            }
        }
        if (t >= 200) {
            i++;
            if (i >= 8) {
                i = 0;
            }
        }
    }
}`
  },
  {
    id: "key-count",
    title: "按键计数，二进制显示",
    chapter: "按键计数与二进制显示",
    goal: "每按一次 K1，计数加一，8 个 LED 用二进制显示这个数。",
    points: [
      "把 P2 当成 8 位二进制显示器，每一位对应一个 LED。",
      "LED 低电平点亮，所以显示计数值时要对计数变量取反。",
      "unsigned char 只能表示 0~255，加到 255 后再加一会回到 0。",
      "按键确认和等待松手仍然不能少，否则一次按下会加很多次。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "key-count",
    code: `#include <REGX52.H>

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void main(void)
{
    unsigned char count = 0;

    P2 = 0xFF;
    for (;;) {
        if ((P3 & 0x02) == 0) {
            WaitMs(15);
            if ((P3 & 0x02) == 0) {
                count++;
                P2 = ~count;
                while ((P3 & 0x02) == 0) {
                }
            }
        }
    }
}`
  },
  {
    id: "nixie",
    title: "数码管动态扫描显示 1234",
    chapter: "数码管位选、段选与消影",
    goal: "8 位数码管的前 4 位稳定显示 1 2 3 4，不闪烁、不重影。",
    points: [
      "共阴数码管给出高电平段码时点亮，数字 1 的段码是 0x06。",
      "段码统一送 P0，位选由 P2.4~P2.2 经 74HC138 译码。",
      "每次只点亮一位，快速轮流刷新，人眼就会看成同时显示。",
      "切换下一位之前先写 P0=0x00 消影，避免上一位的段码残留。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "nixie",
    code: `#include <REGX52.H>

unsigned char SegCode[10] = {
    0x3F, 0x06, 0x5B, 0x4F, 0x66,
    0x6D, 0x7D, 0x07, 0x7F, 0x6F
};

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void SelectDigit(unsigned char pos)
{
    P2 = (P2 & 0xE3) | ((8 - pos) << 2);
}

void ShowDigit(unsigned char pos, unsigned char num)
{
    SelectDigit(pos);
    P0 = SegCode[num];
    WaitMs(1);
    P0 = 0x00;
}

void main(void)
{
    for (;;) {
        ShowDigit(1, 1);
        ShowDigit(2, 2);
        ShowDigit(3, 3);
        ShowDigit(4, 4);
    }
}`
  },
  {
    id: "lcd",
    title: "LCD1602 显示两行文字",
    chapter: "LCD1602 初始化与写操作",
    goal: "LCD1602 第一行显示 Hello 51!，第二行显示 STC89C52RC。",
    points: [
      "RS=P2.6 区分指令和数据，RW=P2.5 选择读或写，E=P2.7 产生使能脉冲。",
      "P0 是 8 位数据总线；第一行起始地址 0x80，第二行起始地址 0xC0。",
      "初始化顺序 0x38、0x0C、0x06、0x01 分别设置位宽、显示、输入方式和清屏。",
      "写指令和写数据只在 RS 上不同，可以合并成一个底层写函数。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "lcd",
    code: `#include <REGX52.H>

sbit LcdRs = P2^6;
sbit LcdRw = P2^5;
sbit LcdEn = P2^7;

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void LcdWrite(unsigned char value, unsigned char isData)
{
    LcdRs = isData;
    LcdRw = 0;
    P0 = value;
    LcdEn = 1;
    WaitMs(1);
    LcdEn = 0;
    WaitMs(1);
}

void LcdCommand(unsigned char c)
{
    LcdWrite(c, 0);
}

void LcdData(unsigned char d)
{
    LcdWrite(d, 1);
}

void LcdInit(void)
{
    LcdCommand(0x38);
    LcdCommand(0x0C);
    LcdCommand(0x06);
    LcdCommand(0x01);
}

void LcdPuts(unsigned char row, unsigned char col, unsigned char text[])
{
    unsigned char i = 0;

    LcdCommand(((row == 1) ? 0x80 : 0xC0) + col - 1);
    while (text[i] != 0) {
        LcdData(text[i]);
        i++;
    }
}

void main(void)
{
    LcdInit();
    LcdPuts(1, 1, "Hello 51!");
    LcdPuts(2, 1, "STC89C52RC");
    for (;;) {
    }
}`
  },
  {
    id: "buzzer",
    title: "蜂鸣器提示音",
    chapter: "蜂鸣器提示音",
    goal: "蜂鸣器图标周期性闪动，表示正在以约 1 kHz 翻转；可打开声音听到\"嘀\"声。",
    points: [
      "无源蜂鸣器内部没有振荡源，必须由端口输出方波才能发声。",
      "方波频率决定音调，1 kHz 方波的半周期是 500 µs。",
      "用定时器每 500 µs 翻转一次 P1.5，CPU 不需要自己数延时循环。",
      "端口驱动电流有限，真实板子通常经过三极管或驱动芯片。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "buzzer",
    code: `#include <REGX52.H>

sbit Buzzer = P1^5;

void Timer0Init(void)
{
    TMOD &= 0xF0;
    TMOD |= 0x01;
    TH0 = 0xFE;
    TL0 = 0x0C;
    ET0 = 1;
    EA = 1;
    TR0 = 1;
}

void Timer0ISR(void) interrupt 1
{
    TH0 = 0xFE;
    TL0 = 0x0C;
    Buzzer = !Buzzer;
}

void main(void)
{
    Buzzer = 1;
    Timer0Init();
    for (;;) {
    }
}`
  },
  {
    id: "combo",
    title: "综合：按键计数器（数码管显示）",
    chapter: "按键与显示组合",
    goal: "数码管显示 0000，每按一次 K1 数字加一；按住不放时观察显示的变化。",
    points: [
      "主循环先刷新 4 位数码管，再检查一次 K1，形成最简单的分时处理。",
      "按住 K1 时程序停在等待松手的循环里，扫描暂停，显示会变暗。",
      "要彻底消除这种阻塞，应把扫描和按键都改成定时器驱动。",
      "取十进制每一位用 / 和 %，例如千位是 value/1000%10。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "combo",
    code: `#include <REGX52.H>

unsigned int num = 0;

unsigned char SegCode[10] = {
    0x3F, 0x06, 0x5B, 0x4F, 0x66,
    0x6D, 0x7D, 0x07, 0x7F, 0x6F
};

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void SelectDigit(unsigned char pos)
{
    P2 = (P2 & 0xE3) | ((8 - pos) << 2);
}

void ShowDigit(unsigned char pos, unsigned char value)
{
    SelectDigit(pos);
    P0 = SegCode[value];
    WaitMs(1);
    P0 = 0x00;
}

void ShowNumber(unsigned int value)
{
    ShowDigit(1, value / 1000 % 10);
    ShowDigit(2, value / 100 % 10);
    ShowDigit(3, value / 10 % 10);
    ShowDigit(4, value % 10);
}

void main(void)
{
    P2 = 0xFF;
    for (;;) {
        ShowNumber(num);
        if ((P3 & 0x02) == 0) {
            WaitMs(15);
            if ((P3 & 0x02) == 0) {
                num++;
                while ((P3 & 0x02) == 0) {
                }
            }
        }
    }
}`
  },
  {
    id: "matrix-key",
    title: "矩阵键盘读键码",
    chapter: "矩阵键盘与行列扫描",
    goal: "按住开发板上 4×4 矩阵键盘里的任意一个键，LCD1602 第一行显示它的键码（1~16）。",
    points: [
      "16 个键只占 8 根线：4 行接 P1.7~P1.4，4 列接 P1.3~P1.0。",
      "逐行拉低，再读 4 列；哪一列为 0，就说明该行该列的键被按下。",
      "每换一行都要先把 P1 恢复成 0xFF，避免上一行的电平串到下一行。",
      "键码按行优先编号：行号×4 + 列号 + 1，左上角是 1，右下角是 16。",
      "松手后函数返回 0；主循环要用一个变量把非零键码留住再显示。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "matrix-key",
    code: `#include <REGX52.H>

sbit LcdRs = P2^6;
sbit LcdRw = P2^5;
sbit LcdEn = P2^7;

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void LcdWrite(unsigned char value, unsigned char isData)
{
    LcdRs = isData;
    LcdRw = 0;
    P0 = value;
    LcdEn = 1;
    WaitMs(1);
    LcdEn = 0;
    WaitMs(1);
}

void LcdCommand(unsigned char c)
{
    LcdWrite(c, 0);
}

void LcdData(unsigned char d)
{
    LcdWrite(d, 1);
}

void LcdInit(void)
{
    LcdCommand(0x38);
    LcdCommand(0x0C);
    LcdCommand(0x06);
    LcdCommand(0x01);
}

void LcdPuts(unsigned char row, unsigned char col, unsigned char text[])
{
    unsigned char i = 0;

    LcdCommand(((row == 1) ? 0x80 : 0xC0) + col - 1);
    while (text[i] != 0) {
        LcdData(text[i]);
        i++;
    }
}

void LcdShow2(unsigned char row, unsigned char col, unsigned char value)
{
    LcdCommand(((row == 1) ? 0x80 : 0xC0) + col - 1);
    LcdData('0' + value / 10);
    LcdData('0' + value % 10);
}

unsigned char ScanKeypad(void)
{
    unsigned char row;
    unsigned char col;

    for (row = 0; row < 4; row++) {
        P1 = ~(0x80 >> row);
        for (col = 0; col < 4; col++) {
            if ((P1 & (0x08 >> col)) == 0) {
                return row * 4 + col + 1;
            }
        }
    }
    return 0;
}

void main(void)
{
    unsigned char key;

    LcdInit();
    LcdPuts(1, 1, "Key:");
    for (;;) {
        key = ScanKeypad();
        if (key != 0) {
            LcdShow2(1, 5, key);
            while (ScanKeypad() != 0) {
            }
        }
    }
}`
  },
  {
    id: "timer-clock",
    title: "定时器中断做秒表",
    chapter: "定时器与中断（1 ms 中断）",
    goal: "数码管显示 分-秒，从 00-00 开始每秒加一，到 00-59 进位。",
    points: [
      "TMOD 低 4 位选择定时器 0；0x01 表示 16 位定时、不自装载。",
      "12 MHz 下一个机器周期是 1 µs，定 1 ms 需要数 1000 个数，初值为 65536-1000。",
      "TR0 启动计数，ET0 允许定时器中断，EA 打开总中断。",
      "溢出后硬件不会自动装回初值，中断里必须重新写 TH0/TL0。",
      "中断里的计数变量要加 static，否则每次进入中断都会被重新初始化。",
      "主循环只负责刷新数码管，秒计数交给中断，两者互不阻塞。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "timer-clock",
    code: `#include <REGX52.H>

unsigned char Min = 0;
unsigned char Sec = 0;

unsigned char SegCode[11] = {
    0x3F, 0x06, 0x5B, 0x4F, 0x66,
    0x6D, 0x7D, 0x07, 0x7F, 0x6F, 0x40
};

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void SelectDigit(unsigned char pos)
{
    P2 = (P2 & 0xE3) | ((8 - pos) << 2);
}

void ShowDigit(unsigned char pos, unsigned char value)
{
    SelectDigit(pos);
    P0 = SegCode[value];
    WaitMs(1);
    P0 = 0x00;
}

void Timer0Init(void)
{
    TMOD &= 0xF0;
    TMOD |= 0x01;
    TH0 = 0xFC;
    TL0 = 0x18;
    ET0 = 1;
    EA = 1;
    TR0 = 1;
}

void Timer0ISR(void) interrupt 1
{
    static unsigned int ticks;

    TH0 = 0xFC;
    TL0 = 0x18;
    ticks++;
    if (ticks >= 1000) {
        ticks = 0;
        Sec++;
        if (Sec >= 60) {
            Sec = 0;
            Min++;
            if (Min >= 100) {
                Min = 0;
            }
        }
    }
}

void main(void)
{
    Timer0Init();
    for (;;) {
        ShowDigit(1, Min / 10);
        ShowDigit(2, Min % 10);
        ShowDigit(3, 10);
        ShowDigit(4, Sec / 10);
        ShowDigit(5, Sec % 10);
    }
}`
  },
  {
    id: "uart-hello",
    title: "串口发送 Hello",
    chapter: "串口发送与 printf 调试",
    goal: "每秒钟往串口发两行文字；切到左下角「串口」标签就能看到输出。",
    points: [
      "SBUF 是收发共用的字节寄存器，写入后启动一次发送。",
      "发送完成时硬件把 TI 置 1，软件必须清零，才能开始下一次发送。",
      "SCON=0x40 选择模式 1（8 位数据）；TH1/TL1 决定波特率。",
      "字符串以 0 结尾，发送函数逐字节输出，直到读到 0 为止。",
      "串口最适合输出调试信息，比只盯着数码管猜变量值更直接。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "uart-hello",
    code: `#include <REGX52.H>

void WaitMs(unsigned int ms)
{
    unsigned int a = ms;
    unsigned int b;

    while (a) {
        b = 118;
        while (b) {
            b--;
        }
        a--;
    }
}

void UartBegin(void)
{
    SCON = 0x40;
    TMOD &= 0x0F;
    TMOD |= 0x20;
    TH1 = 0xFA;
    TL1 = 0xFA;
    TR1 = 1;
}

void UartPutChar(unsigned char c)
{
    SBUF = c;
    while (TI == 0) {
    }
    TI = 0;
}

void UartPuts(unsigned char text[])
{
    unsigned char i = 0;

    while (text[i] != 0) {
        UartPutChar(text[i]);
        i++;
    }
}

void main(void)
{
    UartBegin();
    for (;;) {
        UartPuts("Hello 51!\\r\\n");
        UartPuts("STC89C52RC\\r\\n");
        WaitMs(1000);
    }
}`
  },
  {
    id: "ext-int",
    title: "外部中断：K3 一按就响应",
    chapter: "外部中断 INT0 / INT1",
    goal: "按下 K3（P3.2）瞬间进中断，8 个 LED 按次数加一；主循环里一行按键代码都没有。",
    points: [
      "INT0 固定在 P3.2，板上对应 K3；按下时产生从高到低的下降沿。",
      "IT0=1 选择下降沿触发，IT0=0 则是低电平触发。",
      "EX0 允许外部中断 0，EA 打开总中断，两者缺一不可。",
      "中断由事件触发，主循环不需要反复查询按键。",
      "中断服务函数里的计数变量要加 static 或声明为全局变量，否则每次进入都会被重置。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "ext-int",
    code: `#include <REGX52.H>

unsigned char cnt = 0;

void Int0Begin(void)
{
    IT0 = 1;
    EX0 = 1;
    EA = 1;
}

void Int0ISR(void) interrupt 0
{
    cnt++;
    P2 = ~cnt;
}

void main(void)
{
    P2 = 0xFF;
    Int0Begin();
    for (;;) {
    }
}`
  },
  {
    id: "uart-echo",
    title: "串口回显（接收 + interrupt 4）",
    chapter: "串口接收与调试",
    goal: "在左下角「串口」标签的输入框打字发送，板子收到什么就原样发回来（回显）。",
    points: [
      "REN=1 才允许接收；SCON=0x50 比只发送时的 0x40 多了这一位。",
      "收到字节后 SBUF 里是数据，RI 被置 1，软件读走数据后要清 RI。",
      "发送完成 TI 和接收完成 RI 共用中断 4，进入中断后要分别判断。",
      "回显是检查串口收发链路的最小实验：发什么就回什么。",
      "先读 SBUF 再清 RI；顺序反了可能把刚收到的字节丢掉。",
    ],
    fileName: "main.c · STC89C52RC",
    chipId: "stc89c52rc",
    check: "uart-echo",
    code: `#include <REGX52.H>

void UartBegin(void)
{
    SCON = 0x50;
    TMOD &= 0x0F;
    TMOD |= 0x20;
    TH1 = 0xFA;
    TL1 = 0xFA;
    TR1 = 1;
    ES = 1;
    EA = 1;
}

void UartPutChar(unsigned char c)
{
    SBUF = c;
    while (TI == 0) {
    }
    TI = 0;
}

void UartISR(void) interrupt 4
{
    unsigned char c;

    if (RI) {
        c = SBUF;
        RI = 0;
        UartPutChar(c);
    }
    if (TI) {
        TI = 0;
    }
}

void main(void)
{
    UartBegin();
    for (;;) {
    }
}`
  },

  {
    id: "uart2-spi-param",
    title: "UART2 + SPI Flash：串口回显与参数保存",
    chapter: "STC15 片外 Flash 参数区",
    goal: "上电先打印 R=参数；发 ? 返回 P=参数，发 W 让参数加一并写进 SPI Flash，其他字节原样回显；重新运行后参数还在。",
    points: [
      "STC15 的 UART2 用 S2CON / S2BUF，T2 做波特率：S2CON=0x50 打开接收，T2 重装 0xFF00，AUXR=0x14 让 T2 按 1T 跑，约 11719 bps。",
      "UART2 的中断向量是 8，但回显里既收又发，最容易踩到“中断里清 S2TI 把主循环的发送等待卡死”；本例先用轮询，把收发和 Flash 链路跑通。",
      "S2CON 在真芯片上不可位寻址，所以收发标志用 S2CON & 0x02 / S2CON & 0x01 读写；虚拟机虽然提供 S2TI / S2RI 别名，但真实 C51 编译器会报 C202，不要依赖它。",
      "SPI 用 SPCTL=0xD0：SSIG=1 软件片选、SPEN=1、MSTR=1、模式 0、SCLK/4；P1.2 是 SS，P1.3/P1.4/P1.5 是 MOSI/MISO/SCLK。",
      "25Q80 的命令是 1 字节命令 + 3 字节地址 + 数据；地址只发 2 字节会把数据当成第三个地址字节，读回永远是 FF。",
      "写之前先发 0x06 WREN，再发 0x02 PAGE PROGRAM；写完整等待 RDSR 的 WIP 位清零，否则下一次读写可能落在写周期里。",
      "参数区用地址 0x0000：擦除后是 0xFF，读到 0xFF 就写默认值 0；之后 W 命令把参数加一并写回，重新上电先读出来。",
    ],
    fileName: "main.c · STC15F2K60S2",
    chipId: "stc15f2k60s2",
    check: "uart2-param",
    code: `#include <REGX52.H>

#define CMD_WREN  0x06
#define CMD_WRITE 0x02
#define CMD_READ  0x03
#define CMD_RDSR  0x05

sbit SS = P1^2;

unsigned char param;

void Uart2Send(unsigned char b)
{
    S2BUF = b;
    while (!(S2CON & 0x02));
    S2CON &= ~0x02;
}

void Uart2SendU8(unsigned char v)
{
    if (v >= 100) Uart2Send('0' + v / 100);
    if (v >= 10)  Uart2Send('0' + (v / 10) % 10);
    Uart2Send('0' + v % 10);
}

void Uart2Init(void)
{
    S2CON = 0x50;
    T2H = 0xFF;
    T2L = 0x00;
    AUXR |= 0x04;
    AUXR |= 0x10;
}

unsigned char SpiXfer(unsigned char b)
{
    SPDAT = b;
    while (!(SPSTAT & 0x80));
    SPSTAT = 0x80;
    return SPDAT;
}

void SpiInit(void)
{
    P1 = 0xFF;
    SPCTL = 0xD0;
    SPSTAT = 0x80;
    SS = 1;
}

unsigned char FlashRead(unsigned int addr)
{
    unsigned char v;
    SS = 0;
    SpiXfer(CMD_READ);
    SpiXfer(0x00);
    SpiXfer(addr >> 8);
    SpiXfer(addr & 0xFF);
    v = SpiXfer(0x00);
    SS = 1;
    return v;
}

void FlashWait(void)
{
    unsigned char s;
    SS = 0;
    SpiXfer(CMD_RDSR);
    do { s = SpiXfer(0x00); } while (s & 0x01);
    SS = 1;
}

void FlashWrite(unsigned int addr, unsigned char v)
{
    SS = 0; SpiXfer(CMD_WREN); SS = 1;
    SS = 0;
    SpiXfer(CMD_WRITE);
    SpiXfer(0x00);
    SpiXfer(addr >> 8);
    SpiXfer(addr & 0xFF);
    SpiXfer(v);
    SS = 1;
    FlashWait();
}

void Uart2Poll(void)
{
    unsigned char c;
    if (!(S2CON & 0x01)) return;
    c = S2BUF;
    S2CON &= ~0x01;
    if (c == '?') {
        Uart2Send('P'); Uart2Send('=');
        Uart2SendU8(param);
        Uart2Send(13); Uart2Send(10);
    } else if (c == 'W') {
        param++;
        FlashWrite(0x0000, param);
        Uart2Send('W'); Uart2Send('=');
        Uart2SendU8(param);
        Uart2Send(13); Uart2Send(10);
    } else {
        Uart2Send(c);
    }
}

void main(void)
{
    SpiInit();
    Uart2Init();
    param = FlashRead(0x0000);
    if (param == 0xFF) {
        param = 0;
        FlashWrite(0x0000, param);
    }
    Uart2Send('R'); Uart2Send('=');
    Uart2SendU8(param);
    Uart2Send(13); Uart2Send(10);
    while (1) {
        Uart2Poll();
    }
}`
  },
  {
    id: "softpwm16-irq",
    title: "16 位软件 PWM：中断改写比较值",
    chapter: "STC15 PCA 高速输出与软件 PWM",
    goal: "用 PCA 的 ECOM+MAT+TOG 在 P1.1 输出 16 位分辨率 PWM：周期 0x4000、占空比 25%；板级卡实测周期 0x4000、约 183.1 Hz、占空 25.0%。",
    points: [
      "CCAPM0=0x4D 打开 ECOM+MAT+TOG+ECCF：比较命中时硬件自动翻转 CCP0，并允许 PCA 中断 7；CMOD=0x02 选 SYSclk/2，12 MHz 下 PCA 计数频率 6 MHz。",
      "CCAP0H:CCAP0L 是 16 位比较值，不是占空比寄存器。TOG 模式每命中一次只翻转一次引脚，所以要在中断里改写下一次比较值，才能拼出高低电平两段。",
      "PWM_PERIOD=0x4000（16384 个 PCA 计数），PWM_HIGH=0x1000（4096 个计数）：高电平 25%，完整 PWM 频率 = 6 MHz / 2 / 0x4000 ≈ 183.1 Hz，高电平约 682.7 µs、低电平约 2.048 ms。",
      "启动时 P1=0xFF 让 CCP0 先为高；第一次比较值设成 0x1000，命中后翻低。中断里按 lowNext 交替加低电平长度 0x3000 或高电平长度 0x1000，比较值自然在 0x1000、0x4000、0x5000、0x8000… 之间前进。",
      "16 位加法溢出会自己回绕，不需要额外处理 0xFFFF→0x0000；示例先写 CCAP0H、再写 CCAP0L，让新比较值尽快完整。严格无毛刺应在 CR=0 或远离当前计数的安全窗口改值，本示例未做双缓冲。",
      "ISR 里必须清 CCF0，否则中断会一直重入；ECCF 只负责允许 PCA 中断，EA 还要单独打开。",
      "这是软件 PWM，不是硬件 PWM：每个边沿都要 CPU 进中断，频率越高、占空比越窄，ISR 时间越紧张；板级卡从实际边沿间隔测周期和占空比，比只看 CCAP 寄存器可靠。",
    ],
    fileName: "main.c · STC15F2K60S2",
    chipId: "stc15f2k60s2",
    check: "softpwm",
    code: `#include <REGX52.H>

#define PWM_PERIOD 0x4000
#define PWM_HIGH   0x1000

bit lowNext;

void PCAISR(void) interrupt 7
{
    unsigned int t;

    CCF0 = 0;
    t = ((unsigned int)CCAP0H << 8) | CCAP0L;
    if (lowNext) t += PWM_HIGH;
    else t += PWM_PERIOD - PWM_HIGH;
    CCAP0H = (unsigned char)(t >> 8);
    CCAP0L = (unsigned char)t;
    lowNext = !lowNext;
}

void main(void)
{
    P1 = 0xFF;
    CMOD = 0x02;
    CL = 0;
    CH = 0;
    CCAP0L = (unsigned char)(PWM_HIGH & 0xFF);
    CCAP0H = (unsigned char)(PWM_HIGH >> 8);
    CCAPM0 = 0x4D;
    lowNext = 0;
    EA = 1;
    CR = 1;
    while (1) {
    }
}`
  },
  {
    id: "pca-capture-width",
    title: "PCA 16 位捕获：用 T0CLKO 测脉宽",
    chapter: "STC15 PCA 捕获与中断",
    goal: "把 CCP0 切到 P3.5，用 T0CLKO 在同一引脚输出约 1.953 kHz 方波；PCA 以 1 MHz 捕获上升/下降沿，理论高电平 0x0100、周期 0x0200，虚拟板按 5 µs 步进约 0x00FA / 0x01F4。",
    points: [
      "CCAPM0=0x31 打开 CAPP+CAPN+ECCF：上升沿和下降沿都把当前 PCA 计数锁存到 CCAP0H:CCAP0L，并允许中断 7；CCF0 仍要 ISR 写 0 清。",
      "P_SW1 的 CCP_S1:S0=01 把 CCP0 从 P1.1 切到 P3.5；INT_CLKO.T0CLKO=1 让 T0 每次溢出翻转 P3.5，TMOD=0x02、TH0=0 时 T0 每 256 个机器周期溢出一次。",
      "12 MHz、12T 下 T0 溢出周期 256 µs，T0CLKO 高低各 256 µs；CMOD=0x00 选 PCA=SYSclk/12=1 MHz，所以理论高电平 0x0100 计数、完整周期 0x0200。",
      "ISR 读 CCAP0H:CCAP0L 后先看 P3.5：高电平说明刚发生上升沿，记下 lastCap；低电平说明刚发生下降沿，用 now-lastCap 得到高电平宽度；相邻两次上升沿的差就是周期。这里用 P3 & 0x20 读引脚，避开不同头文件对 P3_5/P35 的命名差异。",
      "16 位减法会按 0x10000 回绕，跨 0xFFFF 的差值仍然正确；highCnt、periodCnt 用 unsigned int，别用 char 截断。",
      "虚拟板按 5 µs 语句步进，T0CLKO 捕获值会比理论值略小（实测约 0x00FA / 0x01F4；浏览器调度抖动时高电平可能到 0x012C）；真实芯片是 0x0100 / 0x0200。",
      "这是输入捕获，不是 PWM 输出：CCP0 在捕获模式下不能再当高速输出；要同时输出波形，得换另一个 CCP 通道或引脚。"
    ],
    fileName: "main.c · STC15F2K60S2",
    chipId: "stc15f2k60s2",
    check: "pca-capture",
    code: `#include <REGX52.H>

unsigned int lastCap;
unsigned int highCnt;
unsigned int periodCnt;
bit haveLast;
unsigned char edges;

void PCAISR(void) interrupt 7
{
    unsigned int now;

    CCF0 = 0;
    now = ((unsigned int)CCAP0H << 8) | CCAP0L;
    if (P3 & 0x20) {
        edges++;
        if (haveLast) periodCnt = now - lastCap;
        lastCap = now;
        haveLast = 1;
    } else if (haveLast) {
        highCnt = now - lastCap;
    }
}

void main(void)
{
    P3 = 0xFF;
    P_SW1 = (P_SW1 & 0x3F) | 0x10;
    CMOD = 0x00;
    CL = 0;
    CH = 0;
    CCAPM0 = 0x31;
    EA = 1;
    CR = 1;
    TMOD = 0x02;
    TH0 = 0;
    TL0 = 0;
    INT_CLKO |= 0x01;
    TR0 = 1;
    while (1) {
        P2 = (unsigned char)~edges;
    }
}`
  },
  {
    id: "uart2-9bit-address",
    title: "UART2 9 位帧：地址过滤与数据接收",
    chapter: "STC15 串口2 多机通信",
    goal: "用第 9 位区分地址帧和数据帧：S2SM2=1 时只收地址帧；收到本机地址 0x32 后清 S2SM2 接收数据，收到其他地址则重新置 S2SM2，后续数据帧由硬件丢弃。",
    points: [
      "STC15 UART2 的 9 位帧由 S2SM0=1 打开；第 9 位不在 S2BUF 里，发送用 S2TB8、接收用 S2RB8。8 位模式下这两位没有意义。",
      "S2CON=0xB0 = S2SM0(0x80) + S2SM2(0x20) + S2REN(0x10)：9 位可变波特率、只收地址帧、允许接收；T2H:T2L=0xFF00、AUXR=0x14 让 T2 按 1T 跑，约 11719 bps。",
      "S2CON 在真芯片不可位寻址：用 S2CON & 0x04 读 RB8、S2CON & 0x20 改 SM2、S2CON & 0x02/0x01 收发标志；直接写 S2RB8/S2SM2 位名会被真实 C51 编译器报 C202。",
      "硬件的地址过滤：SM2=1 时第 9 位为 0 的数据帧被直接丢弃，S2RI 不置；只有第 9 位为 1 的地址帧进 S2BUF。地址匹配后必须由软件清 SM2，数据帧才会进来。",
      "地址不匹配时重新置 SM2，后续数据帧继续被硬件丢弃；selected 只负责软件层是否回显，不能代替 SM2，否则别的节点数据会覆盖 S2BUF。",
      "Uart2Send 先清 S2TB8 再写 S2BUF，保证回显是数据帧；发送后等 S2TI 置位再软件清 0。不要在中断里死等发送完成，本例用主循环轮询。",
      "虚拟板 UART2 卡的第 9 位下拉就是 S2TB8：选 1 发地址帧，选 0 发数据帧；本讲用地址 0x32（字符 2），日志里 OK/NO/DA 分别是匹配、不匹配、数据 A。",
    ],
    fileName: "main.c · STC15F2K60S2",
    chipId: "stc15f2k60s2",
    check: "uart2-9bit",
    code: `#include <REGX52.H>

#define MY_ADDR 0x32

bit selected;

void Uart2Send(unsigned char b)
{
    S2CON &= ~0x08;          /* 回显按数据帧发：第 9 位 = 0 */
    S2BUF = b;
    while (!(S2CON & 0x02));
    S2CON &= ~0x02;
}

void Uart2SendCRLF(void)
{
    Uart2Send(13);
    Uart2Send(10);
}

void Uart2Init(void)
{
    S2CON = 0xB0;            /* 9 位 + REN + SM2 */
    T2H = 0xFF;
    T2L = 0x00;
    AUXR |= 0x04;
    AUXR |= 0x10;
}

void Uart2Poll(void)
{
    unsigned char c;

    if (!(S2CON & 0x01)) return;   /* 没有 S2RI */
    c = S2BUF;
    S2CON &= ~0x01;                /* 读走 S2BUF 后清 S2RI */
    if (S2CON & 0x04) {            /* RB8=1：地址帧 */
        if (c == MY_ADDR) {
            selected = 1;
            S2CON &= ~0x20;        /* 匹配本机：允许数据帧 */
            Uart2Send('O');
            Uart2Send('K');
            Uart2SendCRLF();
        } else {
            selected = 0;
            S2CON |= 0x20;         /* 不是本机：继续只收地址 */
            Uart2Send('N');
            Uart2Send('O');
            Uart2SendCRLF();
        }
    } else if (selected) {         /* RB8=0：数据帧 */
        Uart2Send('D');
        Uart2Send(c);
        Uart2SendCRLF();
    }
}

void main(void)
{
    Uart2Init();
    Uart2Send('R');
    Uart2SendCRLF();
    while (1) {
        Uart2Poll();
    }
}`
  },
  {
    id: "pca-compare-timer",
    title: "PCA 16 位比较：10 ms 软件定时器",
    chapter: "STC15 PCA 比较与软件定时器",
    goal: "用 PCA 16 位比较和中断 7 做一个 10 ms 软件定时器：每次比较命中后重装 CCAP0H:CCAP0L，累计 50 次翻转 P2.0，得到 500 ms 心跳。",
    points: [
      "CCAPM0=0x49 = ECOM(0x40) + MAT(0x08) + ECCF(0x01)：打开 16 位比较、比较命中置 CCF0、允许 PCA 中断 7；它和捕获模式 0x31 用的是同一组 CCAP0 寄存器，但方向相反。",
      "CMOD=0x02 选 SYSclk/2：12 MHz 下 PCA 计数 6 MHz，1 个计数约 1/6 µs；PERIOD=0xEA60（60000）对应 60000 / 6 MHz = 10 ms。",
      "首个比较值就写 0xEA60，不要写 65536-60000：PCA 计数器上电从 0 开始，CH:CL 计数到 CCAP0H:CCAP0L 才命中；写 60000 才是 10 ms 后的第一次中断。",
      "中断里先清 CCF0，再读回当前 CCAP0H:CCAP0L，加 0xEA60 后先写 CCAP0L、再写 CCAP0H；比较值会按 0xEA60 → 0xD4C0 → 0xB920 … 自然回绕，每次间隔仍是 60000 个计数。",
      "CCF0 由硬件置位、必须由软件写 0；如果不清，中断会一直挂着。ECCF 只负责允许中断，EA 和 CR 还要分别打开全局中断和 PCA 计数。",
      "total 记录累计 10 ms 中断次数，ticks 每 50 次把 P2.0 翻转一次；P2 初值 0xFF，所以 P2.0 每 500 ms 变一次，主循环保持空转，所有工作都在 ISR 里完成。",
      "比较模式和捕获模式不要混：捕获是引脚边沿把 CH:CL 锁进 CCAP（第 18 讲），比较是把 CCAP 和 CH:CL 比较后置 CCF（本讲）；本讲不关心 CCP0 引脚，只用中断做软件定时。",
    ],
    fileName: "main.c · STC15F2K60S2",
    chipId: "stc15f2k60s2",
    check: "pca-compare",
    code: `#include <REGX52.H>

#define PERIOD 0xEA60        /* 60000 个 PCA 计数 = 10 ms @ 6 MHz */

unsigned int total;
unsigned char ticks;

void PCAISR(void) interrupt 7
{
    unsigned int next;

    CCF0 = 0;
    next = ((unsigned int)CCAP0H << 8) | CCAP0L;
    next += PERIOD;
    CCAP0L = next;
    CCAP0H = next >> 8;
    total++;
    ticks++;
    if (ticks >= 50) {
        ticks = 0;
        P2 ^= 0x01;
    }
}

void main(void)
{
    P2 = 0xFF;
    CMOD = 0x02;
    CL = 0;
    CH = 0;
    CCAP0L = PERIOD & 0xFF;
    CCAP0H = PERIOD >> 8;
    CCAPM0 = 0x49;
    EA = 1;
    CR = 1;
    while (1) { }
}`
  },
  {
    id: "spi-master-wcol",
    title: "SPI 主机 WCOL：单字节缓冲写冲突",
    chapter: "STC15 SPI 单缓冲边界",
    goal: "在 375 kHz 下让两次 SPDAT 写入撞上同一次传输：WCOL 置 1、第二个字节被丢弃，当前 0x9F 继续发完；清标志后下一字节正常读到 JEDEC ID 的 EF。",
    points: [
      "SPI 发送是单缓冲、接收是双缓冲：前一个字节还在移位时写 SPDAT，新字节不会排队，而是被丢掉，同时把 SPSTAT.WCOL 置 1。",
      "SPCTL=0xD3 = SSIG(0x80) + SPEN(0x40) + MSTR(0x10) + SPR1(0x02) + SPR0(0x01)，SPI 时钟 = 12 MHz / 32 = 375 kHz；8 位约 21.3 µs，虚拟机里会跨约 5 个语句节拍，才留出可观察的碰撞窗口。",
      "SPSTAT 的 bit7 是 SPIF（传输完成），bit6 是 WCOL（写冲突）；两者都是写 1 清零，所以 SPSTAT = 0xC0 一次清两个标志。",
      "WCOL 不会取消当前传输：0x9F 继续移出，碰撞时写入的 0x00 丢失；所以第一次读 SPDAT 是 0xFF，不是 EF，也不是 00。",
      "要补发丢失的字节，先等 SPIF=1、再写 SPSTAT=0xC0 清标志，然后重新写 SPDAT；本讲第二个 0x00 就是这样正常发出并读回 EF 的。",
      "0xD0 的 SPI/4 在 12 MHz 下只要 2.7 µs，比一条语句还短，两次写通常不会撞上；把时钟放慢到 375 kHz，单缓冲边界才容易在示波器/变量监视里看见。",
      "SSIG=1 时 P1.2 只当普通 GPIO 用，仍然要手动拉低 SS 再发 Flash 命令；SS 拉高后虚拟 Flash 回到命令态。",
    ],
    fileName: "main.c · STC15F2K60S2",
    chipId: "stc15f2k60s2",
    check: "spi-wcol",
    code: `#include <REGX52.H>

#define SPIF 0x80
#define WCOL 0x40

sbit SS = P1^2;

unsigned char first;
unsigned char second;
unsigned char wcol;
unsigned char cleared;

void main(void)
{
    P1 = 0xFF;
    SPCTL = 0xD3;          /* 主机、模式 0、SPI/32：375 kHz */
    SPSTAT = SPIF | WCOL;
    SS = 0;

    SPDAT = 0x9F;          /* 第 1 次传输开始 */
    SPDAT = 0x00;          /* 传输中再写：WCOL=1，这一字节丢弃 */
    wcol = (SPSTAT & WCOL) ? 1 : 0;

    while (!(SPSTAT & SPIF));
    first = SPDAT;         /* 0xFF：当前传输继续完成 */

    SPSTAT = SPIF | WCOL;  /* 写 1 清 SPIF/WCOL */
    cleared = (SPSTAT & WCOL) ? 1 : 0;

    SPDAT = 0x00;          /* 正常发下一字节 */
    while (!(SPSTAT & SPIF));
    second = SPDAT;        /* 0xEF：JEDEC ID 第 1 字节 */

    SS = 1;
    while (1) { }
}`
  },
  {
    id: "uart2-parity",
    title: "UART2 9 位帧：第 9 位做奇偶校验",
    chapter: "STC15 串口2 校验边界",
    goal: "把 UART2 的第 9 位当偶校验位：发送前算出 8 位数据的奇偶性写进 S2TB8；接收后从 S2RB8 取回并与 S2BUF 重算的校验位比较，合法帧回 D，错误帧回 E。",
    points: [
      "UART2 的 9 位帧既能做地址帧，也能做校验帧：S2SM0=1 打开 9 位模式；第 9 位发送用 S2TB8、接收用 S2RB8，不在 S2BUF 里。",
      "本讲用偶校验：8 位数据里 1 的个数为奇数时校验位写 1，为偶数时写 0，保证数据位加校验位一共是偶数个 1。0x55（0101 0101）有 4 个 1，校验位是 0；0x01 只有 1 个 1，校验位是 1。",
      "S2CON 在真芯片不可位寻址：S2TB8 是 bit3（0x08）、S2RB8 是 bit2（0x04），要用掩码读写；直接写 S2TB8/S2RB8 位名会被真实 C51 编译器报 C202。",
      "接收端先读 S2BUF，再用 S2CON & 0x04 取第 9 位，拿它和 Parity(S2BUF) 比较；不管对错都要先读走 S2BUF、清 S2RI，否则下一帧进不来。",
      "合法帧回 D + 数据字节，错误帧回 E + 数据字节；错误帧只丢弃这一帧，不关闭接收，所以下一帧仍能继续校验。",
      "S2CON=0x90 = S2SM0(0x80) + S2REN(0x10)，S2SM2=0：所有 9 位帧都进 S2BUF，校验由软件做；如果打开 SM2，第 9 位为 0 的帧会被硬件直接丢掉，就轮不到软件校验了。",
      "虚拟板 UART2 卡的第 9 位下拉就是发送方的 S2TB8：输入 U（0x55）时选 0 是合法偶校验帧，选 1 是错误帧；卡片日志会分别出现 DU 和 EU。",
    ],
    fileName: "main.c · STC15F2K60S2",
    chipId: "stc15f2k60s2",
    check: "uart2-parity",
    code: `#include <REGX52.H>

unsigned char okCount;
unsigned char errCount;

unsigned char Parity(unsigned char b)
{
    unsigned char p = 0;

    while (b) {
        p ^= (b & 0x01);
        b >>= 1;
    }
    return p;
}

void Uart2Send(unsigned char b)
{
    if (Parity(b)) S2CON |= 0x08;   /* S2TB8 = 1 */
    else S2CON &= ~0x08;           /* S2TB8 = 0 */
    S2BUF = b;
    while (!(S2CON & 0x02));
    S2CON &= ~0x02;                /* 清 S2TI */
}

void Uart2SendCRLF(void)
{
    Uart2Send(13);
    Uart2Send(10);
}

void Uart2Init(void)
{
    S2CON = 0x90;                  /* 9 位 + REN，SM2=0 */
    T2H = 0xFF;
    T2L = 0x00;
    AUXR |= 0x04;
    AUXR |= 0x10;
}

void Uart2Poll(void)
{
    unsigned char c;
    unsigned char rb8;

    if (!(S2CON & 0x01)) return;   /* 没有 S2RI */
    c = S2BUF;
    rb8 = (S2CON & 0x04) ? 1 : 0;  /* S2RB8 */
    S2CON &= ~0x01;                /* 读走 S2BUF 后清 S2RI */

    if (rb8 == Parity(c)) {
        okCount++;
        Uart2Send('D');
        Uart2Send(c);
        Uart2SendCRLF();
    } else {
        errCount++;
        Uart2Send('E');
        Uart2Send(c);
        Uart2SendCRLF();
    }
}

void main(void)
{
    Uart2Init();
    Uart2Send('R');
    Uart2SendCRLF();
    while (1) {
        Uart2Poll();
    }
}`
  },
  {
    id: "stc12-adc",
    title: "10 位 ADC：电位器做成 8 档灯柱",
    chapter: "STC12 ADC 采样",
    goal: "把 P1.0 切成模拟输入，轮询 ADC_CONTR 的完成标志读回 10 位结果的高 8 位，再用 v>>5 分成 0~7 档，让 P2 的 8 颗灯从 D8 往 D1 依次点亮。",
    points: [
      "STC12C5A60S2 内置 8 通道 10 位 ADC，输入脚就是 P1.0~P1.7。P1ASF 的哪一位写 1，对应引脚才切成模拟输入；写 0 的引脚仍是普通 IO，读回值没有意义。",
      "ADC_CONTR 的位：0x80 是 ADC_POWER，0x08 是 ADC_START，0x10 是 ADC_FLAG，低 3 位 CHS 选通道。写 START 启动一次转换，转换结束时硬件把 FLAG 置 1，软件写 0 清除。",
      "上电后要等约 1 ms 再启动第一次转换（本例 Delay1ms）；真实芯片在切换通道后也建议先丢一次结果，再取稳定值。",
      "ADRJ 在 STC12 上是 AUXR1.2，不是 STC15 的 CLK_DIV.5。默认 ADRJ=0：ADC_RES 只放 10 位结果的高 8 位，低 2 位被丢掉；要完整 10 位就置 ADRJ=1，再读 ADC_RES（高 2 位）和 ADC_RESL（低 8 位）。",
      "本讲只需要 8 档灯柱，所以直接用高 8 位：v=ADC_RES，n=v>>5 得到 0~7。n=0 时 P2=0xFF 全灭；否则 P2=~(0xFF>>(8-n))，让 D8 往 D1 依次点亮（虚拟板 LED 是低电平亮）。",
      "轮询写法简单但占 CPU；真项目可以开 ADC 中断（向量 5），在 ISR 里取结果。本讲先用轮询把“启动—等标志—清标志—读结果”的时序看清楚。",
      "真实工程用 STC-ISP 生成的 STC12C5A60S2.H；本实验台内置了这些 STC12 寄存器名，所以例程仍写 REGX52.H，换到别的 8051 工程时更好移植。"
    ],
    fileName: "main.c · STC12C5A60S2",
    chipId: "stc12c5a60s2",
    check: "stc12-adc",
    code: `#include <REGX52.H>

void Delay1ms(void)
{
    unsigned int i;
    for (i = 0; i < 600; i++) {
    }
}

unsigned char ReadAdc(unsigned char ch)
{
    ADC_CONTR = 0x80 | ch;
    ADC_CONTR |= 0x08;
    while (!(ADC_CONTR & 0x10)) {
    }
    ADC_CONTR &= ~0x10;
    return ADC_RES;
}

void main(void)
{
    unsigned char v;
    unsigned char n;

    P1ASF = 0x01;
    ADC_CONTR = 0x80;
    Delay1ms();
    P2 = 0xFF;

    for (;;) {
        v = ReadAdc(0);
        n = v >> 5;
        if (n == 0) {
            P2 = 0xFF;
        } else {
            P2 = ~(0xFF >> (8 - n));
        }
    }
}`
  },
  {
    id: "stc12-pca-pwm",
    title: "PCA 9 位 PWM：P1.3 呼吸灯",
    chapter: "STC12 PCA 硬件 PWM",
    goal: "用 CCP0 在 P1.3 输出 9 位 PWM：CMOD=0x08 让 PCA 跑 SYSclk/1，频率 46875 Hz；比较值从 0 加到 250 再减回 0，占空比在 100%~2% 之间来回变化。",
    points: [
      "STC12 只有两路 PCA：CCP0 默认 P1.3、CCP1 默认 P1.4。PWM 模式要 CCAPM0=0x42（ECOM0+PWM0），再把 CR=1 启动 PCA 计数；只配 CCAPM0 不置 CR，引脚不会动。",
      "CMOD 的 CPS 位选 PCA 时钟：CMOD=0x08 → CPS=100 → SYSclk/1=12 MHz。PWM 周期固定 256 个 PCA 时钟，所以 f=12 MHz/256=46875 Hz。",
      "STC12 的 9 位 PWM 没有 STC15 的 EBS1:EBS0 位宽选择，PCA_PWM0 只有 EPC0H/EPC0L。9 位比较值={EPC0L, CCAP0L}，周期仍是 256，所以频率不变；比较值 0x100 恒低（0%）、0x000 恒高（100%），占空比=(256-cmp)/256。",
      "EPC0H=1 时每个周期把 CCAP0H 重装进 CCAP0L。本例每轮同时写 CCAP0L 和 CCAP0H，避免重装把刚写的新值盖回去。",
      "呼吸灯做法：d 从 0 加到 250 再减回 0，写进比较寄存器，占空比从 100% 平滑降到约 2% 再升回去；Wait 的循环次数决定呼吸速度，d 的变化幅度决定最暗能到多少。",
      "引脚冲突要记住：CCP0 默认占 P1.3，而 UART2 的 TxD2 默认也是 P1.3。同一时刻只能选一个功能；要同时用，就把 UART2 切到 P4.2/P4.3（AUXR1 的 S2_P4）。"
    ],
    fileName: "main.c · STC12C5A60S2",
    chipId: "stc12c5a60s2",
    check: "stc12-pca-pwm",
    code: `#include <REGX52.H>

void Wait(unsigned int n)
{
    while (n) {
        n--;
    }
}

void main(void)
{
    unsigned char d = 0;
    unsigned char up = 1;

    CMOD = 0x08;
    CCAPM0 = 0x42;
    CCAP0L = 0;
    CCAP0H = 0;
    PCA_PWM0 = 0x00;
    CR = 1;

    for (;;) {
        CCAP0L = d;
        CCAP0H = d;
        Wait(300);
        if (up) {
            if (d >= 250) {
                up = 0;
            } else {
                d++;
            }
        } else {
            if (d == 0) {
                up = 1;
            } else {
                d--;
            }
        }
    }
}`
  },
  {
    id: "stc12-uart2-brt",
    title: "UART2 + BRT：不占定时器的串口",
    chapter: "STC12 串口2 与独立波特率",
    goal: "用独立波特率发生器 BRT 给 UART2 配 9615 bps（12 MHz、1T、BRT=0xD9），先打印一行标识，再在中断 8 里把收到的字节加上方括号回显。",
    points: [
      "STC12 有两个串口：UART2 用 S2CON/S2BUF，收发标志是 S2RI(bit0)/S2TI(bit1)，和 UART1 的 RI/TI 一样必须软件写 0 清除，否则下一帧进不来。",
      "STC12 没有 T2，UART2 的波特率由独立波特率发生器 BRT 产生：baud=SYSclk/(256-BRT)/32（BRTx12=1，1T）；选 12T 时再除以 12。",
      "12 MHz、1T、BRT=0xD9 时 baud=12 000 000/39/32=9615 bps，和 9600 只差 +0.16%，在允许范围内；11.0592 MHz 的板子常用 BRT=0xFD 得到 9600。",
      "AUXR=0x14：BRTR(bit4)=1 启动 BRT，BRTx12(bit2)=1 选 1T。只写 BRT 不置 BRTR，串口一个字节都发不出去，这是最常见的“配置都对却收不到”的原因。",
      "S2CON=0x50：S2SM0=1 选 8 位可变波特率（方式 1），S2REN=1 允许接收。发送就是写 S2BUF，再等 S2TI 置位并清 0。",
      "UART2 中断向量是 8，使能位是 IE2.0（ES2）+ EA。IE2 不可位寻址，本例整字节写 IE2=0x01，不要写 sbit。",
      "默认引脚 RxD2=P1.2、TxD2=P1.3；AUXR1 的 S2_P4=1 可切到 P4.2/P4.3，避开 PCA 的 CCP0。虚拟板的 UART2 卡可以直接输入字节，观察回显。"
    ],
    fileName: "main.c · STC12C5A60S2",
    chipId: "stc12c5a60s2",
    check: "stc12-uart2-brt",
    code: `#include <REGX52.H>

bit gotByte;
unsigned char rxByte;

void SendChar(unsigned char c)
{
    S2BUF = c;
    while (!(S2CON & 0x02)) {
    }
    S2CON &= ~0x02;
}

void Uart2ISR(void) interrupt 8
{
    if (S2CON & 0x01) {
        rxByte = S2BUF;
        S2CON &= ~0x01;
        gotByte = 1;
    }
    if (S2CON & 0x02) {
        S2CON &= ~0x02;
    }
}

void main(void)
{
    unsigned char i;
    char *msg = "UART2 BRT 9615\\r\\n";

    S2CON = 0x50;
    BRT = 0xD9;
    AUXR = 0x14;
    IE2 = 0x01;
    EA = 1;

    for (i = 0; msg[i] != 0; i++) {
        SendChar(msg[i]);
    }

    for (;;) {
        if (gotByte) {
            gotByte = 0;
            SendChar('[');
            SendChar(rxByte);
            SendChar(']');
        }
    }
}`
  },
  {
    id: "stc12-spi-master",
    title: "硬件 SPI 主机：读 Flash 的 JEDEC ID",
    chapter: "STC12 硬件 SPI 主机",
    goal: "把 SPCTL 配成主机模式（SSIG=1、SPEN=1、MSTR=1、模式 0、fosc/4=3 MHz），先发 0x9F 读 JEDEC ID，再连发 3 个空字节收回 EF 40 18，用串口打印出来。",
    points: [
      "STC12 的硬件 SPI 默认占 P1.4(SS)、P1.5(MOSI)、P1.6(MISO)、P1.7(SCLK)；AUXR1 的 SPI_P4=1 时整组切到 P4.0~P4.3。切脚前先确认这几个引脚没有被 UART2、PCA 或普通 IO 占用。",
      "SPCTL=0xD0 的位含义：SSIG(0x80)=1 忽略 SS 引脚、SPEN(0x40)=1 使能、MSTR(0x10)=1 主机、CPOL/CPHA=00 模式 0、SPR1:SPR0=00 时钟 fosc/4。12 MHz 下 SCLK=3 MHz。",
      "SPSTAT 只有两个有效位：SPIF(0x80) 表示一个字节收发完成，WCOL(0x40) 表示上一字节还没发完又写了 SPDAT。两位都是写 1 清零，所以每收完一字节写 SPSTAT=0xC0。",
      "写 SPDAT 就启动一次 8 位交换；同一个寄存器读出来是从机送回的字节。发送缓冲只有一级，接收还有一级暂存：连发多个字节时要在下一次写之前把上一字节读走，否则会丢。",
      "虚拟从机默认是一颗 2 MB 的 SPI Flash。0x9F 是读 JEDEC ID 的命令，后面跟 3 个空字节把 ID 移出来：EF 是厂商码，40 是存储类型，18 是容量码（2 的 24 次方字节 = 16 Mbit = 2 MB）。",
      "板级 SPI 卡可以把从机切成「回环」：这时发什么就收回什么。做 ID 识别必须保持在 Flash 模式，否则 0x9F 会被原样回传，读出来是 9F 00 00，看起来像「ID 全错」。",
      "SSIG=1 时硬件不会自动拉低片选，单从机可以省掉 SS；一条总线上挂多个从机时，必须用普通 IO 分别控制各自的 SS，并在每条命令前后拉低/拉高。",
      "SPI 也有中断（向量 9，IE2.1 的 ESPI），但一次只交换一字节，轮询 SPIF 已经够快；中断更适合主循环忙、需要后台搬数据的场景。"
    ],
    fileName: "main.c · STC12C5A60S2",
    chipId: "stc12c5a60s2",
    check: "stc12-spi-master",
    code: `#include <REGX52.H>

void UartInit(void)
{
    SCON = 0x50;
    TMOD = 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    TR1 = 1;
}

void PutChar(unsigned char c)
{
    SBUF = c;
    while (!TI) {
    }
    TI = 0;
}

void Puts(char *s)
{
    while (*s) {
        PutChar(*s);
        s++;
    }
}

void PutHex(unsigned char v)
{
    unsigned char h;
    h = v >> 4;
    if (h < 10) {
        PutChar('0' + h);
    } else {
        PutChar('A' + h - 10);
    }
    h = v & 0x0F;
    if (h < 10) {
        PutChar('0' + h);
    } else {
        PutChar('A' + h - 10);
    }
}

unsigned char SpiXfer(unsigned char d)
{
    SPDAT = d;
    while (!(SPSTAT & 0x80)) {
    }
    SPSTAT = 0xC0;
    return SPDAT;
}

void main(void)
{
    unsigned char a;
    unsigned char b;
    unsigned char c;

    UartInit();
    SPCTL = 0xD0;
    SPSTAT = 0xC0;

    Puts("SPI MASTER\\r\\n");
    SpiXfer(0x9F);
    a = SpiXfer(0x00);
    b = SpiXfer(0x00);
    c = SpiXfer(0x00);

    Puts("ID ");
    PutHex(a);
    PutChar(' ');
    PutHex(b);
    PutChar(' ');
    PutHex(c);
    Puts("\\r\\n");

    for (;;) {
    }
}`
  },
  {
    id: "stc12-lvd-int",
    title: "LVD 低压检测：中断 6 与 LVDF",
    chapter: "STC12 电源监控",
    goal: "先清掉上电默认的 PCON.LVDF，再打开 ELVD 和 EA；板上注入一次低电压后进 interrupt 6，ISR 里清 LVDF 并打印序号，连续两次注入能看到 LVD 1、LVD 2。",
    points: [
      "LVD 是电源电压监测：VCC 跌到芯片固定阈值以下时硬件把 PCON.LVDF(bit5) 置 1。阈值由芯片内部设定，不能像 ADC 那样改点；它只回答「电压够不够」，不给具体电压值。",
      "中断向量是 6，使能位是 IE.6 的 ELVD，优先级位是 IP.6 的 PLVD，总开关仍是 EA。只开 ELVD 不开 EA，标志会置位但不会进 ISR。",
      "STC12 的 PCON 复位值是 0x30：LVDF=1、POF=1。也就是说上电时低电压标志本来就是 1，必须先写 PCON &= ~0x20 清掉，再开 ELVD，否则一开中断就立刻进一次「假低电压」。",
      "LVDF 是锁存标志，硬件不会自动清；电压恢复也不会清。ISR 里必须写 LVDF=0，否则中断返回后会马上再次进入，主程序像卡死一样。",
      "清标志建议用 PCON &= ~0x20，只动 bit5；直接写 PCON=0 会顺手改掉 SMOD、POF 等位，串口波特率可能跟着变。",
      "本例用板上「低电压检测 LVD」卡的注入按钮产生事件；虚拟板只负责置 LVDF，电压恢复要再点「清 LVDF」或由程序清。",
      "ISR 要短：只做清标志、计数、置一个「掉电前要保存」的标记，真正的保存放到主循环。LVD 触发时电压已经在阈值附近，ISR 里做耗时操作可能撑不到写完。",
      "PCON.6 是 SMOD0、PCON.4 是 POF，和 LVDF 共用一个字节；读 PCON 时别把 0x30 当成「低电压一直存在」，先分清这三位。"
    ],
    fileName: "main.c · STC12C5A60S2",
    chipId: "stc12c5a60s2",
    check: "stc12-lvd-int",
    code: `#include <REGX52.H>

unsigned char lvdCnt;

void UartInit(void)
{
    SCON = 0x50;
    TMOD = 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    TR1 = 1;
}

void PutChar(unsigned char c)
{
    SBUF = c;
    while (!TI) {
    }
    TI = 0;
}

void Puts(char *s)
{
    while (*s) {
        PutChar(*s);
        s++;
    }
}

void LvdISR(void) interrupt 6
{
    LVDF = 0;
    lvdCnt++;
    Puts("LVD ");
    PutChar('0' + lvdCnt);
    Puts("\\r\\n");
}

void main(void)
{
    UartInit();
    PCON &= ~0x20;
    ELVD = 1;
    EA = 1;
    Puts("LVD READY\\r\\n");
    for (;;) {
    }
}`
  },
  {
    id: "stc12-pca-compare",
    title: "PCA 16 位捕获：实测高电平与周期",
    chapter: "STC12 PCA 捕获/比较",
    goal: "CMOD=0x00 让 PCA 跑 SYSclk/12=1 MHz，CCAPM0=0x31 同时打开 CCP0 的上升沿与下降沿捕获；板级「波形源」从 P1.3 输入 100 Hz 方波，中断 7 里按边沿算出高电平 5000 个计数、周期 10000 个计数。",
    points: [
      "PCA 只有一个 16 位计数器 CH:CL，两个模块共用：CCP0 默认 P1.3，CCP1 默认 P1.4；AUXR1 的 PCA_P4=1 时 ECI/CCP0/CCP1 整组切到 P4.1/P4.2/P4.3。",
      "CMOD 的 CPS 位在 STC12 上和 STC15 不一样：000=SYSclk/12、001=/2、010=T0 溢出、011=ECI、100=/1、101=/4、110=/6、111=/8。CMOD=0x00 → 12 MHz/12=1 MHz，一个计数正好 1 µs。",
      "捕获模式 CCAPM0=0x31：CAPP0(0x20) 选上升沿、CAPN0(0x10) 选下降沿、ECCF0(0x01) 允许 CCF0 进中断 7；不要置 ECOM0(0x40)，那是比较/PWM 才用的位。",
      "边沿到来时硬件把当时的 CH:CL 锁进 CCAP0H:CCAP0L，并置 CCF0；捕获值在边沿那一刻就固定了，ISR 晚几条指令再读也不会丢精度。读完先清 CCF0，否则下一跳不会再进中断。",
      "一个引脚要同时认上升沿和下降沿，就在 ISR 里读 P1.3 的当前电平：高电平说明刚发生上升沿，记下起点；低电平说明刚发生下降沿，用本次捕获值减起点得到高电平宽度。",
      "周期用相邻两个下降沿相减：100 Hz 方波周期 10 ms，1 MHz 计数就是 10000；高电平占一半，所以高电平宽度 5000。这两个数都能直接从 CCAP0H:CCAP0L 的差值算出来，不需要额外定时器。",
      "CCF0 必须软件写 0；CF（CCON.7）是 16 位计数器溢出标志，两者共用中断 7。ISR 里先判断 CCF0，别把 CF 当成捕获命中。",
      "16 位捕获值分两个字节读：先读 CCAP0H 再读 CCAP0L，拼成 unsigned int；单读一个字节只能得到一半。",
      "实验台的 CCP 卡新增「波形源」：选 CCP0/CCP1、100 Hz 或 1 kHz，打开开关就从对应引脚输入方波，不需要飞线。本例默认 CCP0/P1.3、100 Hz，正好落在 16 位捕获范围内。",
      "1 MHz 计数下，16 位最多量到 65.535 ms；测更慢的信号会溢出回绕，必须降低 PCA 时钟或在 ISR 里累计溢出次数。比较模式 CCAPM0=0x49 仍然保留：ECOM0+MAT0 在 CH:CL 等于比较值时置 CCF0，适合做 10 ms 节拍。"
    ],
    fileName: "main.c · STC12C5A60S2",
    chipId: "stc12c5a60s2",
    check: "stc12-pca-compare",
    code: `#include <REGX52.H>

unsigned int riseAt;
unsigned int fallAt;
unsigned int highCnt;
unsigned int periodCnt;
unsigned char edges;
unsigned char haveRise;
unsigned char haveFall;
unsigned char printed;

void UartInit(void)
{
    SCON = 0x50;
    TMOD = 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    TR1 = 1;
}

void PutChar(unsigned char c)
{
    SBUF = c;
    while (!TI) {
    }
    TI = 0;
}

void Puts(char *s)
{
    while (*s) {
        PutChar(*s);
        s++;
    }
}

void PutDigit(unsigned char d)
{
    PutChar('0' + d);
}

void PutU16(unsigned int v)
{
    PutDigit(v / 10000 % 10);
    PutDigit(v / 1000 % 10);
    PutDigit(v / 100 % 10);
    PutDigit(v / 10 % 10);
    PutDigit(v % 10);
}

void PcaISR(void) interrupt 7
{
    unsigned int now;

    if (CCF0) {
        CCF0 = 0;
        now = ((unsigned int)CCAP0H << 8) | CCAP0L;
        edges++;
        if (P1 & 0x08) {
            riseAt = now;
            haveRise = 1;
        } else if (haveRise) {
            highCnt = now - riseAt;
            if (haveFall) {
                periodCnt = now - fallAt;
            }
            fallAt = now;
            haveFall = 1;
            haveRise = 0;
        }
    }
}

void main(void)
{
    UartInit();
    P1 |= 0x08;
    CMOD = 0x00;
    CCAPM0 = 0x31;
    EA = 1;
    CR = 1;

    Puts("PCA CAP\\r\\n");
    for (;;) {
        if (edges >= 20 && printed == 0) {
            printed = 1;
            Puts("H ");
            PutU16(highCnt);
            Puts(" P ");
            PutU16(periodCnt);
            Puts("\\r\\n");
        }
    }
}`
  },
  {
    id: "stc12-clkout-fe",
    title: "T0 时钟输出 + UART1 帧错误 FE",
    chapter: "STC12 时钟输出与串口诊断",
    goal: "T0 方式 2、初值 0x38，每 200 µs 溢出一次，WAKE_CLKO.T0CLKO 让 P3.4 输出 2.5 kHz 方波；UART1 打开 SMOD0 后把 SCON.7 当 FE 用，收到错误帧就打印 FE 并清标志。",
    points: [
      "STC12 的可编程时钟输出寄存器是 WAKE_CLKO（STC15 是 INT_CLKO）：T0CLKO=bit0 输出到 P3.4，T1CLKO=bit1 输出到 P3.5。写这两位只负责「把溢出接到引脚」，定时器本身还要 TR0/TR1 启动。",
      "输出频率是定时器溢出率的一半：每次溢出翻转一次引脚，两个半周期才组成一个完整方波。T0 方式 2、TH0=TL0=0x38 时，12T 下每个计数 1 µs，256-0x38=200 个计数溢出一次，溢出率 5 kHz，引脚输出 2.5 kHz。",
      "时钟输出不需要开 ET0 或 EA：不开定时器中断也能输出，因为翻转是硬件做的。开了 ET0 反而会让 CPU 每 200 µs 进一次中断，除非确实要计数，否则没必要。",
      "UART1 的帧错误 FE 和 SM0 共用 SCON.7：PCON 的 SMOD0=0 时这一位是 SM0，SMOD0=1 时变成 FE。切换 SMOD0 前后要先确认工作方式，VM 和真芯片都会把方式锁存起来，不会因为 FE 置位就改方式。",
      "FE 由硬件在停止位采样失败时置 1，和 RI 同时出现；软件必须自己清 FE，并读走 SBUF、清 RI，否则下一帧进不来。本例在轮询里先看 FE，再清 RI。",
      "SMOD0 和 SMOD 同在 PCON：SMOD0=PCON.6，SMOD=PCON.7。置 SMOD0 的同时如果也置了 SMOD，UART1 波特率会翻倍；12 MHz、TH1=0xFD 原本是 9600，翻倍后约 19200，要精确波特率就得重算 TH1。",
      "板级串口卡有「帧错误」勾选框：勾上后发送的每个字节都按错误帧注入，用来验证 FE 分支；不勾就是正常帧。本例只打印 FE，不打印数据，方便看清错误帧和正常帧的区别。",
      "T0 的时钟输出和 UART1 的波特率都用 T0/T1 时要注意分工：本例 UART1 用 T1 方式 2 产生波特率，T0 只负责输出方波，两个定时器互不影响。"
    ],
    fileName: "main.c · STC12C5A60S2",
    chipId: "stc12c5a60s2",
    check: "stc12-clkout-fe",
    code: `#include <REGX52.H>

void UartInit(void)
{
    SCON = 0x50;
    TMOD = 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    TR1 = 1;
}

void PutChar(unsigned char c)
{
    SBUF = c;
    while (!TI) {
    }
    TI = 0;
}

void Puts(char *s)
{
    while (*s) {
        PutChar(*s);
        s++;
    }
}

void main(void)
{
    UartInit();
    PCON |= 0x40;
    TMOD = (TMOD & 0xF0) | 0x02;
    TH0 = 0x38;
    TL0 = 0x38;
    WAKE_CLKO |= 0x01;
    TR0 = 1;

    Puts("CLK 2500\\r\\n");
    for (;;) {
        if (FE) {
            FE = 0;
            RI = 0;
            Puts("FE\\r\\n");
        }
    }
}`
  },
  {
    id: "stc8-spi-uart2",
    title: "SPI 读 Flash ID，用串口2 报出来",
    chapter: "STC8 硬件 SPI 与串口2",
    goal: "先把 P_SW1 的 bit3:2 写成 11，把 SPI 整组切到 P3.5/P3.4/P3.3/P3.2；SPCTL=0xD0 进主机模式（3 MHz），发 0x9F 再连发 3 个空字节拿回 EF 40 18；结果不走 UART1，而是由串口2 用 T2 的 115385 bps 打印，收到什么就原样回显成 [x]。",
    points: [
      "STC8 的 SPI 引脚由 P_SW1 的 bit3:2 选，四组全都有效：00 → P1.2/P1.3/P1.4/P1.5，01 → P2.2~P2.5，10 → P7.4~P7.7，11 → P3.5(SS)/P3.4(MOSI)/P3.3(MISO)/P3.2(SCLK)。STC15 上 11 是保留组合，同一段代码在 STC15 上会失效，这是两颗芯片最容易踩的差异。",
      "P_SW1 不是 SPI 专用寄存器：bit7:6 还管 UART1 的引脚组。切 SPI 引脚要用读-改-写，只动 bit3:2（P_SW1 = (P_SW1 & 0xF3) | 0x0C），直接写 P_SW1 = 0x0C 会把 UART1 顺手挪走。",
      "SPCTL=0xD0 的位含义和 STC15 一致：SSIG(0x80)=1 忽略 SS 引脚、SPEN(0x40)=1 使能、MSTR(0x10)=1 主机、CPOL/CPHA=00 模式 0、SPR1:SPR0=00 时钟 fosc/4。12 MHz 下 SCLK=3 MHz，一个字节 8 个时钟约 2.7 µs。",
      "SPSTAT 的 SPIF(0x80) 和 WCOL(0x40) 都是写 1 清零：每换完一字节写 SPSTAT=0xC0。SPI 的中断向量是 9，使能位是 IE2 的 ESPI(0x02)；本例轮询 SPIF，不开中断也能跑。",
      "串口2 的 SFR 是 S2CON(0x9A) 和 S2BUF(0x9B)。S2CON 复位值是 0x40（bit6 是保留位，读出来是 1），所以判断「串口2 有没有配好」不能拿 0 当基准，写 S2CON=0x50 才是 8 位方式 + 允许接收。",
      "STC8 的串口2 只有 S2SM0 一位选方式：0 = 8 位、1 = 9 位。这和 STC15/STC12 的 S2SM1:S2SM0 两位不同；8 位方式照样是「1 起始 + 8 数据 + 1 停止」的 10 位帧，不是移位寄存器那种 8 位帧。",
      "串口2 的波特率固定由 T2 产生：SYSclk/(T2x12?1:12)/(65536-重装值)/4。12 MHz、T2x12=1（AUXR 的 bit2）、重装 0xFFE6 时是 115385 bps，相对 115200 只差 0.16%；重装 0xFFE8 是 125000 bps，反而不是标准波特率。T2R（AUXR 的 bit4）必须置 1，T2 才真的开始计数。",
      "串口2 默认走 P1.0(RXD2)/P1.1(TXD2)，P_SW2 的 bit0 置 1 后切到 P4.0(RXD2_2)/P4.2(TXD2_2)——注意第二组 TXD2 是 P4.2，不是 P4.1。本例留在默认组，就是为了让「SPI 切到 P3 组」和「串口2 留在 P1 组」同时成立、互不抢脚。",
      "接收侧同样要看 S2RI(bit0)：读到 S2BUF 之后必须写 S2CON &= ~0x01 清标志，否则下一帧进不来。S2TI(bit1) 是发送完成，写法与 UART1 的 TI 一样，发一字节等一次再清。"
    ],
    fileName: "main.c · STC8A8K64S4A12",
    chipId: "stc8a8k64s4a12",
    check: "stc8-spi-uart2",
    code: `#include <REGX52.H>

void Uart2Init(void)
{
    S2CON = 0x50;
    T2H = 0xFF;
    T2L = 0xE6;
    AUXR |= 0x04;
    AUXR |= 0x10;
}

void PutChar2(unsigned char c)
{
    S2BUF = c;
    while (!(S2CON & 0x02)) {
    }
    S2CON &= ~0x02;
}

void Puts2(char *s)
{
    while (*s) {
        PutChar2(*s);
        s++;
    }
}

void PutHex(unsigned char v)
{
    unsigned char h;
    h = v >> 4;
    if (h < 10) {
        PutChar2('0' + h);
    } else {
        PutChar2('A' + h - 10);
    }
    h = v & 0x0F;
    if (h < 10) {
        PutChar2('0' + h);
    } else {
        PutChar2('A' + h - 10);
    }
}

unsigned char SpiXfer(unsigned char d)
{
    SPDAT = d;
    while (!(SPSTAT & 0x80)) {
    }
    SPSTAT = 0xC0;
    return SPDAT;
}

void main(void)
{
    unsigned char a;
    unsigned char b;
    unsigned char c;
    unsigned char r;

    Uart2Init();

    P_SW1 = (P_SW1 & 0xF3) | 0x0C;
    SPCTL = 0xD0;
    SPSTAT = 0xC0;

    Puts2("SPI+U2\\r\\n");

    SpiXfer(0x9F);
    a = SpiXfer(0x00);
    b = SpiXfer(0x00);
    c = SpiXfer(0x00);

    Puts2("ID ");
    PutHex(a);
    PutChar2(' ');
    PutHex(b);
    PutChar2(' ');
    PutHex(c);
    Puts2("\\r\\n");

    for (;;) {
        if (S2CON & 0x01) {
            r = S2BUF;
            S2CON &= ~0x01;
            PutChar2('[');
            PutChar2(r);
            PutChar2(']');
        }
    }
}`
  },
  {
    id: "stc8-wdt-eeprom",
    title: "看门狗喂狗 + 片内 EEPROM 记住上电次数",
    chapter: "STC8 看门狗与片内 EEPROM",
    goal: "把 WDT_CONTR 写成 0x21（EN_WDT=1、PS=001 → 12 MHz 下 131.072 ms 溢出），主循环里每 50 ms 写一次 CLR_WDT 喂狗；同时在 IAP 路径下先擦页、再把 0x0000 的计数 +1 写回，用 UART1 打印 BOOT / CNT xx。跑起来后把 Delay(50) 改成 Delay(200)，就能看到看门狗真的把程序咬回 main。",
    points: [
      "WDT_CONTR 在 0xC1：bit7 WDT_FLAG 是只读的「刚才被狗咬过」标志，bit5 EN_WDT 才是使能，bit4 CLR_WDT 写 1 喂狗，bit3 IDL_WDT 决定空闲模式还数不数，bit2:0 是分频 PS。所以照抄网上的 0xC1 并不会开狗——0xC1 的 bit5 是 0。本例写 0x21。",
      "溢出时间 = 12 × 32768 × 2^(PS+1) / SYSclk。12 MHz、PS=001 时是 131072 µs（131.072 ms）；PS=000 最短 65.536 ms，PS=111 最长 8.388 s。选 PS 的原则是「正常喂狗间隔的 2~3 倍」，本例 50 ms 喂一次，131 ms 窗口留了两倍余量。",
      "CLR_WDT 是「写 1 有效、硬件自动清 0」的位：喂狗写 0x31（EN + CLR + PS=001）之后读回来 bit4 已经是 0。不能用 WDT_CONTR ^= 0x10 这类写法，容易把 EN_WDT 一起翻掉。",
      "狗咬之后芯片自己复位：PC 回 0x0000、SFR 恢复复位值、程序从 main 重新开始，但 RAM 内容和 EEPROM 内容都保留，WDT_FLAG 置 1。所以「上电次数」写进 EEPROM 才能跨复位累计，写在 RAM 里每次都会被清掉（C51 启动代码会清 data 区）。",
      "IAP 的六个 SFR：IAP_DATA(0xC2)、IAP_ADDRH(0xC3)、IAP_ADDRL(0xC4)、IAP_CMD(0xC5)、IAP_TRIG(0xC6)、IAP_CONTR(0xC7)。IAP_CONTR 的 bit7 是 IAPEN，没置 1 就操作，硬件直接丢弃并把 bit4 CMD_FAIL 置 1——这是最常见的一处静默失败。",
      "触发必须严格「先写 0x5A、再写 0xA5」两次连续写 IAP_TRIG，中间不能插任何其它 SFR 写；顺序反了同样置 CMD_FAIL。本例把这两条封成 IapTrig()，所有读写擦都只调它。",
      "IAP_CMD：0 = 空操作、1 = 读、2 = 写、3 = 扇区擦除。命令执行完硬件自动把 IAP_CMD 清 0，读的结果出现在 IAP_DATA 里。地址是 16 位，页大小 512 字节，擦除会把整页 512 字节一起变 0xFF。",
      "写只能把 1 变成 0（和 Flash 一样），所以同一地址要改第二次必须先擦页；擦页又会把整页别的数据一起抹掉，因此「一条记录一页」是最省事的用法。本例把计数放在第 0 页第 0 字节，擦页不影响别处。",
      "新片子/擦过的字节读回来是 0xFF，直接 +1 会得到 0x00 然后第一次就显示 CNT 00；本例先判 n == 0xFF 归零再 +1，第一次上电显示 CNT 01。",
      "IAP_CONTR 的 bit5 是 SWRST：写 1 就是软件复位，效果和看门狗溢出一样（SFR 复位、EEPROM/RAM 保留），但不会置 WDT_FLAG。想区分「谁把我复位的」，就看 WDT_FLAG。"
    ],
    fileName: "main.c · STC8A8K64S4A12",
    chipId: "stc8a8k64s4a12",
    check: "stc8-wdt-eeprom",
    code: `#include <REGX52.H>

void UartInit(void)
{
    SCON = 0x50;
    TMOD = (TMOD & 0x0F) | 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    TR1 = 1;
}

void PutChar(unsigned char c)
{
    SBUF = c;
    while (!TI) {
    }
    TI = 0;
}

void Puts(char *s)
{
    while (*s) {
        PutChar(*s);
        s++;
    }
}

void PutHex(unsigned char v)
{
    unsigned char h;
    h = v >> 4;
    if (h < 10) {
        PutChar('0' + h);
    } else {
        PutChar('A' + h - 10);
    }
    h = v & 0x0F;
    if (h < 10) {
        PutChar('0' + h);
    } else {
        PutChar('A' + h - 10);
    }
}

void IapTrig(void)
{
    IAP_TRIG = 0x5A;
    IAP_TRIG = 0xA5;
}

unsigned char EepromRead(unsigned int a)
{
    IAP_CONTR = 0x80;
    IAP_CMD = 0x01;
    IAP_ADDRH = a >> 8;
    IAP_ADDRL = a;
    IapTrig();
    IAP_CMD = 0;
    return IAP_DATA;
}

void EepromErase(unsigned int a)
{
    IAP_CONTR = 0x80;
    IAP_CMD = 0x03;
    IAP_ADDRH = a >> 8;
    IAP_ADDRL = a;
    IapTrig();
    IAP_CMD = 0;
}

void EepromWrite(unsigned int a, unsigned char v)
{
    IAP_CONTR = 0x80;
    IAP_CMD = 0x02;
    IAP_ADDRH = a >> 8;
    IAP_ADDRL = a;
    IAP_DATA = v;
    IapTrig();
    IAP_CMD = 0;
}

void main(void)
{
    unsigned char n;

    UartInit();
    WDT_CONTR = 0x21;

    Puts("BOOT\\r\\n");

    n = EepromRead(0x0000);
    if (n == 0xFF) {
        n = 0;
    }
    n = n + 1;

    EepromErase(0x0000);
    EepromWrite(0x0000, n);

    Puts("CNT ");
    PutHex(n);
    Puts("\\r\\n");

    for (;;) {
        WDT_CONTR = 0x31;
        Delay(50);
    }
}`
  },
  {
    id: "stc8-comparator",
    title: "片内比较器：ADC 通道对 1.344 V 做越限判断",
    chapter: "STC8 片内比较器",
    goal: "CMPCR1 开 CMPEN(0x80)、把 CMP+ 切到 ADC 通道 0（PIS=0x08）、CMP- 用片内 1.344 V（NIS=0），同时打开 PIE/NIE 双边沿中断和 CMPOE 输出（合起来 0xBA）；CMPO 经 P_SW2 的 bit2 从 P4.1 引出去。把 ADC 通道 0 的滑杆从 0 拖到 5.00 V，串口就会在 LO / HI 之间翻，P4.1 也跟着翻。",
    points: [
      "CMPCR1 在 0xE6：bit7 CMPEN 使能、bit6 CMPIF 中断标志、bit5 PIE 上升沿、bit4 NIE 下降沿、bit3 PIS 选 CMP+ 来源、bit2 NIS 选 CMP- 来源、bit1 CMPOE 输出使能、bit0 CMPRES 只读结果。只读的 CMPRES 别用「读-改-写」去写它。",
      "CMP+ 的两条路：PIS=0 取 P3.7 这个数字引脚（读回来只有 0 V 或 5 V 两个值），PIS=1 取 ADC 模拟通道——通道号由 ADC_CONTR 的低 4 位决定。本例 PIS=1、ADC_CONTR=0x00，CMP+ 就是 P1.0 上的模拟电压，滑杆才有意义。",
      "CMP- 的两条路：NIS=0 用片内基准 1.344 V（这是专门给比较器/ADC 内部通道用的固定基准，不是可调的），NIS=1 用 P3.6 外部引脚。做「光敏越限」这类项目，把分压点接 P3.7、阈值用内部 1.344 V 最省事，连基准电阻都不用。",
      "CMPIF 是「结果发生改变」才置 1，不是「结果为 1」就置 1；PIE=1 只在 0→1 时置，NIE=1 只在 1→0 时置，两个都置 1 就是双边沿。清标志要写 CMPCR1 &= ~0x40（写 0 清），清完才允许下一次进中断。",
      "比较器中断向量是 21（入口 0x00AB），函数写成 void CmpIsr(void) interrupt 21。它不占 IE 的单独使能位，但 IE 的 bit7 EA 必须为 1，否则标志照置、不进中断——这与串口/定时器一致。",
      "CMPOE=1 后结果会送到引脚：P_SW2 的 bit2 = 0 走 P3.4，= 1 走 P4.1。注意 P_SW2 是共用寄存器（bit0 管串口2 引脚、bit2 管 CMPO、bit4 管 I2C 等），必须读-改-写，直接赋值会把别的外设一起挪走。",
      "P3.4 默认还是 T0 的时钟输出脚（T0CLKO），P4.1 只是普通 IO；两者都做比较器输出时建议优先 P4.1，避免和定时器时钟输出抢脚。本例就用 P4.1。",
      "CMPCR2 在 0xE7：bit7 INVCMPO 把输出反相（CMPRES 不变，只有引脚电平反过来），bit6 DISFLT 关掉数字滤波，bit5:0 LCDTY 是滤波去抖长度。做「按键式」慢信号可以开滤波，本例要观察边沿，DISFLT=1 关掉。",
      "比较器和 ADC 是两个独立模块：比较器只借用 ADC 的模拟通道做输入，不需要 ADC_CONTR 的 ADEN/ADCS 启动转换，也不消耗转换时间；反过来 ADC 转换时比较器照样工作。",
      "1.344 V 对 5.00 V 满量程的比值是 26.9%，10 位下对应码值约 1101、12 位下约 1101×4。所以「滑杆超过约 1.344 V 才翻」这件事可以自己算出来验证，不必靠试。"
    ],
    fileName: "main.c · STC8A8K64S4A12",
    chipId: "stc8a8k64s4a12",
    check: "stc8-comparator",
    code: `#include <REGX52.H>

void UartInit(void)
{
    SCON = 0x50;
    TMOD = (TMOD & 0x0F) | 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    TR1 = 1;
}

void PutChar(unsigned char c)
{
    SBUF = c;
    while (!TI) {
    }
    TI = 0;
}

void Puts(char *s)
{
    while (*s) {
        PutChar(*s);
        s++;
    }
}

unsigned char g_edge;

void CmpIsr(void) interrupt 21
{
    CMPCR1 &= ~0x40;
    g_edge++;
}

void main(void)
{
    unsigned char now;

    UartInit();

    ADC_CONTR = 0x00;
    P_SW2 |= 0x04;

    CMPCR2 = 0x40;
    CMPCR1 = 0x80 | 0x20 | 0x10 | 0x08 | 0x02;
    IE = 0x80;

    Puts("CMP\\r\\n");

    now = CMPRES;
    if (now) {
        Puts("HI\\r\\n");
    } else {
        Puts("LO\\r\\n");
    }

    for (;;) {
        if (CMPRES != now) {
            now = CMPRES;
            if (now) {
                Puts("HI\\r\\n");
            } else {
                Puts("LO\\r\\n");
            }
        }
    }
}`
  }
];
