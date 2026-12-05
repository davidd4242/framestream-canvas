# 第二轮图层拆分内核报告

## 实现与验收

| 项目 | 实现位置 | 验证位置与结果 |
| --- | --- | --- |
| 状态、部位和草稿 | `work/graph.js:198`、`work/graph.js:334`、`work/graph.js:347`、`work/graph.js:768`、`work/graph.js:777`、`work/graph.js:1000` | `work/verify-layers.test.mjs:81` 验证旧草稿和损坏字段。 `work/verify-layers.test.mjs:804` 验证蒙版、填补区、不补画清单、阶段、图层、指标及对齐前 PNG 随草稿、复制粘贴、撤销和重做恢复。 |
| 部位增删改合并与蒙版存储 | `work/graph.js:1051`、`work/graph.js:1066`、`work/graph.js:1079`、`work/graph.js:1101`、`work/graph.js:1111`、`work/runtime.js:895` | `work/verify-layers.test.mjs:528` 验证灰度 PNG 标签值和二值 PNG 往返。 `work/verify-layers.test.mjs:804` 验证增删改、合并时同步像素、填补区和受影响层。 |
| AI 分区与超像素吸附 | `work/runtime.js:975`、`work/runtime.js:1008`、`work/runtime.js:1048`、`work/runtime.js:1078`、`work/runtime.js:1150` | `work/verify-layers.test.mjs:510` 验证图例及单次 mock execute。 `work/verify-layers.test.mjs:528` 在加入颜色噪声、平移及 14% 缩放的合成分区图上，验证量化和对齐后标签逐像素等于基准，并验证超像素跨原图边缘分块。 |
| 画笔、橡皮、点块及填补建议 | `work/runtime.js:1193`、`work/runtime.js:1249`、`work/runtime.js:1298` | `work/verify-layers.test.mjs:559` 验证连续画笔、擦除、点块、不改原数组，以及建议只包含欧氏半径内的上层像素。 |
| 直接裁切、逐层补画与失败隔离 | `work/runtime.js:1328`、`work/runtime.js:1867`、`work/runtime.js:1902`、`work/runtime.js:2018`、`work/runtime.js:2027` | `work/verify-layers.test.mjs:578` 验证直接裁切的 RGBA。 `work/verify-layers.test.mjs:604` 验证补画层各一次重绘、不补画层零次、「其他」在底层，以及叠回原图逐像素一致。 `work/verify-layers.test.mjs:632` 验证错误隔离、在途取消和选择性重跑。 |
| 重绘接口保留原始补画像素 | `outputs/preview-canvas.py:2100`、`outputs/preview-canvas.py:2237`、`outputs/preview-canvas.py:2371`、`outputs/preview-canvas.py:2409` | `work/verify-layers-align.py:62` 用 FFmpeg 和 mock 模型验证键色补边、选择区外原 RGBA、选择区内原始补画 RGBA，以及普通重绘仍执行旧校色。 `work/verify-layers-align.py:106` 和 `work/verify-layers-align.py:114` 验证原尺寸蒙版开关、旧尺寸限制及非法键色。 |
| Lab 校色、明度与对比度 | `work/runtime.js:1367`、`work/runtime.js:1414`、`work/runtime.js:1699`、`work/runtime.js:1751` | `work/verify-layers.test.mjs:671` 的偏色、偏亮和低对比度合成图，接缝 ΔE2000 中位数从 7.78 降到 0.43，L 均值差从 8.48 降到 0.03，对比度比从 0.83 调到 1.00。 |
| 白底反解、键色软边和接缝 alpha | `work/runtime.js:1434`、`work/runtime.js:1500`、`work/runtime.js:1532`、`work/runtime.js:1567`、`work/runtime.js:1632`、`work/runtime.js:1751` | `work/verify-layers.test.mjs:700` 验证白底去边、键色软边、边缘宽度比 0.93，以及叠回白底后逐像素一致。 `work/verify-layers.test.mjs:739` 验证裁片还原坐标和接缝首行缺口的 alpha 接合。 |
| 对齐指标、对齐前图和单次重试 | `work/runtime.js:1725`、`work/runtime.js:1799`、`work/runtime.js:1883`、`work/graph.js:132`、`work/graph.js:1016` | `work/verify-layers.test.mjs:671` 验证指标可独立重算。 `work/verify-layers.test.mjs:759` 验证先通知再调用、最多一次重试、重试恢复与持续超阈值的提示。 `work/verify-layers.test.mjs:804` 验证结果持久化。 |
| 手动微调 | `work/runtime.js:1988` | `work/verify-layers.test.mjs:784` 验证明度、对比度、色相、饱和度、羽化的方向性，以及五项为零返回原 data URL。 |

