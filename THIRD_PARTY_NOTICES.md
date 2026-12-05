# 第三方组件与资料说明

更新日期：2026-12-05

本文件说明当前 `main` 分支中第三方组件、芯片资料和历史版本的处理边界。它不构成法律意见；如涉及具体许可条款，以相应权利人发布的原文为准。

## 1. 网页端运行时

`index.html`、`hardware.html` 及其构建源文件不包含第三方 JavaScript/CSS 运行时库。C51 解释器、虚拟硬件模型、讲义渲染、硬件篇交互和构建脚本均为本项目实现，按根目录 `LICENSE` 的 MIT 条款发布。

## 2. 桌面端运行时

Windows 桌面版使用 Electron（内含 Chromium 与 Node.js）作为应用外壳。Electron 与 Chromium 的许可证文本随安装包/免安装包一并分发，通常位于应用资源目录的 `LICENSE` 与 `LICENSES.chromium.html`。`electron-builder` 仅在构建阶段使用，不进入网页运行时。

## 3. 开发与测试依赖

`package.json` 的 `devDependencies` 当前包括 Electron、electron-builder、ESLint 和 Puppeteer。它们用于桌面打包、静态检查和浏览器回归，不随网页版分发；Electron 运行时例外，见上一节。各依赖的完整许可证以其 npm 包内 `LICENSE` 文件为准。

## 4. 芯片寄存器与头文件

生成工程中的 SFR/位名称、地址和复位值来自公开芯片资料，属于功能性接口事实。`src/toolchain-export.js` 按地址表生成 `STC12C5A60S2.H` / `STC15F2K60S2.H` 的兼容头，不包含原厂头文件全文，也不逐条搬运厂商头文件中的自定义宏。仓库不分发原厂 IDE、编译器或器件包。

如果你认为某段生成头或文档与你的许可条款冲突，请通过 Issues 指出具体文件、行号和比对材料，我们会核对并调整。

## 5. 文档、截图与外部链接

当前树的界面截图取自本项目页面。`docs/competitor-comparison.md` 只保留文字对比和来源链接，不再嵌入 Wokwi、Tinkercad、ViDBo 或其他第三方的界面截图；外部链接指向的页面及其内容归各自权利人所有。

## 6. 历史版本

GitHub Releases 中的 `v2.3.1` 及更早的 22 个 Release 及其对应 tag 已于 2026-12-05 删除，下载资产不再提供。同一天已将远端 `main` 的提交历史压缩为单一提交，旧提交不再从远端历史可访问；旧版本内容仅保留在本地备份中，不再作为当前版本或受支持版本分发。自 2.3.2 起，当前树为独立实现；若需要旧版本用于比对，请以本地备份为准。

## 7. 商标

文中出现的 Arm、Keil、STC、Microchip、沁恒、Wokwi、Tinkercad、ViDBo 等名称，仅用于说明兼容性、对比对象或技术事实，相关商标与产品名称归各自权利人所有。本项目与上述厂商/项目无隶属、代理或合作关系，未使用其 Logo、商标字体或官方素材。
