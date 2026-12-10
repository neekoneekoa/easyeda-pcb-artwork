# PCB 外观图案

嘉立创EDA专业版扩展工程，基于官方 EasyEDA API SDK。当前版本为 0.1.0。

## 构建与试用

1. 使用 Node.js 20.17 或更高版本，运行 `npm ci` 和 `npm run build`。
2. 在嘉立创EDA专业版的扩展管理中导入 `build/dist/pcb-artwork_v0.1.0.eext`。
3. 打开一个 PCB 工程副本，在 PCB 编辑器菜单选择「PCB 外观图案 → 打开图案面板」。
4. 选择波纹或菱形，填写确认有空余空间的 PCB 中心坐标，调整宽度、线宽和旋转，再点击「写入顶层丝印」。
5. 在编辑器中检查图案和周边图元。面板保持打开时，可移除最近一次写入。

## 工程入口

- `extension.json` 定义扩展身份、PCB 菜单和入口。
- `src/index.ts` 打开扩展面板。
- `iframe/artwork.js` 计算图形、绘制独立预览，并通过 PCB 图元 API 写入和移除丝印线段。

本版使用内置图案及手动坐标定位。自动避让、板面叠加预览和 AI 生成属于后续阶段。客户端试装及 Gerber 核验待用 PCB 工程副本验证。

[官方扩展 SDK](https://github.com/easyeda/easyeda-api-sdk)

[开发计划与验收标准](docs/project-plan.md)
