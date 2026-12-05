# 前端报告：图层拆分（2026-12-05，含三步流程与对齐指标改版）

改动文件：final-ui/ui.js、final-ui/styles.css、verify-ui-regressions.test.mjs。shell.html 未改（复用提示词栏 #prompt-bar 和对话框 #dialog）。graph.js / runtime.js / preview-canvas.py / verify-canvas.test.mjs 未碰。

## 结果
- 构建成功。`node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs`：74 通过，1 跳过（内核自带）。`work/verify-ui-regressions.test.mjs`：24 个，23 通过，1 跳过（L4 截图用例，设置 LAYER_SHOTS=1 才跑）。
- 第一轮内核接口（planLayers / addLayerGroup / updateLayer / moveLayer / layerToReference / splitLayers / compositeLayers / layerDiff）已落地，L1、L2 用真接口跑。
- 第二轮接口（requestPartMap / decodePartMap / superpixels / suggestFillMask / splitByMasks / adjustLayer）在我完成时还没落地。三步流程用 e2e 里注入的假 R.* 验证（L3）。

## 改动（ui.js 行号为当前文件）
- 内核覆盖钩子 `window.__kernelOverrides`（只给 e2e 注入假接口）：ui.js:4。
- 入口：浮动工具条 `layer-split` 按钮 ui.js:570（toolbar）；节点右键菜单「图层拆分」在 openNodeMenu；`canSplitNode` 检测接口，缺失时入口不出现。
- 拆分模式：enterSplit ui.js:2363，splitHtml 面板（预设胶囊、说明框、层数 2–12、识别文字勾选、后端胶囊、预计调用次数、↑提交/■取消）；原图蒙灰 + 「待拆分图片」标签（renderNode 里 .split-pending）；Esc / × 退出（keydown 的 Escape 分支、`split-exit`）。
- 提交：submitSplit ui.js:2415。层数 >4（或本会话首次本机生图）先确认；`G.addLayerGroup` 走 step（可撤销）；取消沿用 cancelRun（已接入 layerRuns），超时沿用 runtime 的 K5。
- 三步流程（需要第二轮接口，maskKernel() 为真才启用，否则退回第一轮的逐层生成）：
  - 第 1 步：runMask ui.js:2466（1 次 requestPartMap + decodePartMap）。编辑器 openLayerEditor ui.js:2982：原图上叠半透明彩色分区 + 部位名标签、侧边图例（颜色/名字/占比）、选块 / 画笔 / 橡皮、新增 / 改名（双击）/ 合并 / 删除、编辑器内撤销重做。
  - 第 2 步：setEditorStep(2) 逐层用 suggestFillMask 显示红色斜线建议填补区，画笔 / 橡皮增减，「此层不需要补画」勾选，汇总「需补画 N 层 · 预计调用 N 次」。
  - 第 3 步：confirmEditor ui.js:3297 → runLayerJob ui.js:2541 → splitByMasks。完成后「返回修改蒙版 / 填补区」，只重跑受影响的层（像素变化的部位、填补区或不补画开关变化的层、未出图的层）。
- 图层组节点：layersCard ui.js:2673（合成图、右上角「N 层」/ 生成中「3/8」、差异大提示「叠回去与原图差异较大」）；合成与 layerDiff 在 paintComposite ui.js:2636；类型 `layers` 已加入 typeInfo，端口隐藏。
- 图层面板（选中图层组时显示在提示词栏位置）：layersHtml ui.js:2726。每行：缩略图（棋盘格底）、层名（双击改名）、👁 显隐、拖动排序（G.moveLayer）、单层重试、状态、对齐徽标（ΔE ≤3 绿、3–5 黄、>5 红「颜色未对齐」）、「⋯」菜单（拖出为节点 / 重试 / 重命名）。
- 拖动手势 layerDragMove ui.js:2860：面板内排序；拖出面板落到画布空白处用 G.layerToReference 新建参考节点（step，可撤销）；菜单「拖出为节点」放到图层组右侧。
- 对齐：「对齐前 / 对齐后」切换（layer.rawDataUrl 存在才显示）；5 个滑条（明度、对比度、色相、饱和度、边缘羽化）在 adjustHtml，调用 `R.adjustLayer(base,{brightness,contrast,hue,saturation,feather})`，结果 G.updateLayer 写回，走 step 可撤销；接口不存在则不显示。
- 撤销重做 / 保存 / 刷新：全走现有 step、persist / persistNow、settleRuns；中断的图层（运行中却无请求）在启动和撤销后标为「上次请求中断，可以重试」（settleLayers）。
- 样式：styles.css 末尾「图层拆分」一节。

