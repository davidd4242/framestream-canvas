# Codex 内核任务：图层拆分（人物立绘拆分）

工作目录：`/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer`（非 git；备份在 `work/backup-layers-2026-12-05/`）。

## 先读
- `work/layer-split-plan.md`，**严格按第五、六节实现**。
- 现有 `work/graph.js`、`work/runtime.js`（execute / generateVariants / 透明 PNG 输出格式 / 草稿 image pack 与恢复点逻辑）。

## 只能改
- `work/graph.js`、`work/runtime.js`；如确需服务端改动才改 `outputs/preview-canvas.py`（优先不改）。
- 新建 `work/verify-layers.test.mjs`，并在 `work/verify-canvas.test.mjs` 末尾追加 import（不删已有内容）。
- 不得改 `work/final-ui/*`、`work/verify-ui-regressions.test.mjs`（前端在并行改）。

## 硬性约束
- **绝对不要调用真实生图**：不要启动服务去 POST /generate 等端点；测试用 mock fetch / 假 execute。
- 已有测试全部保持通过；用户可见错误为中文。
- 图片合成/比对函数要在浏览器环境可用（OffscreenCanvas 或 canvas），Node 测试里可用注入的假实现或只测纯逻辑部分，说明清楚。

## 验收
- `node --test work/verify-layers.test.mjs work/verify-kernel-tapnow.test.mjs` 通过；能跑的话再跑 `node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs`（沙箱禁止本地端口时记录下来即可）。
- 测试覆盖：planLayers 各预设与层数截断/ocr；addLayerGroup/updateLayer/moveLayer/layerToReference；normalize 坏数据；快照/恢复中运行中的层不回退；copy/paste 图层组；splitLayers 逐层、失败隔离、abort、尺寸对齐、prompt 模板包含层名与「透明」；草稿保存与恢复后图层仍在（大图走 image pack）。
- 中文报告写到 `work/codex-report-layers.md`：每项 文件:行号、测试、未完成或不确定处。
