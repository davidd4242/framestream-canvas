已实现迁移方案第六节的内核接口。逐项改动、文件行号和验收结果已写入 [内核交付报告](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/codex-report-tapnow-kernel.md)。

- **画布数据**支持节点标记、文本颜色和生成数量。复制粘贴保留图片与内部连线，校验通过后才写回画布。参考图按连线顺序返回。[节点与任务字段](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/graph.js:160) · [复制粘贴](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/graph.js:602) · [参考角色](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/graph.js:425)
- **生成与存储**支持按顺序生成 1–4 张、单张失败后继续和取消队列。素材库使用独立 IndexedDB，生成历史保留最近 50 条。[多张生成](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/runtime.js:673) · [素材库](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/runtime.js:950) · [生成历史](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/runtime.js:1002)
- **Agent 对话**已接入客户端和 `/agent-chat` 路由，包含输入校验、输出 schema、三类建议动作过滤和超时处理。[客户端](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/work/runtime.js:333) · [服务端](/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer/outputs/preview-canvas.py:1917)

**验收**：新增的 8 项 Node 和 7 项 Python 测试全部通过。使用临时内存 HTTP 层跑通了 39 项 Node 检查，其中包含这 8 项新增用例。原样完整验收仍受环境阻塞：回环监听返回 `EPERM`，PSD 的 Chrome 用例也未生成 `DevToolsActivePort`，因此浏览器回归仍待验证。

测试全程使用模拟请求和子进程。前端文件与构建产物未改动。