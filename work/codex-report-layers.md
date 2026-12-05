# 人物立绘图层拆分内核报告

## 实现和验收

| 项目 | 实现位置 | 验证位置与覆盖内容 |
| --- | --- | --- |
| 图层计划 | `work/graph.js:42`、`work/graph.js:114` | `work/verify-layers.test.mjs:30` 覆盖人物立绘、主体加背景、自定义分隔符、2–12 层截断和末尾文字层。 |
| 图层组、连线和单层拖出 | `work/graph.js:428`、`work/graph.js:915`、`work/graph.js:931`、`work/graph.js:937`、`work/graph.js:946` | `work/verify-layers.test.mjs:48` 验证保留原图尺寸、自动连线、更新显隐、按顺序移动及生成同尺寸参考节点。 |
| 草稿和任务归一化 | `work/graph.js:128`、`work/graph.js:229`、`work/graph.js:751` | `work/verify-layers.test.mjs:80` 覆盖无效字段、重复 ID、无效图像、层数上限，以及读取草稿时清理已中断的单层运行状态。 |
| K8 快照、撤销及重做 | `work/graph.js:272` | `work/verify-layers.test.mjs:110` 验证按图层 ID 保留运行结果和错误，显隐与顺序可独立撤销。 |
| 复制粘贴 | `work/graph.js:667`、`work/graph.js:683`、`work/graph.js:692` | `work/verify-layers.test.mjs:137` 覆盖同时复制原图与图层组、单独复制图层组、图层数据独立性，以及进行中请求的状态清理。 |
| 透明 PNG 逐层生成 | `work/runtime.js:739`、`work/runtime.js:750` | `work/verify-layers.test.mjs:219` 用 mock fetch 走原有 `execute` 请求及响应解码路径，验证逐层提交、提示词、参考图、透明输出、错误隔离和尺寸重采样。`work/verify-layers.test.mjs:256`、`work/verify-layers.test.mjs:275`、`work/verify-layers.test.mjs:288` 验证请求中取消、无效输入和解码中取消。 |
| 图层合成和差异 | `work/runtime.js:803`、`work/runtime.js:812` | `work/verify-layers.test.mjs:311` 用假画布验证从底到顶绘制、跳过隐藏和空图层、对比尺寸，以及考虑透明度的差异计算。 |
| K1 草稿和恢复点 | `work/runtime.js:1216`、`work/runtime.js:1239`、`work/runtime.js:1396` | `work/verify-layers.test.mjs:372` 验证现有递归 image pack 将大图层存到 IndexedDB 的图片记录，刷新可恢复已提交的图层，也可在退出写入尚未提交时合并恢复点和已落盘的图层。 |
| 测试入口 | `work/verify-canvas.test.mjs:944` | 在原文件末尾追加图层测试 import。 |

## 接口约定

- `planLayers` 的 `count` 表示普通图层数。开启 OCR 时在末尾追加「文字」，总数最多 12。达到上限时为文字层留一个位置。预设使用固定清单，自定义才从说明分词，缺少的层名按序补齐。原始说明也会传入生图提示词。
- `addLayerGroup` 支持直接传入图层名单。需要持久化预设、说明和 OCR 元数据时，传入 `{ preset, count, instruction, ocr }`，也可以用该对象的 `layers` 字段指定已经计算好的名单。
- `layerDiff` 把原图和合成图缩到同尺寸，长边最多 128 像素，返回预乘 RGB 与 Alpha 的归一化平均绝对差。尺寸对齐是整画布重采样，部位的位置仍取决于模型输出。

## 测试结果与验证限制

- `node --test work/verify-layers.test.mjs work/verify-kernel-tapnow.test.mjs` 通过 19 项。
- 用内存中的测试入口补跑现有画布离线用例，连同内核和图层共 46 项通过，跳过 3 项依赖回环端口的测试。沙箱绑定 `127.0.0.1` 返回 `EPERM`，因此完整画布回归、浏览器 UI 和需要 Chrome 调试端口的 PSD 回归未运行。
- Node 测试注入浏览器图片解码和画布替身，分别覆盖 `OffscreenCanvas` 编码和 DOM canvas 分支的调用参数。浏览器实际像素渲染和真实模型的分层质量尚未验证。本次测试的生成请求全部由 mock fetch 响应。
- 退出恢复点的内联上限沿用现有的 3 MiB。超限的新图层依赖 IndexedDB 完成提交，已提交的大图层仍可通过 image pack 恢复。
