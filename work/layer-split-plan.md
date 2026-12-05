# 图层拆分（人物立绘拆分）方案（2026-12-05）

参考：你的 UPdream 画布（project 383013197647998976）里的「图层拆分」，在 Chrome 里实测，**没有提交**任何拆分。
状态：方案，未动代码。

## 一、UPdream 的做法（实测）

- **入口**：选中一张图片，浮动工具条里有「超分 / **图层拆分** / 编辑 / 多宫格 / 宫格切分 / 全景 / 拼图」。
- **进入拆分模式**：图片蒙上一层灰，底部出现「待拆分图片」标签，节点下方弹出拆分面板：
  - 模型 Tab：Seedream 5.0 Pro、Seedream 5.5。
  - 说明（可选）：「请输入需要拆分的内容（可选）…」。
  - 「识别文字」勾选框：只在 Seedream 5.5 下出现。
  - 分层层数：5.0 Pro 用下拉框（2–8 层以上），5.5 用数字输入框。
  - 左下角写着「按实际总图层数计费」，右下角是积分预估和 ↑ 提交。层数越多越贵：2 层约 80，8 层约 195–240。
- **后端**：UPdream 的内部接口。官方 CLI（`updream generate`）只开放了 image、video、text、audio、music，**没有图层拆分**。

## 二、我们的交互设计（TapNow 外观 + UPdream 流程）

1. **入口**：图片节点和结果节点的浮动工具条加「图层拆分」按钮，节点右键菜单里也加。
2. **拆分模式**：节点蒙灰并显示「待拆分图片」，提示词栏切换成拆分面板，按 ESC 或 × 退出。面板内容：
   - **预设胶囊**：
     - 「人物立绘（Live2D）」：后发、前发、侧发、脸、眼白、瞳孔、眉毛、嘴、身体、手臂、衣服、配饰、翅膀/尾巴/角。
     - 「主体 + 背景」。
     - 「自定义」。
   - **说明输入框**：选预设后自动填好分层清单，可以再改。
   - **分层层数**：2–12。选预设时自动带出层数。
   - 「识别文字单独成层」勾选框。
   - 后端胶囊、预估次数或积分，↑ 提交；生成中按钮变成 ■ 取消。层数多于 4 层时先确认一次。
3. **结果：新增「图层组」节点**，放在原图右侧并自动连线。
   - **卡片**：显示所有图层叠回去的合成图，右上角标「N 层」。
   - **展开**：图层列表。每行有缩略图、图层名、👁 显隐、拖动排序、单层下载；单层可以拖出去，变成一个参考节点。
   - **导出**：分层 **PSD**（每层是一个透明图层，保持原图尺寸对齐，可直接导入 Photoshop 或 Live2D Cubism），或者一个 PNG ZIP 包。
   - **校验**：自动检查各层叠回去和原图的差异，差异大时在节点上提示。
4. 撤销、重做、保存、取消、超时全部沿用现有机制（K1–K8）。

## 三、后端：要你选一种

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| A. 接 UPdream 图层拆分 | 用你的 UPdream 账号调它网页端的内部接口 | 效果和 UPdream 一样（Seedream 系列） | 接口不公开，要逆向，随时可能变；每次 80–240 积分 |
| B. Qwen-Image-Layered（专门做分层的开源模型），走托管 API（fal.ai / Replicate 等） | 一次请求直接返回 N 张对齐的 RGBA 图层，被遮挡的地方会补全 | 专为分层设计，各层天然对齐，最适合立绘 | 需要你提供该平台的 API Key，按次付费；在本机 Mac 上跑不动 |
| C. 用现有的本机生图（codex/gpt-image-2）逐层生成 | 每层调一次「只保留 X，透明背景，补全被遮挡部分，画布尺寸不变」 | 不用新账号，现有链路已经支持透明 PNG | N 层就是 N 次付费调用；各层可能对不齐、风格漂移，需要额外校正 |
| D. 纯本地分割（不生成） | 按区域抠图，不补全被遮挡部分 | 免费、快 | 不适合 Live2D 立绘：比如头发后面的脸是空的 |

**建议**：做成「后端可插拔」，第一期先接 **B**（效果最好，最适合立绘），**C** 作为不需要新账号的备选。A 的接口不稳定，不建议。

## 四、实施拆分（确认后）

- **Codex（内核）**：
  - `/split-layers` 接口和后端适配层（B / C）。
  - 图层对齐校验和合成差异检查。
  - 分层 **PSD 写出**（现有 psd.js 只会读）。
  - graph.js 新增 `layers` 节点类型，以及它的保存、撤销、复制粘贴。
  - 单元测试，后端用 mock。
- **Claude Sonnet（前端）**：工具条入口、拆分面板、预设、图层组节点和图层列表、导出菜单、e2e 测试（用 mock）。
- **验收**：先用 mock 跑通全流程；真实拆分只在你同意后跑一次，比如拿「恶魔女孩」立绘拆 8 层。

## 五、已定（2026-12-05 用户确认）