## 接口说明

- 标签数组使用 `Uint8Array`，0 表示未认领。`decodePartMap`、`decodeLabelMap` 和 `emptyLabelMap` 返回的数组带宽高，`decodePartMap` 还关联分块。原始数组可显式传 `width` 和 `height`。图层组的 `parts` 也提供宽高，供现有编辑器的普通数组调用 `suggestFillMask`。
- `G.setPartLabel` 接受 PNG data URL，或接受含 `labelMap`、`fillMasks`、`noFill`、`stage`、`affectedIds` 的更新对象。合并或删除已标注部位时，先用 `R.remapLabels` 映射索引，再将编码后的蒙版交给 Graph。
- `R.splitByMasks` 结果数组和 `onEach` 按从底到顶交付。首项的 ID 为 `G.otherLayerId`，值为 `other`。该层收纳未认领像素，并在反解出半透明的可见边缘下补回原纯色底，使重叠结果可还原原图。重跑接受请求中的 `only` 或选项中的 `layerIds`，同时重新计算免费底层。
- 已确认填补区只在不透明上层的遮挡下生效。补画用高反差纯色键色，保留原图可见内容，取样来自本部位的 24 px 内外接缝带。Lab 增益限制为 0.8–1.25，L 偏移限制为 ±20，a/b 偏移限制为 ±24。明暗跨度大的部位对 L 使用 10/50/90 分位点。校色后在接缝内 4 px 逐渐衔接。
- `layerMetrics` 中 `lightness` 为补画减参照的 L 均值差，`contrast` 为补画除参照的 L 标准差比，近乎平坦区域的标准差下限为 1。`edgeWidthRatio` 使用 alpha 从 10% 到 90% 的过渡宽度中位数。无法测量的指标为 `null`。本轮取 ΔE2000 大于 5、绝对 L 差大于 5、对比度比超出 0.8–1.25、边缘宽度比超出 0.75–1.33 为重试条件，缺失有实际接触的接缝或空补画也会重试。
- `onAttempt(layerId, attempt)` 在每次提交前报告计数，`onRetry(layerId, metrics)` 在追加调用前报告触发指标。结果可直接传给 `G.updateLayer`，包含 `dataUrl`、`rawDataUrl`、`metrics`、`attempts` 和 `alignmentWarning`。微调使用现有滑条单位，色相为度，羽化为像素。

## 测试和待确认处

- `node --test work/verify-layers.test.mjs work/verify-kernel-tapnow.test.mjs` 通过 31 项。
- `python3 work/verify-layers-align.py` 通过 3 项。Python 使用本机 FFmpeg 做像素验证，模型调用由 mock 提供。
- `python3 work/verify-agent-chat.py` 通过 7 项。
- 另以离线入口补跑原画布测试，共 58 项通过。当前沙箱绑定回环端口返回 `EPERM`，跳过 3 项回环 HTTP 用例及 UI 测试入口。全部验证使用 mock，真实生图和局部重绘调用为 0。
- 当前前端的结果回调只接收所选部位 ID，仍需接收并保存 `other` 及订阅重试通知，才能在面板和合成预览里完整展示内核结果。对应位置为 `work/final-ui/ui.js:2503`、`work/final-ui/ui.js:2525` 和 `work/final-ui/ui.js:3297`。本轮交付范围为内核源码和测试，UI 联调与独立 HTML 打包待前端阶段处理。
- 逐像素一致性由假画布和合成图验证。真实浏览器的 PNG 预乘舍入、复杂非纯色背景、实际模型输出和最大尺寸图的运行耗时未实测。对白底或其他可识别的平坦底色执行反解，复杂底面和弱边界仍依赖蒙版标注。