## 新测试（verify-ui-regressions.test.mjs:880 起）
- L1（真接口）：工具条「图层拆分」→ 人物立绘、3 层 → 提交 → 3 层全部完成（3 次本机调用）；显隐撤销；双击改名；拖出一层新建参考节点，Cmd+Z 撤销；行菜单拖出；刷新后 3 层仍在。
- L2（真接口）：生成中点取消，在途请求被中止、后面的层不再请求；单层重试只重跑这一层。
- L3（假第二轮接口）：蒙版（0 次 /generate）→ 新增部位并撤销 → 填补区汇总「需补画 3 层」→ 勾「不需要补画」变 2 层 → 确认拆分 → 3 层完成；ΔE 徽标（绿 1 / 红 2）；微调滑条调用 adjustLayer；无改动返回编辑不重跑；只改一层开关只重跑 1 层。
- L4：截图，仅 LAYER_SHOTS=1 时运行（同时断言 5 层提交前出现确认框）。
- 以上用例在内核缺少接口时自动 skip。

## 截图（work/layer-split-shots/）
split-panel-1440.png、layer-panel-1440.png、split-panel-375.png、layer-panel-375.png；另有 confirm-1440.png、confirm-375.png（5 层确认框）。

## 对第二轮内核的假设（落地后需核对）
1. 图层组节点字段：`stage`、`parts[{id,name,color,index}]`、`labelMap`（灰度 PNG dataUrl）、`fillMasks{layerId: PNG}`、`noFill[layerId]`；part 与图层用 `part.id === layer.id`（回退按名字）对应。目前 graph.js 不认识这些字段，只在会话内存里有，撤销可保留，刷新后会丢（需内核 normalize/snapshot 支持）。
2. 提交时我用 `G.addLayerGroup(state,id,{layers,preset,instruction,ocr})`，再在前端补 stage / parts。
3. 部位增删改合并我直接改 node.parts / node.layers，没调用 G.addPart 等（签名未约定）。蒙版画笔 / 橡皮 / 选块也在前端本地实现，没调用 R.paintLabel（运行时签名未约定）。
4. splitByMasks 入参我传 `{source,labelMap:Uint8Array,parts,fillMasks:{layerId:Uint8Array},noFill:[...],only:[layerId…]}`，`only` 是我加的「只重跑这些层」参数；onEach(layerId, {dataUrl, metrics?, rawDataUrl?})。ΔE 读 `layer.metrics.deltaE`（回退 `layer.deltaE`），对齐前图读 `layer.rawDataUrl`；这两个字段 G.updateLayer 目前会丢弃，前端直接赋值到图层对象。
5. suggestFillMask / decodePartMap 返回 Uint8Array 或灰度 PNG dataUrl 都接受；半径用短边 6%。

## 未验证 / 未完成
- 第二轮真接口全部未验证（L3 只是假接口）；编辑器没有用真实大图做过画笔 / 选块的实际操作和视觉检查（e2e 的原图只有 1×1），也没有编辑器截图。
- 「复用局部重绘画笔组件」没有做：该组件产出的是二值蒙版，不是多标签图，这里自己写了画笔。
- 填补区编辑器、蒙版编辑器没有做移动端（375）专项排版，只保证单列布局。
- 滑条微调每次松手以当前原始图（首次微调时的图）重算，不叠加；换层或重跑后会丢掉基准。
- 自动重试超阈值层的「调用次数提示」由内核负责，前端未单独显示。

---
# 追加：对接第二轮真内核（2026-12-05）

## 结果
- `python3 work/build.py --ui-dir work/final-ui` 成功。`node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs`：74 通过，1 跳过（内核自带，与前端无关）。`work/verify-ui-regressions.test.mjs`：23 个，22 通过，1 个跳过（M3 截图，设置 LAYER_SHOTS=1 才跑）。除截图用例外，图层拆分相关测试没有跳过。