- 后端：**只用本机生图（方案 C）**，每层一次 /generate 调用（透明 PNG 输出 + 原图作参考），不接 Qwen / UPdream。
- 导出：**只做「单层拖出为画布节点」**；不做 PSD、不做 ZIP。

## 六、接口约定（内核 Codex 与前端 Sonnet 并行）

### graph.js（Codex）
- 新节点类型 `layers`（名称「图层组」，pin 颜色自定）：字段 `sourceId`、`preset`（'portrait'|'subject-bg'|'custom'）、`instruction`（说明文本）、`ocr`（bool）、`layers: [{id, name, dataUrl|null, visible, status:'waiting'|'running'|'ready'|'error', error}]`（数组顺序 = 由下到上的叠放顺序），`width/height`（= 原图尺寸）。
- normalize / snapshot / restore（运行中字段同 K8 规则保留）/ copyNodes / pasteNodes / normalizeJob 都认这个类型；原图 → 图层组 的连线用新角色 `图层拆分`。
- `G.layerPresets`：`portrait`（人物立绘 Live2D：后发、身体、衣服、手臂、脸、眼白、瞳孔、眉毛、嘴、前发、配饰、翅膀/尾巴/角 —— 按由下到上给出，可被层数截断/合并）、`subject-bg`（背景、主体）。`G.planLayers({preset, count, instruction, ocr}) -> [{name}]`：按层数 2–12 产出层名单（自定义时从说明里按顿号/逗号/换行解析；ocr 时末尾加「文字」层）。
- `G.addLayerGroup(state, sourceId, plan) -> node`、`G.updateLayer(state, nodeId, layerId, patch)`、`G.moveLayer(state, nodeId, layerId, toIndex)`、`G.layerToReference(state, nodeId, layerId, {x,y}) -> 新参考节点`（拖出用；新节点 dataUrl = 该层 PNG，名字 = 图层名）。

### runtime.js（Codex）
- `R.splitLayers(endpoint, {source:{dataUrl,width,height,name}, layers:[{id,name}], instruction}, {signal, onEach(layerId, {dataUrl}|Error)})`：逐层调用现有 `execute`，每层 job 的 prompt 由内核模板生成（只保留该部位、其余全部透明、补全被遮挡部分、保持原图画风与像素位置、画布尺寸与原图一致），输出格式透明 PNG，原图作为参考图；返回图层若尺寸与原图不同，按原图尺寸重采样对齐。单层失败不影响其余，abort 立即停止。
- `R.compositeLayers(layers, width, height) -> Promise<dataUrl>`（按顺序、跳过不可见层）与 `R.layerDiff(compositeDataUrl, sourceDataUrl) -> 0..1`（缩小比对的平均差，用于提示「叠回去和原图差异较大」）。
- 草稿存储：`layers[].dataUrl` 大图同样走 image pack 引用与恢复点逻辑（K1），测试覆盖刷新后图层仍在。

### 前端（Sonnet）只用以上接口。

## 七、改为「先蒙版标注、确认后再拆」（2026-12-05 用户要求，待确认细节）

流程改成三步，每步都停下来让你确认；第 3 步之前不会花生图费用（第 1 步若用 AI 识别是 1 次调用）。

### 第 1 步：生成蒙版并标注（每个像素归属哪一层）
- 来源二选一：
  - **AI 识别（1 次调用）**：用本机生图让模型按图例把原图各部位涂成纯色分区图（后发=色1、脸=色2…），本地把颜色量化回图例；
  - **纯手动**：不调模型，本地把原图切成超像素小块，你点块指定部位。
- 吸附对齐（本地、免费）：AI 分区图会有偏移，本地把原图切成沿线条边缘的小块（超像素），每块按多数票归属一个部位 → 蒙版边界贴合原图线条。
- 显示：原图上叠半透明彩色分区 + 每个部位中心处的名字标签；侧边图例（颜色、名字、像素占比）。
- 编辑：点分区改归属；画笔/橡皮按部位增删（复用局部重绘的画笔）；新增、改名、合并、删除部位；撤销重做。

### 第 2 步：标注遮挡填补区（每层哪些看不见的地方需要补画）
- 自动建议：按叠放顺序，某层被其上层盖住、且与其可见部分相邻的一圈区域（如后发被脸和身体盖住的部分、身体被衣服和手臂盖住的部分），用红色斜线显示。
- 你逐层确认：画笔扩大/缩小填补区，或勾选「此层不需要补画」（如眼睛、前发、配饰通常不用补）。
- 面板汇总：哪些层要补画、预计调用次数。

### 第 3 步：确认后执行
- 不需要补画的层：直接用原图像素按蒙版裁出，**0 次调用、与原图完全一致**。
- 需要补画的层：调用现有**局部重绘**（/repaint）：输入 = 只保留本层原图像素的图（其余铺中性底色），蒙版 = 填补区，提示「补全被遮挡的（后发），延续原有画风与线条」；结果只取填补区像素，可见区仍用原图像素 → 每层 1 次调用。
- 未被任何部位认领的像素进「其他」层；叠回去与原图一致。
- 结果同前：图层组节点、图层列表、单层拖出。蒙版与填补区随图层组保存，可回到第 1/2 步改完只重跑受影响的层。

