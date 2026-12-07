"""把 src/ 下的模块拼成单文件 HTML，双击即可离线使用。"""
import datetime
import pathlib

base = pathlib.Path(__file__).parent
src = base / 'src'
# 构建戳：标题栏右上角显示，用来确认打开的是不是最新版
stamp = '构建 ' + datetime.datetime.now().strftime('%m-%d %H:%M')
tpl = (src / 'index.template.html').read_text(encoding='utf-8').replace('__BUILD__', stamp)
for key, fn in [('STYLE', 'style.css'), ('VM', 'vm.js'), ('HW', 'hw.js'),
                ('ARM', 'arm.js'), ('STM32', 'stm32f103.js'),
                ('STM32DEMO', 'stm32-demo.js'),
                ('STM32EXPORT', 'stm32-export.js'),
                ('STM32FIRMWARE', 'stm32-firmware.js'),
                ('ARMB', 'arm-board.js'),
                ('DIAG', 'diagnostics.js'), ('ENCODING', 'encoding.js'),
                ('LESSONS', 'lessons.js'), ('DESKTOP_MENU', 'desktop-menu.js'),
                ('TOOLCHAIN', 'toolchain-export.js'), ('APP', 'app.js')]:
    tpl = tpl.replace('/*__%s__*/' % key, (src / fn).read_text(encoding='utf-8'))

out = base / 'index.html'   # GitHub Pages 入口文件名
out.write_text(tpl, encoding='utf-8', newline='\n')
print('已生成:', out)
print('构建戳:', stamp)
print('大小: %.1f KB' % (out.stat().st_size / 1024))

# 硬件篇是独立页面，由主应用的「硬件」页以 iframe 加载。
# 解释器不再各自一份：引脚页里的 /*__VM__*/ 由 src/vm.js 内联，和 IDE 共用同一套引擎。
hw_src = src / 'hardware.html'
if hw_src.exists():
    hw_out = base / 'hardware.html'
    hw_text = hw_src.read_text(encoding='utf-8').replace('__BUILD__', stamp)
    hw_text = hw_text.replace('/*__VM__*/', (src / 'vm.js').read_text(encoding='utf-8'))
    hw_out.write_text(hw_text, encoding='utf-8', newline='\n')
    print('已生成:', hw_out)
    print('大小: %.1f KB' % (hw_out.stat().st_size / 1024))