## 对接修正（ui.js）
- 去掉绕路：`window.__kernelOverrides` 钩子已删除，G / R 直接取内核。
- 部位：编辑器里新增 / 改名 / 合并 / 删除用 `G.addPart / renamePart / mergeParts / removePart`；合并、删除前用 `R.remapLabels` 重新分配像素，再 `R.encodeLabelMap` 交给 G（openLayerEditor 之后的 addPart、removePart、renamePart）。
- 蒙版：画笔 / 橡皮 / 选块用 `R.paintLabel`（含 `R.superpixels` 的 segments）；读写用 `R.decodeLabelMap / encodeLabelMap / decodeFillMask / encodeFillMask / emptyLabelMap`；提交用 `G.setPartLabel`（labelMap、fillMasks、noFill、stage、affectedIds）。前端自己的灰度 PNG 读写、部位 / 图层直接赋值全部删除。
- 识别蒙版：`runMask` 用 `R.requestPartMap` + `R.decodePartMap`，结果经 `G.setPartLabel` 写入；图层组的 stage / parts 由 `G.addLayerGroup` 生成，前端不再补。
- 拆分：`invokeSplit` 直接把图层组里的 PNG 蒙版 / 填补区交给 `R.splitByMasks`，用 `only` 重跑，并接 `onAttempt / onRetry`。结果统一用 `G.updateLayer`（dataUrl、rawDataUrl、metrics、attempts、alignmentWarning）写回。
- `other` 层：`G.otherLayerId` 总在最底层，进入图层列表和合成；运行时总是把它加入本次任务（内核每次都重算它）。
- 行上显示：运行中「生成中… 第 N 次尝试」「颜色未对齐，第 2 次尝试…」，完成后「完成 · 第 2 次尝试」，alignmentWarning 或 ΔE>5 显示红色「颜色未对齐」徽标。
- 阶段：开始拆分时 stage=split，全部完成后 stage=done，均经 `G.setPartLabel`。
- 375 面板盖住节点：`dockNodeAboveBar`（图层 / 拆分面板渲染后，被面板盖住的节点自动上移，所有宽度都生效）。

## 测试（verify-ui-regressions.test.mjs，真内核）
mock server：`/generate` 按提示词里的图例返回分区图 PNG（node 现场生成，与测试原图同为 256×384 的合成人物图），`/repaint` 返回该部位纯色 PNG；`/generate` 与 `/repaint` 都有计数。
- M1：自定义「后发、身体、脸」3 层 → 蒙版步骤 `/generate` 恰 1 次、`/repaint` 0 次 → 画笔改一个分区归属 → 新增部位并撤销 → 填补区（默认脸不补；勾掉 / 取消勾「身体」，汇总 2 层 → 1 层 → 2 层）→ 确认拆分：`/repaint` 恰 2 次（= 需补层数），`/generate` 仍是 1 次，4 个图层（含「其他」在最底层）全部完成并显示 ΔE → 微调滑条（`R.adjustLayer`）并撤销 → 刷新后图层仍在，重新打开蒙版编辑器，各部位占比与刷新前完全一致（labelMap 持久化）→ 返回修改蒙版只改「后发」，`/repaint` 只多 1 次（只重跑受影响的层）→ 单层拖出为参考节点，Cmd+Z 撤销。
- M2：填补区确认后把 `/repaint` 挂起 → 点取消：在途请求被中止、后面的层不再请求（`/repaint` 只发出 1 次），仅「其他」完成，其余 3 层标「已取消」→ 单层重试只多 1 次 `/repaint`，其余层不受影响。
- M3（LAYER_SHOTS=1）：截图。
- 旧的 L1–L4 与假接口用例（L3）已删除；没有任何用例再使用 `__kernelOverrides`。

## 截图（work/layer-split-shots/，1440×900 与 375×812）
`mask-editor-*.png`、`fill-editor-*.png`、`layer-panel-*.png`（含 ΔE 徽标、「其他」层、对齐前 / 后切换），共 6 张。旧的拆分面板、确认框截图已清除。