### 已定：蒙版 = AI 识别（1 次调用）+ 本地吸附 + 手动修；补画 = 局部重绘只补填补区。

## 八、新接口约定（替代第六节中 splitLayers 的逐层整图生成）

蒙版统一表示：`labelMap` = 与原图同尺寸的 Uint8Array（每像素一个部位序号，0 = 未认领），序列化为 PNG（灰度，序号即值）dataUrl 存储；`fillMasks[layerId]` = 同尺寸二值 PNG dataUrl。

### graph.js（Codex）
- `layers` 节点新增 `stage: 'mask'|'fill'|'split'|'done'`、`parts:[{id,name,color,index}]`（index 对应 labelMap 序号，顺序 = 由下到上）、`labelMap`（dataUrl|null）、`fillMasks:{[layerId]: dataUrl}`、`noFill:[layerId]`；层 `layers[]` 由 parts 派生（含「其他」层）。normalize/snapshot/restore/copy/paste 认这些字段。
- `G.setPartLabel / addPart / renamePart / mergeParts / removePart`（纯数据，蒙版像素操作在 runtime）。

### runtime.js（Codex，浏览器可用，Node 测试注入假 canvas）
- `R.requestPartMap(endpoint, {source, parts}, {signal}) -> dataUrl`：调用 1 次现有 execute，prompt 要求「按图例把各部位涂成指定纯色、无阴影无线条、构图与原图一致」，图例颜色由内核选取高区分度色板。
- `R.decodePartMap(partMapDataUrl, source, parts) -> labelMap`：按图例最近色量化 → 与原图对齐（缩小图上搜索平移/缩放）→ **超像素吸附**（在原图上做 SLIC 或等价的边缘感知分块，每块多数票）→ 返回 labelMap。
- `R.superpixels(source) -> {segments: Int32Array, count}`（手动点块用，可缓存）。
- `R.paintLabel(labelMap, {mode:'brush'|'erase'|'segment', points|segmentId, radius, index}) -> labelMap`。
- `R.suggestFillMask(labelMap, parts, partIndex, {radius}) -> 二值 mask`：被其上层覆盖且与本部位可见区相邻（距离 ≤ radius，默认按原图短边 6%）的像素。
- `R.cutLayer(source, labelMap, partIndex) -> dataUrl`（原图像素按蒙版裁出，透明 PNG）。
- `R.fillLayer({source, labelMap, partIndex, fillMask, name}, {signal}) -> dataUrl`：构造「本层原图像素 + 其余中性底色」图与 fillMask，调用现有 `repaintImage`（/repaint），只取填补区像素与可见区原图像素合成透明 PNG。
- `R.splitByMasks({source, labelMap, parts, fillMasks, noFill}, {signal, onEach(layerId, result|Error)})`：不补画的层 cutLayer（0 次调用），要补画的层逐层 fillLayer；「其他」层收未认领像素；单层失败隔离、abort 停止。
- 保留已做的 `compositeLayers / layerDiff`。

## 九、补画结果的颜色 / 透明度 / 对比度 / 明度对齐（2026-12-05 用户要求）

现有 /repaint 已做「整张图未遮罩区域」的逐通道增益+偏移校色与软蒙版混合；拆层补画需要更严格、按**本部位**对齐：

1. **取样只用本部位**：参照 = 本层原图可见像素中，紧贴填补区边界外侧的一圈（默认 24px 带）；补画 = 填补区内侧对应一圈。中性底色、其他部位一律不参与。
2. **明度 / 对比度 / 颜色**：在 Lab 空间分别匹配 L（明度均值 = 亮度、标准差 = 对比度）与 a/b（色相饱和）的均值和标准差；增益夹在 0.8–1.25，偏移有上限；先全填补区统一校正，再在接缝 4px 内按距离羽化过渡。阴影/高光多的部位改用 L 的分位数（10/50/90%）三点映射，避免把阴影抹平。
3. **透明度（alpha）**：
   - 可见部分的边缘：原图是不透明底（多为白/纯色），按背景色反解（color-to-alpha / 去背景色溢出）得到半透明边，去掉白边；
   - 补画部分：重绘时底色用与部位反差大的纯色键色，回来后抠键色得软 alpha，并把边缘软硬度（alpha 过渡宽度）匹配到本部位可见边缘的中位数；
   - 填补区与可见区交界处 alpha 连续，不出现缝。
4. **校验指标**（每层计算、存到图层上、面板显示）：接缝带 ΔE2000 中位数（目标 ≤ 3，>5 标红）、L 均值差、对比度比、alpha 边缘宽度比；超阈值的层自动重试 1 次（再次调用前计入调用次数提示），仍超阈值则标「颜色未对齐」由用户决定。
5. 面板提供「对齐前 / 对齐后」切换对比与手动微调（明度、对比度、色相、饱和度、边缘羽化 5 个滑条），微调只做本地像素运算、不调模型，可撤销。
