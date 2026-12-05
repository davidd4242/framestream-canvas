# 帧流 · UI / 交互 / Bug 优化方案（2026-12-05）

来源：浏览器实测（1440 / 768 / 375 宽）+ 前端代码只读审计。行号指 `work/final-ui/ui.js`，另注明者除外。
构建：`python3 work/build.py --ui-dir work/final-ui`；测试：项目根目录 `node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs`。

## P0 数据与稳定性（Codex，内核）

| # | 问题 | 位置 | 验收 |
|---|---|---|---|
| K1 | 生成/重绘/导入成功后只排 60s 定时保存；关页 IndexedDB 异步写不保证完成；localStorage 恢复点在图片变化时跳过；无 visibilitychange。实测：生成成功→刷新→变"生成失败" | ui.js:122-124,1538,2009；runtime.js:813 | 成功结果立即落盘；编辑改为 ~1.5s 防抖；`visibilitychange→hidden` 保存；新增测试：生成后立即 reload 结果仍在 |
| K2 | 保存状态文案不真实：恢复后无条件写"已保存到本机"；纯点击也 persist | ui.js:2357,2153 | 只在真正写入成功后显示已保存；无变化的点击不 persist |
| K3 | 拖动中按 Delete → TypeError，drag 卡死，画布失效 | 1993-1995,2076-2079,2132-2139 | movePointer 节点缺失即结束；endPointer try/finally 清 drag |
| K4 | 删节点不关弹出菜单，菜单项报 "Cannot set properties of undefined" | 1542-1560,1716,1740,1747 | removeNode 关菜单；每个 action 先判空 |
| K5 | 生图请求无超时、无取消 | runtime.js:586；ui.js:1516-1524 | AbortSignal 超时（可配，默认 180s）+ 结果节点"取消"按钮 |
| K6 | 离线模式双击生成建两个结果节点 | 1507-1514 | 与在线路径共用 in-flight 防重 |
| K7 | 自定义宽高无上限；草稿 job 结构不校验 | graph.js dimensions / addNode | 前端同服务端 8192 / 32MP 限制；损坏 job 规范化为空 |
| K8 | 撤销/重做缺失 | 新增 | graph 快照栈（上限 50），Cmd/Ctrl+Z、Shift+Cmd+Z；拖动/删除/连线/改参各算一步；测试覆盖 |

## P1 交互逻辑（Claude，前端）

| # | 问题 | 方案 |
|---|---|---|
| F1 | 视图按绝对像素恢复，换屏/转屏节点出屏 | 保存视口尺寸 + 中心世界坐标；恢复时换算，不相交则 fit；scale 夹 0.08–4；resize 保持中心点 |
| F2 | 焦点在任意按钮时 Backspace/Delete 删节点 | 只在焦点为画布/body/节点卡片时删除；运行中的节点删除前确认 |
| F3 | 中文输入法：Enter 确认候选会选中 @ 项，Esc 取消候选会关检查器 | keydown 开头跳过 isComposing / keyCode 229 |
| F4 | Dialog 内 Esc 顺带关检查器；Esc 不能取消拖动/平移 | dialog.open 优先返回；Esc 回滚 drag.initial |
| F5 | 触屏：点空白不能取消选中；点画布内按钮被平移截走；无双指缩放 | 小位移视为点击；平移排除按钮；双指 pinch 调 zoomAt |
| F6 | 检查器重建打断输入（IME、撤销历史丢失） | 局部更新状态/按钮，不重建聚焦中的 textarea |
| F7 | 输入框内粘贴被当成导入素材 | 焦点在输入框且有 text/plain 时不拦截 |
| F8 | 优化提示词结果静默丢弃 | 提示"内容已改动，是否替换"，给替换/放弃 |
| F9 | 弹出菜单不限高、平移/resize 后脱锚 | max-height + overflow；平移/resize 关闭 |
| F10 | 手机 fit 未扣除底部检查器 | fit 计算可见区域时减去面板高度 |
| F11 | "生成"直接调用真实生图模型、无确认（含演示画布） | 演示画布首次生成弹确认；按钮旁显示模式（本机/端点/离线） |

## P2 UI 视觉（Claude，前端）

| # | 问题 | 方案 |
|---|---|---|
| U1 | 参数浮层与节点内控件重复（比例/2K/格式/处理/优化/生成两份），且浮层盖住画布节点 | 节点卡片只保留摘要 + 生成；完整参数只在右侧检查器（宽屏常驻侧栏、窄屏抽屉），不再浮在画布上 |
| U2 | 字号 9.5–11px 过多、次级文字对比度低 | 正文最小 12px、标签最小 11px；次级文字对比度 ≥ 4.5:1 |
| U3 | 只有 720px 一个断点 | 增加 ≤1100（检查器改抽屉）、≤720（手机）两档 |
| U4 | 保存状态点 / 文案 | 三态：已保存（绿）/ 保存中 / 保存失败（红，可点重试） |
| U5 | 无障碍 | 菜单 role=menu + 焦点进入与 Tab 循环；端口支持 Enter 发起连线 |
| U6 | 结果节点失败态 | 显示具体错误摘要 + 重试 + 取消 |

## 分派与顺序

1. Codex（high）：K1–K8，附回归测试；不改 UI 结构。
2. Claude（Sonnet，medium）：F1–F11、U1–U6，基于 K 系列完成后的代码。
3. Claude（high）评审；浏览器在 1440 / 768 / 375 三档回归：选素材 → 连线 → 生成（用本地 mock 端点，不调真实模型）→ 刷新 → 结果仍在。
