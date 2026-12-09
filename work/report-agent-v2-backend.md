# Agent 后端改版交付

## 改动

- `/run-agent` 接收可选 `canvas`，原样传入 Codex 上下文。提示词说明 `linked: true`、附件编号与 `画布：` 缩略图的含义。接口继续返回 `{"text":"…"}`。
- `/agent-chat` 接收画布的全部九种节点，加入连线、布局和节点参数。保留对旧侧栏已发送的 `lighting` 打光摘要的兼容。
- 侧栏输出扩充为 16 种动作。后端按顺序校验字段、节点编号和临时编号，丢弃无效动作，去除 `null` 字段，返回最先通过校验的 40 条。
- 后端修改前已备份到 `work/backup-agent-v2-2026-12-09/preview-canvas.py`。本次代码改动仅涉及 `outputs/preview-canvas.py` 和 `work/verify-agent-chat.py`。

## 请求与响应结构

| 接口 | 画布字段 | 校验及返回 |
|---|---|---|
| `POST /run-agent` | `canvas` 可省略。传入时必须包含 `self`、`nodes`、`edges`。节点含 `id`、`type`、`name`，可带 `prompt`、`text`、布尔值 `linked`。 | 节点上限 120，连线上限 400。画布与指令、连接文字共用 240,000 字符预算。参考图上限 16，角色为 `Agent 参考图`。超限 413，结构错误 400，均使用中文提示。返回 `{text}`。 |
| `POST /agent-chat` | `canvas` 含 `selected`、`nodes`，可带 `edges`。节点可带 `prompt`、`text`、`x`、`y`、`w`、`h`、`ratio`、`resolution`、`count`、`status`、`lighting`。 | 几何字段为有限数，`count` 为整数，`ratio`、`resolution`、`status` 为字符串。消息和画布等共用 240,000 字符预算。参考图上限 16，每张包含 `name` 和 `dataUrl`。返回 `{text, actions}`。 |

两条路由的 `edges` 条目均为 `{source, target, role}`，三个值都是字符串。两条路由支持 `reference`、`generate`、`result`、`text`、`vision`、`agent`、`layers`、`relight`、`restyle`。

Codex 输出 schema 的根对象和各动作分支均使用 `additionalProperties: false`，字段全部列入 `required`。动作分支通过 `anyOf` 和固定的 `type` 区分。

| `type` | 字段（除 `type`） |
|---|---|
| `create-text` | `ref, name, text, x, y` |
| `create-generate` | `ref, name, prompt, ratio, resolution, referenceIds, x, y` |
| `create-agent` | `ref, name, instruction, x, y` |
| `create-restyle` | `ref, name, x, y` |
| `connect` | `sourceId, targetId, role` |
| `disconnect` | `sourceId, targetId` |
| `set-prompt` | `nodeId, prompt` |
| `set-params` | `nodeId, ratio, resolution, count` |
| `set-text` | `nodeId, text` |
| `move` | `nodeId, x, y` |
| `arrange` | `nodeIds, mode` |
| `focus`、`delete`、`run-generate`、`run-vision`、`run-agent` | `nodeId` |

- `ref`、`x`、`y`、`ratio`、`resolution`、`referenceIds`、`role`、`count` 可为 `null`。发给前端时会省略这些空值。
- `ref` 形如 `$1`，每轮唯一。所有节点编号字段及编号数组都只能引用请求节点列表内的 ID，或本轮前面已通过校验的建节点动作声明的 `ref`。
- 动作中的 `count` 为 1–8 的整数，`x` 和 `y` 必须有限且绝对值不超过 1,000,000。`arrange` 至少接收两个节点编号，`mode` 可取 `left`、`top`、`row`、`column`。
- 动作中的 `ratio` 可取 `1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`21:9`、`custom`，`resolution` 可取 `1K`、`2K`、`4K`、`8K`、`16K`。

## 测试

| 命令 | 结果 |
|---|---|
| `python3 -B work/verify-agent-chat.py -v` | 14 项通过，Codex 调用全部模拟。覆盖两条路由、九种节点、输入上限、严格 schema、全部 16 种动作的正反例、临时编号顺序和 40 条截断。 |
| `python3 -B work/verify-art-coach-backend.py` | 10 项通过。 |
| `python3 -B work/verify-describe-image.py` | 13 项通过。 |
| `python3 -B work/verify-layers-align.py` | 3 项通过。 |
| `python3 -B work/verify-relight-backend.py` | 10 项通过。 |
| `python3 -B work/verify-svg-background.py` | 通过。 |
| `python3 -B work/verify-upscale-backend.py` | 12 项通过。 |
| `python3 -B work/verify-generation-backend.py` | 绑定回环地址时被沙箱拒绝。备份版本复现。 |
| `python3 -B work/verify-keypoints.py` | 同样的回环绑定错误。备份版本复现。 |
| `python3 -B work/verify-transparency-route.py` | 同样的回环绑定错误。备份版本复现。 |
| `python3 -B work/verify-update-api.py` | 同样的回环绑定错误。备份版本复现。 |
| `python3 -B work/verify-denoise-backend.py` | 首个透明 PNG 降噪用例返回 502。备份版本复现。 |
| `git diff --check` | 通过。 |

基线复测在同一环境从备份加载后端源码，并保留原脚本路径，使缓存、依赖查找与测试数据解析方式一致。

## 真实冒烟

启动命令为 `python3 -B outputs/preview-canvas.py --port 47659 --serve`。临时服务在绑定 `127.0.0.1:47659` 时因 `PermissionError: [Errno 1] Operation not permitted` 退出。预定的 `curl` POST 未发出，实际 Codex 调用次数为 0，无 HTTP 响应。47658 服务未重启。

预定请求 `POST http://127.0.0.1:47659/agent-chat`，请求头为 `Content-Type: application/json` 和 `Origin: http://127.0.0.1:47659`。

```json
{
  "model": "gpt-6.2-sol",
  "effort": "low",
  "messages": [{"role": "user", "text": "请创建一张名为便签的文本节点，内容为你好。"}],
  "canvas": {
    "selected": [],
    "nodes": [{"id": "light", "type": "relight", "name": "打光", "x": 0, "y": 0, "w": 280, "h": 260}],
    "edges": []
  }
}
```

## 前端接入

- `/run-agent` 按发送顺序编号图片。把已连线图片放前面，画布缩略图排在后面，缩略图名称使用 `画布：节点名`。`canvas` 一旦传入，空连线使用 `edges: []`。
- 按返回顺序应用动作，创建节点后记录 `ref` 到实际 ID 的映射，再解析后续连线、节点编号数组和运行目标。可选字段可能缺省，坐标 `0` 是有效值。
- 应用动作前按当前图状态检查目标节点、连线兼容性和节点类型。`delete`、`run-generate`、`run-vision`、`run-agent` 由前端确认后执行。
- 侧栏动作以接口表为准，选中并移动视角使用 `focus`。
