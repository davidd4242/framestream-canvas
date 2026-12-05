# Codex 内核任务（第二轮）：蒙版优先的图层拆分 + 补画颜色/透明度对齐

工作目录：`/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer`（非 git；备份在 `work/backup-layers-2026-12-05/`）。上一轮你已实现图层组数据层与逐层生成，报告在 `work/codex-report-layers.md`。

## 先读
- `work/layer-split-plan.md` **第七、八、九节**（流程改为先蒙版标注→填补区→确认后拆；补画只用局部重绘；颜色/透明度/对比度/明度对齐）。第八节是接口约定，第九节是对齐算法要求，严格实现。
- 现有 `outputs/preview-canvas.py` 的 /repaint（`repaint_color_tables`、`repaint_composite`、透明键色 `transparent_filter`/`matte_edge_color`）可复用思路。
- 额外接口：`R.adjustLayer(layerDataUrl, {brightness, contrast, hue, saturation, feather}) -> dataUrl`（本地像素运算，供界面手动微调）；`R.layerMetrics({source, labelMap, partIndex, fillMask, layerDataUrl}) -> {deltaE, lightness, contrast, edgeWidthRatio}`。

## 只能改
- `work/graph.js`、`work/runtime.js`；对齐若放服务端更合适可改 `outputs/preview-canvas.py`（例如给 /repaint 增加可选的「本部位取样蒙版」与「键色底」参数，保持旧请求行为不变）。
- `work/verify-layers.test.mjs`（追加）、可新建 `work/verify-layers-align.py`（unittest）。
- 不得改 `work/final-ui/*`、`work/verify-ui-regressions.test.mjs`。

## 硬性约束
- **绝对不要调用真实生图 / 局部重绘**：测试用 mock execute / mock repaintImage / 假 canvas；Python 侧 mock 掉模型调用，只测像素算法。
- 已有测试全部保持通过；用户可见错误为中文；旧草稿（无 stage/labelMap 的 layers 节点）能正常载入。

## 验收（测试必须覆盖）
- decodePartMap：图例最近色量化、平移/缩放偏移后能对齐回去、超像素多数票让边界贴合原图边缘（构造合成图测试）。
- paintLabel 画笔/橡皮/点块；suggestFillMask 只出现在被上层覆盖且邻近本部位的区域；cutLayer 可见像素与原图逐像素一致。
- splitByMasks：noFill 层 0 次调用；要补层每层恰 1 次 repaint；「其他」层收未认领像素；合成后与原图一致（可见区域逐像素相等）；失败隔离；abort。
- 对齐：人为给补画结果加偏色/偏亮/降对比后，校正后接缝 ΔE 中位数 ≤ 3；白底反解 alpha 去白边；键色抠图得到软边且边缘宽度比接近 1；超阈值时自动重试 1 次的逻辑（mock 计数）。
- adjustLayer 五个参数的单调性与零值不变性。
- 草稿保存/恢复后 labelMap、fillMasks、图层仍在。
- 运行 `node --test work/verify-layers.test.mjs work/verify-kernel-tapnow.test.mjs`、`python3 work/verify-layers-align.py`（若新建）、`python3 work/verify-agent-chat.py` 均通过。
- 中文报告写到 `work/codex-report-layers-2.md`：每项 文件:行号、测试、未完成或不确定处。
