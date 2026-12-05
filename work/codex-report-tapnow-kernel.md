# TapNow 式改版内核交付报告

按迁移方案第六节实现了节点数据、复制粘贴、参考角色、多张生成、素材库、生成历史和 Agent 对话接口。验收使用本地模拟数据，未启动预览服务，也未调用真实生图或 Agent。

## 实现位置

| 功能 | 文件与行号 | 行为 |
| --- | --- | --- |
| 节点与任务字段 | `work/graph.js:160`、`work/graph.js:203`、`work/graph.js:216`、`work/graph.js:287`、`work/graph.js:762` | 新旧草稿、节点快照和撤销恢复支持 `mark`、`color`、`variants`。无效标记和颜色归为 `null`，无效数量归为 1。生成任务带上 `variants`。 |
| 复制与粘贴 | `work/graph.js:602`、`work/graph.js:611` | 剪贴对象保留图片 data URL 和选区内部连线。粘贴用新节点和连线 ID，以选区左上角对齐目标位置。重名时更新选区内部的提示词引用。节点及连线全部验证通过后才写回画布。 |
| 参考角色 | `work/graph.js:425`、`work/graph.js:444` | `setReferenceRole` 校验四种角色，返回角色是否变化。`referencesOf` 按连线顺序返回边 ID、来源节点和角色。 |
| 多张生成 | `work/runtime.js:673` | `generateVariants` 顺序复用 `execute`，`onEach` 的下标从 0 开始，逐张交付结果或错误。单张失败后继续，可取消当前请求并停止队列。 |
| 素材库 | `work/runtime.js:889`、`work/runtime.js:921`、`work/runtime.js:950` | `canvas-library` 独立于草稿库。支持查询、新增、删除、改名、移动和读取，固定五类，接受 data URL 或 Blob。单张上限沿用画布素材导入的 128 MiB。 |
| 生成历史 | `work/runtime.js:1002` | 在素材库数据库的独立存储中按 `createdAt` 倒序读取，写入与淘汰同一事务，保留最近 50 条。当前接口按预览来源持久化，没有画布 ID 参数。 |
| Agent 对话客户端 | `work/runtime.js:333` | 通过本机 `POST /agent-chat` 请求，沿用超时与取消机制。校验响应并只交付三类建议动作。 |
| Agent 对话后端 | `outputs/preview-canvas.py:1675`、`outputs/preview-canvas.py:1917`、`outputs/preview-canvas.py:1974`、`outputs/preview-canvas.py:2011`、`outputs/preview-canvas.py:2076`、`outputs/preview-canvas.py:2502`、`outputs/preview-canvas.py:3034` | 与 `/run-agent` 同级注册。最多 40 条消息和 16 张参考图，消息及画布上下文合计沿用 24 万字符上限。复用只读 Codex 调用，使用 `--output-schema`，超时终止子进程组，过滤非法动作。返回的创建生图节点动作仅供前端展示和应用。 |

## 测试结果

- `work/verify-kernel-tapnow.test.mjs:42` 新增 8 个 Node 用例，覆盖节点字段、复制粘贴的原子性、参考角色、多张生成的失败隔离及取消、假 IndexedDB 素材库与历史，以及 Agent 客户端。全部通过。`work/verify-canvas.test.mjs:943` 只追加测试导入。
- `work/verify-agent-chat.py:96` 新增 7 个 Python `unittest` 用例，覆盖输入上限、路由与来源检查、输出 schema、动作过滤、无效响应、超时清理和旧 `/run-agent` 响应。Codex 子进程全程使用 mock。运行 `python3 work/verify-agent-chat.py` 全部通过。
- 使用临时内存 HTTP 层执行 30 个现有画布 Node 用例、8 个新增内核用例和 PSD 的 Node 用例，39 项通过。PSD 部分验证了 6 个有效文件并拒绝 26 个无效文件。现有测试源码未作删改。

## 待验证

- 原样运行 `node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs` 未能完成。本机沙箱拒绝监听 `127.0.0.1`，返回 `EPERM`，画布浏览器测试卡在启动钩子。PSD 的 Chrome 流程未生成 `DevToolsActivePort`。因此浏览器回归、真实回环传输和 Chrome 下的 PSD 验收均未验证，本轮没有得到前端 DOM 断言结果。
- 素材库和历史使用内存 IndexedDB 替身验证。剪贴 JSON 保留嵌入图片与已提取的文档文字，原始视频或文档的 Blob 依旧由草稿存储。前端文件和构建产物未改动。
