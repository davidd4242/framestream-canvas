# TapNow 风格前端改造报告

## 结果
- 构建：`python3 work/build.py --ui-dir work/final-ui` 成功。
- 测试：`node --test work/verify-canvas.test.mjs work/verify-psd.test.mjs work/verify-ui-regressions.test.mjs` 共 79 项，全部通过。当前内核已含 `generateVariants`、`agentChat`、`library`、`history`、`referencesOf`，新旧内核两种路径都做了存在性判断。
- 全程未调用真实生成或真实 Agent，e2e 只用测试内置的本地 mock（含 `/agent-chat`）。未触碰用户 Chrome，未打开 app.tapnow.ai。

## 改动位置（只改了允许的四个文件）
- `work/final-ui/shell.html`：整体重写。顶栏、左 dock、`#side-panel`、底部工具带与小地图、`#prompt-bar`、`#agent-panel`、`#mode-banner`。已移除检查器、选择/平移工具、底部提示条。
- `work/final-ui/styles.css`：整体重写，深色 TapNow 配色。dock 104，side-panel 112，toolbelt 144，node-card 171；1099px 与 720px 两档响应式。
- `work/final-ui/ui.js`（行号为当前文件）：
  - 节点浮动工具栏 553，上传浮层 576，节点渲染 773
  - 摄影机控制 983/994，参数弹层 1003，提示词栏 1045/1076，定位 1093
  - 参考选择模式与横幅 1112/1128/1137/1146
  - 端口 ⊕ 菜单 1248，节点右键 1319，画布右键 1344
  - 批量生成确认 1915，生成 1946，取消 2053
  - 复制/粘贴节点 2174/2185
  - 素材库/历史/模板面板 2761/2831
  - Agent 面板 2862，调用 2916，发送 2926，应用动作 2952（走 step，可撤销，不触发生成）
  - 响应式重排 2985，指针与连线 3335/3459，启动 3780
- `work/verify-ui-regressions.test.mjs`：选择器迁移（`#details` 改为 `#prompt-body`，生成按钮在 `#prompt-bar`）；mock 新增 `/agent-chat`；U1/U2/U3 改为 TapNow 布局测试；K4、F4、F5、F9 重写或调整；新增 E1 到 E5（369、720、744、774、795、827 行起）。

## 新增测试
- E1：右侧 ⊕ 选"图片生成"创建已连线节点，提示词栏出现 1 个参考缩略图，× 可断开。
- E2：参考选择模式，点节点新增 1 条连线，Esc 退出。
- E3：2× 生成，确认前不发请求，确认后恰好 2 个结果节点、2 次 mock 请求。
- E4：Agent 面板发消息，返回动作卡，点"应用"创建文字节点，不触发生成，Cmd+Z 撤销。
- E5：节点右键标 OK 与撤销，画布右键新建文字，模板与素材库面板开关。

## 截图（`work/tapnow-ui-shots/`）
- `desktop-1440x900.png`、`desktop-1440x900-agent.png`、`desktop-1440x900-params.png`
- `tablet-768x1024.png`、`phone-375x812.png`
- 与 TapNow 对照：顶栏、dock、248 方卡、680 宽 #171717 提示词栏、底部工具带基本一致。

## 未完成与差异
- 空的参考节点不显示提示词栏，空图片节点即"图片生成"节点。
- 参考计数只算带角色的图片参考；文字节点连入生成节点属于提示词输入，计数不变。
- `mark`/`color`/`variants` 作为节点属性直接保存，旧内核重载可能丢失。
- Agent 与批量生成保留旧内核回退（直连 127.0.0.1 的 `/agent-chat`、本地循环），内核已就绪时走 `R.*`。
- Agent 面板默认收起，状态存 localStorage。"新建画布"为清空（可撤销），没有多画布切换。
- 无视频/音频/3D、评论模式、分组。比例仅内核的 7 种。图片按 contain 显示在方卡内。
- 小瑕疵：连线标签与 ⊕ 端口在短连线上相邻；空生成节点上方的"上传"浮层与 TapNow 位置相近但未做像素级比对。
