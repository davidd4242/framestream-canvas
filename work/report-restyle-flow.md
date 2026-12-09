# 画风迁移流程实现报告

在 `canvas-multiselect-agent-v2` 分支实现 F1–F6、B1、B2。构建产物为 [无限画布](../outputs/infinite-canvas.html)，SHA-256 校验通过。改动前已将涉及的现有文件备份至 [备份目录](backup-restyle-flow-2026-12-10/)。测试共发出 **0 次真实生图或重绘**。实验位图只在测试运行时从原位置读取。

## 任务和验证

| 任务 | 改动与交付 | 验证 | 未决项 |
| --- | --- | --- | --- |
| F1 节点、模板与恢复 | `work/graph.js`、`work/build.py`、`work/final-ui/ui.js`、`work/final-ui/styles.css`、`work/restyle-flow-ui.js`。选图建链、空模板、一步撤销、专用连线、步骤导航、草稿和已确认版本。 | 图内核测试通过，包含非法连线、重开与复制使用新流程 ID。 | Chrome 内的拖入与导航待复跑。 |
| F2 可见层 | `work/restyle-flow.js`、`work/runtime.js`、`work/restyle-flow-ui.js`。画笔、橡皮、边界吸附、轮廓、分区文件及透明层导入、冲突优先级、重组预览。自动分区单次确认。 | 阶段二 12 张透明层逐像素对应原图和灰度标签。验证排序、重叠和未知编号。 | Chrome 内的分区工具与自动分区替身待复跑。 |
| F3 比例与测量 | `work/restyle-warp.js`、`work/restyle-flow-ui.js`、`work/build.py`。关键点手校、锁定、缩放及键盘微调，分段正逆映射，原尺寸 Worker 导出。 | 阶段二复测为 **6.80 头身、70.88% 腿长**，两条马尾跨度从原图的 1035 px 收窄，像素标签与轮廓对齐。另测双脚锁定、遮挡缺点、折回和裁边。 | 三种宽度的编辑器待复跑。 |
| B1 本机平涂 | `outputs/restyle-flat.py`、`outputs/preview-canvas.py`、`work/verify-restyle-flat-backend.py`。`POST /restyle/flat` 校验网格和索引，输出 PNG、材质表和待查项。 | 确定性、近白褶边、指定方向三档色阶、镂空、受保护细饰件，阶段二 12 个部位和 HTTP 错误测试通过。 | 其他角色的自动材质建议仍需实图复核。 |
| F4 平涂与生图 | `work/graph.js`、`work/runtime.js`、`work/restyle-flow-ui.js`。取色、拆分合并、色阶、保护路径、同尺寸 PNG 导入、确认发布、风格槽与候选。 | Node 替身验证只发送已确认平涂、主风格、可选裁片及自定义尺寸，旧输入响应进入独立候选。 | 浏览器中同样的请求拦截待复跑。 |
| B2 重绘蒙版 | `outputs/preview-canvas.py`、`work/test-repaint-backend.py`。`POST /repaint/preview-mask` 与执行共用蒙版准备，支持原尺寸灰度权重。 | 原有局部移除、图层补画、透明和不透明底稿、EXIF 及 RGBA16 回归通过。预览调用模型替身 0 次。自动羽化与原样使用预览权重的输出一致，零权重区逐字节保持。 |  |
| F5 重绘、局部修整与取用 | `work/repaint.js`、`work/restyle-warp.js`、`work/graph.js`、`work/restyle-flow-ui.js`。标注／实际范围、候选比较、局部采纳、尾缘位移、局部缩放和复制、裙下修型、底稿与定稿引用。 | 阶段 B/C 位图和合成像素测试通过。覆盖头部与上身保护、指段 55% / 57% 缩放、旋转复制、尺寸、采纳范围与撤销。 | 衣褶、指根和簪尖的视觉衔接待浏览器逐图评审。 |
| F6 记账和整链 | `work/runtime.js`、`work/restyle-flow-ui.js`、`work/verify-ui-regressions.test.mjs`、`work/verify-restyle-flow-fixtures.test.mjs`。IndexedDB 预记、跨标签互斥、取消与中断状态，计数独立于图撤销。 | 独立账本测试覆盖同时提交、发送前取消、服务器预检拒绝、发送后中断、明确重试和新流程归零。浏览器替身用例涵盖 375、768、1440 宽度。 | 沙箱拒绝回环监听，三种宽度从拖入到定稿的浏览器验收均待复跑。 |

## 回归范围

- 针对画风迁移、识别、分段变形、实验夹具和图层的 Node 测试通过 **68 项**。使用临时副本摘出 `verify-canvas.test.mjs` 的离线部分后，**64 项通过**，3 项需要监听回环地址。
- 较广的非浏览器回归中有一项旧打光快照失败。原快照缺少此前已存在的 Agent 默认字段 `agentCanvas` 和 `agentOutput`。用改动前的备份复跑得到同一差异。
- `python3 -B work/test-repaint-backend.py` 与 `python3 -B work/verify-restyle-flat-backend.py` 均通过。
- 整套 Node 命令已尝试，回环监听报 `EPERM`。独立启动 headless Chrome 也在沙箱中退出。原版 `verify-keypoints.py` 在绑定回环地址时被拒绝，真实本机原生识别接口尚待复跑。

