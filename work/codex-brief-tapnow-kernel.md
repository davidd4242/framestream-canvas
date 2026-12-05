# Codex 内核任务：TapNow 式改版的数据层与接口

工作目录：`/Users/daviday/Documents/Codex/2026-12-05/tapnow-1-computer-use-chrome-computer`（不是 git 仓库；改前备份已在 `work/backup-tapnow-ui-2026-12-05/`）。

## 先读
- `work/tapnow-ui-migration.md` 第五、六节：已定决定和接口约定，**按第六节逐条实现**。
- 现有代码：`work/graph.js`、`work/runtime.js`、`outputs/preview-canvas.py`（/run-agent 的实现方式是模板）。

## 只能改这些文件
- `work/graph.js`、`work/runtime.js`、`outputs/preview-canvas.py`
- `work/verify-canvas.test.mjs`（追加测试，不删已有测试）
- 可新建 `work/verify-kernel-tapnow.test.mjs`，并在 `verify-canvas.test.mjs` 末尾 import 它
- 不得修改 `work/final-ui/*`、`work/verify-ui-regressions.test.mjs`、`work/styles.css`、`work/shell.html`、`work/ui.js`（前端在并行改这些）

## 硬性约束
- **绝对不要调用真实生图或真实 Agent**：不要启动 preview-canvas.py 并 POST /generate、/repaint、/optimize-prompt、/run-agent、/agent-chat（会走付费模型）。/agent-chat 的测试用 Python 单测里 mock 掉 Codex 子进程（例如 monkeypatch `run_canvas_agent` 同类函数或 subprocess），或只测输入校验与 action 过滤函数。
- 不改变已有导出函数的行为；已有 36 个测试必须继续通过。
- 所有用户可见错误为中文。

## 要做的
1. graph.js：`mark`/`color`/`variants` 字段（归一化、快照、恢复、addNode 默认值）；`copyNodes`、`pasteNodes`、`setReferenceRole`、`referencesOf`；导出到 CanvasGraph。
2. runtime.js：`generateVariants`；`library`（list/add/remove/rename/move/get，库名 `canvas-library`，分类固定）；`history`（list/add，上限 50）；`agentChat` 客户端（POST /agent-chat，沿用 postLocalText 与超时/abort 方式，校验返回结构，只放行三种 action）。
3. preview-canvas.py：`POST /agent-chat`（输入校验、Codex 调用带 --output-schema、action 白名单过滤、超时），路由注册与 /run-agent 同级。
4. 测试：上述每个新函数至少一个单测（library/history 用 fake-indexeddb 风格的内存假 IndexedDB，参考 verify-canvas.test.mjs 里 K1 测试的假实现）；Python 部分写 `work/verify-agent-chat.py`，用 unittest，mock 掉子进程。

## 验收
- `node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs` 全部通过（注意：前端可能在并行修改 final-ui，若 verify-ui-regressions 因前端 DOM 改动失败，记录下来但不要去改前端文件）。
- `python3 work/verify-agent-chat.py` 通过。
- 最后输出中文报告：每项改动 文件:行号、新增测试、未完成或不确定之处。同时把报告写到 `work/codex-report-tapnow-kernel.md`。