## 注意 / 待确认
- 本轮 mock 的补画结果是纯色，所以 ΔE 都是 0.0，没有触发重试，也没有看到红色「颜色未对齐」徽标和「第 2 次尝试」文案的真实渲染（代码已接，未被 e2e 覆盖）。
- 点块（segment）工具已接 `R.superpixels`，e2e 只覆盖了画笔；两者走同一个 `R.paintLabel`。
- 内核没有缺失的接口；`R.encodeLabelMap` 返回灰度 PNG、`G.setPartLabel` 接收 PNG 的约定都按内核报告使用。
- 真实模型的分区图质量、复杂背景下的白底反解、大图耗时仍未实测（内核报告里同样未测）。


## 第三轮：真实拆分实测后的界面与交互修正

### 改动清单
- **引线标注（`work/final-ui/ui.js`、`work/final-ui/styles.css`）**：
  - 蒙版编辑器与填补区编辑器左右两侧增设标注栏（`.le-board` / `.le-rail`）与 SVG 引线层（`.le-leaders`），优先读取内核 `R.partAnchors(labelMap, parts)` 内部锚点（缺失时自动退回本地最大四连通域距离变换算法），零像素部位不画标签并在图例中标灰显示「未识别」。
  - 按锚点水平位置分列（近中线对称部位自动按两列均衡分配）并按纵坐标排序，使用一维两遍避让算法保证同列标签在 1440px 与 375px 下均严格不重叠；引线与锚点均带深色描边与部位原色，任意底色均可读；悬停标签高亮该部位并压暗其余部位，点击标签等同选中图例。
- **自定义清单自动切换（`work/final-ui/ui.js`）**：编辑拆分说明框时自动切换预设到「自定义」，并同步层数输入框为已解析项数（2–12）；提交时严格以自定义清单为准。
- **小部件默认免补画（`work/final-ui/ui.js`）**：首次进入第 2 步填补区时优先调用 `R.suggestNoFill(labelMap, parts, fillMasks)` 预勾「此层不需要补画」（缺失时按名称匹配眼/瞳/眉/嘴/前发/配饰及空填补区），同步更新汇总调用次数，用户可随时覆盖。
- **小地图避让（`work/final-ui/ui.js`、`work/final-ui/styles.css`）**：`positionBar()` 检测面板与 `#mini` 碰撞时优先右移或上移避开，空间不足时通过 `.bar-avoid` 临时隐藏小地图并在面板关闭后自动恢复，避免遮挡「层数」输入框。
- **放大识别脸部入口（`work/final-ui/ui.js`、`work/final-ui/styles.css`）**：第 1 步检测到 `R.requestFacePartMap` 时显示「放大识别脸部（1 次调用）」按钮（缺失时自动隐藏）；点击后先在侧栏弹出确认条，确认后才传入 `confirmed: true` 触发 1 次调用，结果支持撤销，关闭弹窗时自动中止在途请求。
- **构建产物**：已重新生成 `outputs/infinite-canvas.html`。

### 回归与截图验收
- `python3 work/verify-ui-contract.py work/final-ui`：通过（39 个唯一 ID、20 个绑定指令、43 个 JS 选择器、离线无外链）。
- `node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs work/verify-layers.test.mjs work/verify-kernel-tapnow.test.mjs work/verify-ui-regressions.test.mjs`：149 项通过，0 失败（仅按设计跳过需 `LAYER_SHOTS=1` 的截图用例）；`python3 work/verify-layers-align.py` 3/3 通过；`python3 work/verify-agent-chat.py` 7/7 通过。
- 新增 `M4` 端到端用例覆盖自定义清单自动切自定义、小地图不重叠、引线标注零重叠与悬停点击、零像素部位标灰未识别、小部件默认免补画、以及放大识别脸部二次确认。
- 已运行 `LAYER_SHOTS=1` 使用真实 1344×1776 恶魔女孩立绘（`work/real-split/demon-girl.png`）与按比例伪分区图生成并目视复核 4 张引线截图（`work/layer-split-shots/mask-editor-callouts-1440.png`、`fill-editor-callouts-1440.png`、`mask-editor-callouts-375.png`、`fill-editor-callouts-375.png`），宽屏与手机端均无重叠与横向溢出。全程未调用真实生图或重绘模型。