## 设计边界与已知问题

- 平涂按部位、颜色和人工保护区处理。实验脚本中的角色专用坐标未内置。阶段二脸饰、围裙红带、金属环、袜窗的具体造型需要按设计清单核对，必要时用保护路径或导入成品平涂。
- 双马尾可按分区标签或手标端点测量，两种口径在结果上有标注。缺眼、髋线遮挡、单脚不可辨时可手校，并可保留不可测状态和定稿备注。
- 局部变换按矩形范围与羽化控制。缺少可用的同网格底稿时，移动选区留出的像素由最近边缘补齐。裙下模式保持裙摆以上，允许移动脚底以达到腿长目标。发饰和袖褶的合成质量仍需目视确认。
- 灰度索引、轮廓和输入须同尺寸。透明层重叠时按手工调整后的顺序确认顶层优先。本地预览和编辑草稿随画布恢复，使用次数随当前预览来源的浏览器存储保留。

## 沙箱外复跑

在仓库根目录执行。用例使用测试替身，不需要启动或重启现有的 47658、47790 服务。

```sh
python3 work/build.py --ui-dir work/final-ui
node --test work/verify-*.test.mjs
node --test --test-name-pattern='画风迁移完整流程|画风迁移记账' work/verify-ui-regressions.test.mjs
python3 -B work/test-repaint-backend.py
python3 -B work/verify-keypoints.py
python3 -B work/verify-restyle-flat-backend.py
```

真实试跑建议先导入阶段二标签，应用实验比例并确认平涂。生成一张底稿后只选一处细节重绘，复核并标为定稿。此路径需要 **2 次**模型调用。只验底稿并定稿需要 **1 次**。采用自动分区再加 **1 次**。每次重试、多出一张候选或另外提交一处重绘，各增加 **1 次**。模板、手工分区、比例、平涂、蒙版预览、确定性修整、采纳和定稿均为 **0 次**。

## 返修

| 评审现象 | 根因与修法 |
| --- | --- |
| 375 像素，导入蒙版时访问空文件控件 | 选为底稿后，复核弹窗先插入按钮，再异步解码候选和绑定事件。过早点击「局部重绘」可能没触发切换，随后「画布宽度为 256」又被复核页自己的画布满足。流程编辑器在首帧和事件都就绪后才启用控件。测试同时等「局部重绘」标题、当前图像网格和可用的蒙版文件控件。分区和蒙版导入移到各自工具区首行，刷新编辑器时滚回顶部，375 像素用例验证两处文件控件在首屏可点击。 |
| 768 像素，等待确认可见层超时 | 标签导入先显示「已导入分区」，之后仍在编码并保存草稿。此时点确认会被尚未结束的导入拦下。成功提示改在编码和草稿更新完成后显示，期间禁用确认控件。测试等待导入成功且确认按钮可用，再验证卡片进入「已确认」。 |
| 1440 像素，等待确认按钮超时 | 原等待条件只查通用确认按钮，无法从日志识别具体阶段。代码中，选为底稿后的「标为定稿」可能先于事件绑定出现，蒙版导入也曾先更新模式值再完成草稿编码，期间会忽略预览或提交操作。复核共用编辑器就绪机制，蒙版成功提示移到草稿编码之后，导入及预览期间禁用提交。测试分别等待有明确标题的自动分区、生图、重绘和定稿确认弹窗。 |

回归用例还会等待页面真正打开或重载完成。原来的重载固定延时已改为等待新文档完成初始化。测试保留各阶段发布、请求次数、参考角色、原尺寸软蒙版和重载后恢复定稿的断言，沿用原超时。两个测试入口共享同一组 375、768、1440 像素用例，`verify-canvas.test.mjs` 导入 `verify-ui-regressions.test.mjs`。

返修前已备份源码、测试、报告及构建产物。返修版已重新打包并通过 SHA-256 校验。89 项离线 Node 测试、前端契约检查及平涂、重绘后端测试通过。真实生图和重绘调用均为 **0 次**。 [返修备份](backup-restyle-flow-fix-2026-12-10/) · [返修版画布](../outputs/infinite-canvas.html) · [校验值](../outputs/SHA256SUMS)

已用 HEAD 的 `graph.js` 单独复现旧打光草稿测试失败。Agent 节点规范化会补上值为 `true` 的 `agentCanvas` 和 `agentOutput`，早期快照缺少这两个字段。

当前沙箱无法监听回环地址，三宽度整链仍待沙箱外连续通过三轮。可在仓库根目录运行以下替身测试。

```sh
(
  set -e
  for round in 1 2 3; do
    node --test --test-name-pattern='画风迁移完整流程|画风迁移记账' work/verify-ui-regressions.test.mjs
    node --test --test-name-pattern='画风迁移完整流程' work/verify-canvas.test.mjs
  done
)
```
