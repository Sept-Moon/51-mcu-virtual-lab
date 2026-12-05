/* 讲义：每讲包含目标、要点、示例代码和自测问题。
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
}`,
    quiz: [
      {
        q: "要让 D1、D2 同时亮，P2 应该写什么？",
        opts: ["0x03", "0xFE", "0xFC", "0xFD"],
        ans: 2,
        why: "P2 低电平点亮：D1(P2.0)、D2(P2.1) 都要为 0。0xFC = 1111 1100，低两位为 0，其余保持高电平熄灭。"
      },
      {
        q: "D8 接在 P2.7，只想点亮 D8 时 P2 是多少？",
        opts: ["0xFF", "0x7F", "0x80", "0xFE"],
        ans: 1,
        why: "P2.7 置 0、其余 7 位置 1：0111 1111 = 0x7F。写 0x80 会把 P2.7 置 1，D8 反而熄灭。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把两个 WaitMs(500) 都改成 WaitMs(100)，闪烁会变快还是变慢？",
        opts: ["变慢，周期变长约 5 倍", "不变，闪速只由晶振决定", "先变快后变慢", "变快，周期从约 1 秒变成约 0.2 秒"],
        ans: 3,
        why: "延时决定周期：亮 100 ms + 灭 100 ms = 200 ms，比原来 1 秒快 5 倍。"
      },
      {
        q: "为什么同一个延时函数换一颗晶振后，实际延时可能不再准确？",
        opts: ["因为编译器会把空循环优化掉", "因为端口输出速度被限制", "因为延时靠空循环消耗机器周期，机器周期随晶振频率变化", "因为晶振会影响 LED 亮度"],
        ans: 2,
        why: "空循环次数固定，但每次循环消耗的机器周期由晶振决定；12 MHz 与 11.0592 MHz 下同一段循环的真实时间不同。要精确计时应改用定时器。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "如果想让亮点从 D8 向 D1 移动，图案表应该怎么改？",
        opts: ["把每个图案取反", "把 WaitMs 改小", "把 P2 改成 P0", "把图案表倒过来，从 0x7F 开始到 0xFE 结束"],
        ans: 3,
        why: "流动方向由图案表顺序决定：D8 先亮对应 0x7F（P2.7 = 0），逐次把 0 位右移，最后到 0xFE（P2.0 = 0）。"
      },
      {
        q: "把 WaitMs(200) 改成 WaitMs(50)，会看到什么变化？",
        opts: ["亮点移动变慢", "图案顺序反转", "亮点移动更快，一轮流水缩短到约四分之一时间", "亮点变暗"],
        ans: 2,
        why: "每步停留时间从 200 ms 降到 50 ms，人眼看到的移动速度加快；图案表和亮度都不受影响。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "K1 按下时 P3 的低 4 位为什么是 0x0D？",
        opts: ["按键按下会把 4 位全部拉低", "0x0D 是寄存器复位值，与按键无关", "K1 接在 P3.1，按下被拉低，另外三位保持高电平", "K1 接在 P3.0，按下被拉低"],
        ans: 2,
        why: "0x0D = 0000 1101，只有 bit1 为 0，说明被按下的 K1 挂在 P3.1，其余三位输入仍为高电平。"
      },
      {
        q: "把消抖用的 WaitMs(15) 删掉，可能出现什么现象？",
        opts: ["LED 亮度变暗", "一次按下被识别成多次，LED 状态来回跳", "按键完全不响应", "按键响应整体变慢 15 ms"],
        ans: 1,
        why: "机械按键闭合瞬间有数十微秒抖动，多次通断都会被当成新的按下；15 ms 延时让触点稳定后再读一次电平。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "为什么不能直接用 WaitMs(200) 等完整整 200 ms？",
        opts: ["会关闭定时器", "等待期间程序不读按键，按下会被整段延时吞掉，响应变迟钝", "WaitMs 不支持 200 以上的参数", "延时超过 200 ms 会数值溢出"],
        ans: 1,
        why: "阻塞式延时期间主循环停摆，按键只能等延时段结束；应把 200 ms 切成若干小段，每段结束都查一次按键。"
      },
      {
        q: "松手后如果想从当前灯继续，而不是回到 D1，代码要改哪里？",
        opts: ["保持图案索引不变，只在按键分支里改标志，不重置索引", "把图案表重新载入", "把 WaitMs 改成 0", "把 P2 清零"],
        ans: 0,
        why: "流水位置由索引变量决定；松手时不清零索引，下一轮就从当前位继续。回到 D1 正是因为索引被重置。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "连按 5 次 K1，P2 应该是多少？用二进制验算。",
        opts: ["0xFB", "0xF5", "0xFA", "0x05"],
        ans: 2,
        why: "count = 5 = 0000 0101，取反得 1111 1010 = 0xFA，P2.0 与 P2.2 为 0，对应 D1、D3 点亮，二进制正好是 101。"
      },
      {
        q: "把 P2 = ~count 改成 P2 = count，LED 的亮灭规律会反过来吗？",
        opts: ["会报编译错误", "会，变成亮灯表示 0、灭灯表示 1，读数要反过来理解", "不会，两者完全等价", "会，但只影响亮度"],
        ans: 1,
        why: "LED 低电平点亮，取反后 1 对应灭、0 对应亮；直接写 count 则 1 的位置熄灭，看到的是同一个数的反码。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "推导数字 3 和字母 C 的共阴段码，再改表验证。",
        opts: ["3 = 0x4F，C = 0x39", "3 = 0x06，C = 0x3F", "3 = 0xB0，C = 0xC6", "3 = 0x7B，C = 0x66"],
        ans: 0,
        why: "共阴段码 a=0x01、b=0x02、c=0x04、d=0x08、e=0x10、f=0x20、g=0x40。3 用 a/b/c/d/g = 0x4F；C 用 a/d/e/f = 0x39。"
      },
      {
        q: "把 ShowDigit 里的 P0 = 0x00 删掉，观察是否出现重影。",
        opts: ["没有变化，段码会被自动清除", "数码管直接不亮", "整体亮度变高", "会出现重影，上一位的段码残留到下一次点亮"],
        ans: 3,
        why: "动态扫描靠“送段码—选位—熄灭—换下一位”循环；少了熄灭这一步，换位瞬间上一位的段码还在总线上，形成拖影。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "要在第 2 行第 5 列显示字符 A，地址应该写成多少？",
        opts: ["0x45", "0x40", "0xC4", "0x84"],
        ans: 2,
        why: "第二行起始地址 0x40，第 5 列偏移 4（从 0 数），0x40 + 4 = 0x44；写指令时最高位固定为 1，所以是 0x80 | 0x44 = 0xC4。"
      },
      {
        q: "如果把 0x0C 改成 0x0F，屏幕会出现什么变化？",
        opts: ["清屏后不再显示内容", "显示内容不变，多出一个闪烁的块状光标", "屏幕全黑", "文字反白显示"],
        ans: 1,
        why: "0x0C = 显示开 + 光标关 + 不闪烁；0x0F 再打开光标与闪烁，字符本身不受影响，只是多一个闪烁光标。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "想发出 440 Hz 的标准音 A，定时器半周期应该是多少微秒？",
        opts: ["约 2273 µs", "约 440 µs", "约 227 µs", "约 1136 µs"],
        ans: 3,
        why: "周期 T = 1/440 ≈ 2.273 ms；方波每半个周期翻转一次，半周期 ≈ 1.136 ms = 1136 µs。"
      },
      {
        q: "把 TH0/TL0 的重装值改小，音调会变高还是变低？",
        opts: ["不变，只影响音量", "先变高再变低", "变高，因为计满溢出的时间变短", "变低，因为计数值变小"],
        ans: 2,
        why: "重装值越小，定时器从该值计到溢出的计数越少，中断更频繁，方波频率升高，音调随之变高。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "为什么按住 K1 时数码管会变暗？",
        opts: ["定时器被按键关闭", "按键等待把动态扫描卡住，刷新变稀，平均亮度下降", "按键分走了数码管的电流", "数码管供电电压被拉低"],
        ans: 1,
        why: "按住期间程序停在按键判断里，选位切换停止，只有一位长期点亮，视觉上整体变暗；把扫描移到定时器中断即可避免。"
      },
      {
        q: "如果想让按键不影响显示刷新，应该把哪部分移到定时器里？",
        opts: ["数码管选位与段码输出（动态扫描）", "按键消抖延时", "主循环的 while(1)", "串口发送"],
        ans: 0,
        why: "扫描是周期性动作，放进定时中断后由固定节奏驱动，主循环再怎么等按键都不会中断刷新。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "同时按住两个键时，逐行扫描会先返回哪一个？为什么？",
        opts: ["后按下的那个键", "随机返回，与行序无关", "先扫到的那一行对应的键，因为行序靠前，遇到第一个低电平就返回", "两个键都会返回"],
        ans: 2,
        why: "逐行拉低、逐列读取的写法一旦发现导通就 return，行序靠前的优先；要支持组合键必须先扫完所有行再汇总。"
      },
      {
        q: "把 P1 = ~(0x80 >> row) 改成固定拉低一行，会发生什么？",
        opts: ["列线会短路", "只能读到那一行的 4 个键，其余行永远读不到", "全部 16 个键都能正常读取", "所有按键都失效"],
        ans: 1,
        why: "矩阵键盘靠逐行拉低来定位；固定一行等于放弃其他行，扫描退化成 4 个独立按键。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "如果把初值改成 10 ms 对应的值，1 秒需要累计多少次中断？",
        opts: ["10 次", "1000 次", "50 次", "100 次"],
        ans: 3,
        why: "1 秒 = 1000 ms，每次中断 10 ms，1000 ÷ 10 = 100 次。原来 50 ms 一次只要 20 次，改小定时步长后计数变密。"
      },
      {
        q: "删掉 ET0 = 1 和 EA = 1 分别会发生什么？",
        opts: ["两者删掉后程序无法编译", "两者删掉后定时器速度变快", "ET0 = 1 删掉后定时器中断不使能，TF0 仍会置位但不进中断；EA = 1 删掉后所有中断都关闭", "删掉 ET0 = 1 定时器停止计数；删掉 EA = 1 只影响串口"],
        ans: 2,
        why: "ET0 是定时器 0 的中断允许位，EA 是总开关。前者关掉只是这个中断不响应，计数和溢出标志照常；后者关掉等于屏蔽全部中断。"
      },
      {
        q: "为什么中断里的 ticks 必须声明为 static？",
        opts: ["不写 static 会编译报错", "普通局部变量每次进中断都重新初始化，计数值会丢，永远是 0 或 1", "static 能让变量访问速度更快", "static 才能被主循环读到"],
        ans: 1,
        why: "中断函数是普通函数，局部变量在栈上，每次进入都重新分配并初始化；加 static 后放在静态区，值在两次中断之间保留。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把 UartPutChar 里的 TI = 0 删掉，第二次发送会停在哪里？",
        opts: ["等待循环会立刻通过，接着写 SBUF 时上一字节可能还没发完，数据被覆盖或丢字节", "程序会永远卡在 while 里", "串口会变成接收模式", "波特率会翻倍"],
        ans: 0,
        why: "TI 是发送完成标志，写 SBUF 前必须清 0 才能等到本次发送结束。不清就等于每次都“已完成”，新字节直接覆盖还没移出的数据。"
      },
      {
        q: "想每 100 ms 发一次，WaitMs 的实参应该改成多少？",
        opts: ["WaitMs(10)", "WaitMs(1000)", "WaitMs(9600)", "WaitMs(100)"],
        ans: 3,
        why: "WaitMs 的实参单位就是毫秒，100 ms 直接写 100。写 1000 是 1 秒，写 9600 是波特率，不是时间。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把 IT0 改成 0 后按住 K3 不放，会看到什么现象？",
        opts: ["电平触发，只要还是低电平就会一遍遍反复进中断", "完全不再进中断", "只进一次中断", "中断改由定时器触发"],
        ans: 0,
        why: "IT0 = 1 是下降沿触发，只响应一次跳变；IT0 = 0 是低电平触发，按住期间电平一直有效，中断会被反复请求。"
      },
      {
        q: "想改用 K4（P3.3）触发，需要改哪些寄存器和中断号？",
        opts: ["仍是 IT0 与 interrupt 0", "改成 IT1 与 interrupt 1", "改成 IT0 与 interrupt 2", "改成 IT1 与 interrupt 2（外部中断 1）"],
        ans: 3,
        why: "P3.3 是 INT1，对应 IT1 设置触发方式；外部中断 1 的向量号是 2。外部中断 0 才是 INT0 + interrupt 0。"
      },
      {
        q: "边沿触发进入中断后，IE0 由硬件还是软件清零？",
        opts: ["由定时器清零", "不会清零，需要复位", "硬件自动清零，不用在 ISR 里写 IE0 = 0", "必须由软件清零，否则会反复进入"],
        ans: 2,
        why: "边沿触发时 CPU 响应中断后由硬件自动清 IE0；只有电平触发时标志才跟随引脚电平，需要外部条件撤销。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把 RI = 0 删掉，再发第二个字节会发生什么？",
        opts: ["串口自动复位", "RI 一直保持 1，新字节到来不再置位，也不再进中断，回显停住", "每个字节都会回显两次", "波特率变成一半"],
        ans: 1,
        why: "RI 是接收完成标志，硬件只在 RI 为 0 时才能置位并请求中断。不清 0 相当于把接收通道锁死。"
      },
      {
        q: "中断里为什么还要处理 TI？",
        opts: ["发送完成和接收完成共用 interrupt 4，TI 不清会反复进中断", "TI 控制波特率", "TI 用于清空接收缓冲", "TI 决定串口工作方式"],
        ans: 0,
        why: "串口只有一个中断向量（interrupt 4），RI 与 TI 都会触发。回显时既收又发，ISR 必须分别判断并各自清标志。"
      },
      {
        q: "想收到字符 1 就点亮 P2.0，中断函数里应该加哪几行？",
        opts: ["if (TI) { P2 = 0xFE; }", "P2_0 = 1; 无条件点亮", "SBUF = 0x31; 把字符发回去", "if (SBUF == 0x31) { P2_0 = 0; }"],
        ans: 3,
        why: "SBUF 读出的是刚收到的字节，字符 1 的 ASCII 是 0x31。判断后把 P2.0 拉低即可点亮（LED 低电平点亮），判断要放在清 RI 之前读值。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把 FlashRead / FlashWrite 里的 0x00 高地址字节删掉，读回值会变成什么？为什么？",
        opts: ["读到错误地址的数据，因为 24 位地址少发一字节，后面的字节整体错位", "仍然正确，高地址字节可以省略", "读到全 0xFF，Flash 被擦除", "完全读不到数据，串口会超时"],
        ans: 0,
        why: "25Q80 的读命令后面必须跟满 3 字节地址；少发一字节会让后续数据被当成地址位，命令与实际访问位置全部错位。"
      },
      {
        q: "把 Uart2Poll 改成 interrupt 8，并在 ISR 里清 S2TI，会出现什么现象？",
        opts: ["串口波特率自动翻倍", "接收缓冲会变成双缓冲", "不会有任何变化", "发送完成也走中断，ISR 与主循环共享发送状态，未加保护时容易丢字节或重复发送"],
        ans: 3,
        why: "UART2 的收发共用一个中断向量。改成中断方式后，发送完成和接收都会进 ISR，必须用状态位区分并避免主循环同时改发送缓冲。"
      },
      {
        q: "如果参数要跨 256 保存，Uart2SendU8 之外还要改哪里？",
        opts: ["把 S2CON 改成 8 位模式", "把 Flash 换成 EEPROM 才行", "接收端要按多字节组帧并递增地址，发送端也要按字节依次写入同一参数区", "只要把 Uart2SendU8 的参数类型改成 int 就行"],
        ans: 2,
        why: "单字节发送函数只解决“怎么发一个字节”，跨 256 的参数需要约定帧格式（长度或结束符）、地址递增和接收端拼装，否则高位会被截断。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把 PWM_HIGH 从 0x1000 改成 0x2000，占空比和完整 PWM 频率各是多少？",
        opts: ["占空比 75%，频率不变", "占空比 50%，完整 PWM 频率不变", "占空比 50%，频率翻倍", "占空比 25%，频率减半"],
        ans: 1,
        why: "PWM_PERIOD 仍是 0x4000，高电平 0x2000 正好一半；周期长度没变，所以 PWM 频率也不变，只是高低电平比例改了。"
      },
      {
        q: "删掉 ISR 里的 CCF0 = 0; 会发生什么？",
        opts: ["中断标志一直挂着，ISR 反复进入，主程序几乎停摆", "比较中断再也不会触发", "PWM 占空比变成 100%", "定时器自动复位"],
        ans: 0,
        why: "PCA 的比较/捕获标志必须由软件清零；不清就会一直处于“有中断待处理”状态，退出 ISR 后立刻又进去。"
      },
      {
        q: "为什么不能只写一次 CCAP0H:CCAP0L 就得到 25% 占空比？",
        opts: ["因为 CCAP 寄存器是只读的", "因为必须用 16 位一次性写入", "因为 PCA 只能输出 50%", "比较是“计数值等于比较值时翻转”，每次匹配后要写入下一个比较点，否则要等计数器回绕"],
        ans: 3,
        why: "比较模式只在匹配那一刻动作。写完一个比较值后，若不重装下一个点，要等 16 位计数器绕满一圈才会再次匹配，周期就变成满量程。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把 CMOD 从 0x00 改成 0x02，highCnt 和 periodCnt 会变成多少？为什么？",
        opts: ["都变成约 1/6，因为时钟变慢", "保持不变，CMOD 只影响中断", "变成 2 倍，因为分频变成 2", "都变成约 6 倍，因为 PCA 时钟从 SYSclk/12 变成 SYSclk/2，同样时间计到更多数"],
        ans: 3,
        why: "CPS 位从 000（/12）变 010（/2），计数频率提高 6 倍；被测信号频率没变，所以每个边沿之间数到的计数值变成约 6 倍。"
      },
      {
        q: "只保留 CAPP、不保留 CAPN，ISR 还能算出高电平宽度吗？",
        opts: ["两个都算不出", "宽度反而更准", "能算出周期，但算不出高电平宽度，因为拿不到下降沿的时刻", "两个都能算，下降沿可以用软件推算"],
        ans: 2,
        why: "高电平宽度需要上升沿和下降沿两个时刻相减；只捕获上升沿时相邻两次都是上升沿，只能得到周期。"
      },
      {
        q: "为什么 highCnt/periodCnt 要用 unsigned int，而不能用 unsigned char？",
        opts: ["因为中断里只能用 int", "捕获的是 16 位计数值，用 8 位会截断高位，算出的宽度和周期都错", "unsigned char 不能做减法", "unsigned int 运算更快"],
        ans: 1,
        why: "CCAP0H:CCAP0L 是 16 位，高电平期间可能跨过 255。只留低 8 位会在回绕时得到极大或极小的错误差值。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "把 S2CON 从 0xB0 改成 0x90，地址过滤会发生什么变化？",
        opts: ["地址过滤更严格，只收本机地址", "变成 8 位模式，第 9 位丢失", "串口停止工作", "SM2 被清 0，所有 9 位帧都会进接收，不再只挑地址帧"],
        ans: 3,
        why: "S2CON 的 SM2 位控制“只收第 9 位为 1 的地址帧”。0xB0 置了 SM2，0x90 把它清掉，于是数据帧也全部涌进接收。"
      },
      {
        q: "收到地址 0x33 后如果只把 selected 清 0、不重新置 SM2，会有什么风险？",
        opts: ["地址 0x33 会重复匹配", "接收缓冲溢出后自动清空", "后续所有数据帧都会被接收，无法只挑发给自己的数据，容易误响应", "串口会自动复位"],
        ans: 2,
        why: "处理完一帧后要把 SM2 重新置 1，让硬件回到“只认地址帧”的状态；不恢复就会把所有数据帧都当成本机数据。"
      },
      {
        q: "Uart2Send 里为什么每次都要先清 S2TB8？",
        opts: ["不清会导致校验错误", "保证数据帧的第 9 位是 0，只有地址帧才把它置 1", "清 S2TB8 才能启动发送", "S2TB8 是波特率选择位"],
        ans: 1,
        why: "第 9 位区分地址帧（1）和数据帧（0）。发完地址后若不清零，后面所有数据都会被当成地址帧，接收方又会重新过滤。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "为什么首个比较值写 0xEA60，而不是写 0x15A0？",
        opts: ["因为 0x15A0 超出 16 位范围", "因为 0xEA60 是 10 ms 的定时器初值", "两者等价，写哪个都行", "PCA 向上计数，0xEA60 = 60000 是从 0 起算的 10 ms 比较点；0x15A0 是 65536−60000 的补数"],
        ans: 3,
        why: "本实现用的是比较匹配，不是定时器重装。计数器从 0 加到 60000 时匹配，所以写 60000；0x15A0 的补数写法属于倒计时思路。"
      },
      {
        q: "如果 ISR 只写 CCAP0L、不写 CCAP0H，定时周期会变成多少？",
        opts: ["周期变成 5 ms", "比较中断不再触发", "周期错乱：高字节保留旧值，下一次比较点不对，可能很早就匹配或等很久", "仍然是准确的 10 ms"],
        ans: 2,
        why: "比较值是 16 位，高低字节要成对更新。只改低字节会让比较点落在错误位置，实际周期与设计值不符。"
      },
      {
        q: "如果中断里忘了清 CCF0，程序会出现什么现象？",
        opts: ["计数器停止计数", "中断反复触发，主程序几乎得不到执行", "定时周期变长一倍", "比较功能自动关闭"],
        ans: 1,
        why: "CCF0 是中断请求标志，必须软件清零；不清就一直在请求中断，CPU 退出 ISR 后马上又进去。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "为什么把 SPCTL 设成 0xD3，而不是 0xD0？",
        opts: ["0xD3 才是主机模式", "0xD3 打开中断", "低两位是时钟分频，0xD3 把 SPI 时钟降到约 375 kHz，Flash 命令时序更稳", "0xD0 不能启动 SPI"],
        ans: 2,
        why: "SPCTL 最低两位是 SPR1:SPR0 分频选择。0xD0 是 /4，12 MHz 下 3 MHz 对演示和多数 Flash 偏快；0xD3 是 /32，约 375 kHz。"
      },
      {
        q: "WCOL 置位后，当前正在发的 0x9F 会怎样？新写的 0x00 会补发吗？",
        opts: ["整个 SPI 模块锁死，需要复位", "0x9F 继续发完，新写的 0x00 被丢弃，不会补发", "0x9F 被中止，改发 0x00", "两个字节都会发出去"],
        ans: 1,
        why: "SPI 发送是单缓冲：正在移出的字节不受影响，写入冲突只把新数据丢掉并置 WCOL。这也是讲义要演示的边界。"
      },
      {
        q: "如果碰撞后直接再写 SPDAT、不先等 SPIF 并清 WCOL，会发生什么？",
        opts: ["新字节继续被丢弃，WCOL 一直置位，读回的字节也不是期望值", "SPI 会自动重发", "时钟频率自动降低", "WCOL 自动清零"],
        ans: 0,
        why: "WCOL 和 SPIF 都要靠写 SPSTAT 清；在发送未完成时反复写 SPDAT 只会继续冲突，永远拿不到正确的收发数据。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "为什么 S2TB8 / S2RB8 不能直接当位变量写？",
        opts: ["因为会被编译器优化掉", "S2CON 不可位寻址，第 9 位要用掩码读写整个 S2CON", "因为它们只读", "因为它们是 16 位寄存器"],
        ans: 1,
        why: "STC15 的 S2CON 位于不可位寻址区，不能写 sbit。要用 S2CON |= 0x08 / &= ~0x08 这类掩码操作改第 9 位，否则 Keil 会报 C202。"
      },
      {
        q: "0x55 的偶校验位是多少？发送时 S2TB8 应该写什么？",
        opts: ["0x55 里有 4 个 1，偶校验位是 0，S2TB8 写 0", "偶校验位是 1，S2TB8 写 1", "偶校验位是 0，S2TB8 写 1", "0x55 无法计算校验位"],
        ans: 0,
        why: "0x55 = 0101 0101，共 4 个 1，已经是偶数，所以校验位补 0 让 1 的个数保持偶数；第 9 位写 0。"
      },
      {
        q: "收到校验错误帧后，为什么仍要读走 S2BUF 并清 S2RI？",
        opts: ["读走数据才能计算校验", "必须回发错误码", "为了重置波特率", "不清接收标志，下一帧就无法再触发接收，串口会卡住"],
        ans: 3,
        why: "S2RI 是接收完成标志，硬件只在它清 0 后才能置位新帧。校验错也要照常取走数据并清标志，只是不回显或回错误提示。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "只写 ADC_CONTR 的 POWER/START/CHS，却忘了配置 P1ASF，会读到什么？",
        opts: ["正常 10 位结果", "固定 0x3FF", "0 或不可信的值，因为 P1.0 仍被当成普通数字 IO", "芯片复位"],
        ans: 2,
        why: "P1ASF 决定引脚是模拟输入还是普通 IO。对应位为 0 时，模拟通道没有接到引脚上，转换结果没有意义，通常读到 0。"
      },
      {
        q: "ADRJ=0 时读 ADC_RES，得到的是 10 位结果的哪一部分？",
        opts: ["低 8 位", "高 8 位，低 2 位被丢掉", "高 2 位", "完整的 10 位"],
        ans: 1,
        why: "ADRJ=0 时 ADC_RES 存高 8 位；要 10 位完整结果必须置 ADRJ=1，再读 ADC_RES（高 2 位）和 ADC_RESL（低 8 位）。"
      },
      {
        q: "转换完成后不清 ADC_FLAG，紧接着再启动一次转换，最可能的现象是？",
        opts: ["转换速度变快", "自动变成 10 位", "通道自动切换", "第二次轮询立刻通过，读到的是上一次的旧结果"],
        ans: 3,
        why: "FLAG 是转换完成标志，靠写 0 清除。不清就再次启动，while 判断会马上成立，程序读到的还是上一轮 ADC_RES。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "CMOD=0x08、12 MHz 下，这个 9 位 PWM 的频率是多少？",
        opts: ["46875 Hz", "12 MHz", "183 Hz", "9600 Hz"],
        ans: 0,
        why: "CPS=100 选 SYSclk/1=12 MHz；PWM 周期固定 256 个 PCA 时钟，12 000 000/256=46875 Hz。改成 8 位比较值不会改变这个频率。"
      },
      {
        q: "把 CCAP0L 写成 0xC0、EPC0L=0，占空比约是多少？",
        opts: ["75%", "25%", "50%", "100%"],
        ans: 1,
        why: "cmp=0x00C0=192，占空比=(256-192)/256=64/256=25%。9 位模式下 EPC0L 是最高位，写 0 时比较值就是 CCAP0L。"
      },
      {
        q: "想让 PWM 从 CCP0 换到 CCP1（P1.4），最少要改哪些寄存器？",
        opts: ["只改 CCAPM0", "只改 CCAP0L", "改成 CCAPM1=0x42、CCAP1L/CCAP1H 和 PCA_PWM1，并让 CR=1", "把 CMOD 改成 0x02"],
        ans: 2,
        why: "每个 PCA 模块有独立的模式、比较和 PWM 辅助寄存器。换通道就要换到模块 1 的那一套寄存器，CMOD 只决定时钟源。"
      }
    ]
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
}`,
    quiz: [
      {
        q: "BRT=0xD9、AUXR=0x14、12 MHz 时，UART2 的波特率是多少？",
        opts: ["9615 bps", "9600 bps（完全精确）", "125000 bps", "4800 bps"],
        ans: 0,
        why: "AUXR=0x14 表示 BRTR=1、BRTx12=1（1T），baud=12 000 000/(256-0xD9)/32=12 000 000/39/32=9615 bps，与 9600 的误差约 +0.16%。"
      },
      {
        q: "BRT 和 S2CON 都写对了，但 AUXR 只写 0x10，串口会怎样？",
        opts: ["波特率变成 9600", "正常收发，只是慢一点", "BRTR=0，BRT 没启动，UART2 收不到也发不出", "自动改用定时器 1"],
        ans: 2,
        why: "AUXR.4 是 BRTR，写完 BRT 必须置 1 才会启动独立波特率发生器。少了这一位，UART2 没有波特率时钟。"
      },
      {
        q: "UART2 的接收中断应该用哪个向量和使能位？",
        opts: ["向量 4，ES", "向量 8，IE2.0（ES2）+ EA", "向量 5，EADC", "向量 9，ESPI"],
        ans: 1,
        why: "STC12 的 UART2 中断号是 8，使能位在 IE2 的 bit0（别名 ES2），还要 EA=1 总使能。"
      }
    ]
  }
];
