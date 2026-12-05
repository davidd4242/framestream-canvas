人物立绘图层拆分内核已完成，支持逐层生成透明 PNG、尺寸对齐、图层合成与差异比对、单层拖出，以及撤销和草稿恢复。开启 OCR 时会在末尾追加「文字」层，总数最多 12 层。

指定测试 **19 项全部通过**。补跑离线画布回归后共 **46 项通过**。沙箱拒绝绑定本地端口，完整画布和 PSD 浏览器回归未运行。生图请求全部由 mock 响应，实际分层质量尚未验证。

[中文验收报告，含实现与测试行号](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/codex-report-layers.md)