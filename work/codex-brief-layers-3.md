# Codex 内核任务（第三轮）：真实拆分实测后的修正

工作目录：`/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer`（非 git；备份在 `work/backup-layers-3/`）。前两轮报告：`work/codex-report-layers.md`、`work/codex-report-layers-2.md`。

## 实测发现（1344×1776 恶魔女孩立绘，真实 1 次分区调用）
- 脸只识别出 0.5%（大部分被归到头发），嘴/眼白/瞳孔/眉毛 0.0–0.1%，手臂只标到手，两条腿一条标「身体」一条标「衣服」。
- 第 2 步默认要补画 9 层（含眼白、瞳孔、嘴、眉毛这类小部件）。

## 要做
1. **提高分区识别**（`requestPartMap` / `decodePartMap`）：
   - 改进 prompt：逐项给出部位定义与边界规则（脸含皮肤与耳，不含头发；手臂含上臂到手；身体=裸露皮肤躯干与腿的皮肤；衣服含袜子鞋子…），要求纯平涂、无描边、无阴影、背景纯白、构图不变；
   - 图例色板：按感知距离（Lab ΔE）最大化选色，避开与白底及常见肤色/发色接近的颜色；
   - 小部件（眼、眉、嘴等）在整图上过小时：自动裁出脸部区域（用第一遍结果中的脸+五官外接框，放大到模型尺寸）**第二次识别只在用户确认的情况下发生**——本轮只实现函数 `R.requestFacePartMap(...)` 与合并逻辑并测试，默认不自动调用，由前端按钮触发；
   - 解码时对每个部位做连通域清理（去掉面积 < 阈值的碎块并按邻居多数票回填）。
2. **部位锚点**：`R.partAnchors(labelMap, parts) -> [{partId, index, x, y, area, bbox}]`，锚点取该部位最大连通域的「最远离边界点」（距离变换最大值，保证点落在区域内部，不用质心）；面积为 0 的部位返回 null。用于前端引线标注。
3. **默认免补画建议**：`R.suggestNoFill(labelMap, parts, fillMasks) -> [partId]`：建议填补区面积 < 部位可见面积 3% 或 < 原图 0.05% 的、以及名称属于眼/瞳/眉/嘴/前发/配饰类的部位默认免补画（前端可覆盖）。
4. 测试：合成图验证锚点必在区域内、凹形区域（如 C 形）锚点不落在洞里；连通域清理；色板最小 ΔE；suggestNoFill；prompt 包含每个部位定义；requestFacePartMap 用 mock 计数（不自动调用）。

## 约束
- 只改 `work/graph.js`、`work/runtime.js`、（必要时）`outputs/preview-canvas.py` 与 `work/verify-layers.test.mjs`；**不改** `work/final-ui/*`、`work/verify-ui-regressions.test.mjs`。
- **绝对不要调用真实生图/重绘**；已有测试全部通过。
- 中文报告写到 `work/codex-report-layers-3.md`（文件:行号、测试、未决）。
