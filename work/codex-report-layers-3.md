# 第三轮图层拆分内核报告

## 实现与验收

| 项目 | 实现位置 | 验证 |
| --- | --- | --- |
| 分区提示词 | `work/runtime.js:941`、`work/runtime.js:1021` | `work/verify-layers.test.mjs:522` 验证人物预设 12 项各有独立定义。脸含可见皮肤和耳，手臂从肩到手指，身体覆盖裸露躯干及两条腿，衣服含袜鞋。整张图要求纯白留底、纯平涂、无描边和阴影，并保持原画布和构图。 |
| 图例色板 | `work/graph.js:46`、`work/graph.js:172`、`work/runtime.js:1110` | `work/verify-layers.test.mjs:549` 验证新建组采用默认 12 色。候选取步长为 17 的 sRGB 网格，过滤与参考色距离低于 25 的颜色，再按 CIEDE2000 逐色最大化最小距离并迭代替换。色板两两最小 ΔE 为 26.59，与白底、黑底及代表性肤发色的最小 ΔE 为 25.06。 |
| 分区解码与连通域 | `work/runtime.js:1206`、`work/runtime.js:1230`、`work/runtime.js:1254`、`work/runtime.js:1289` | `work/verify-layers.test.mjs:574` 保留旧黑底、带噪声和平移缩放的逐像素回归。 `work/verify-layers.test.mjs:605` 验证白底、外缘多数票回填、阈值下的碎块清理，以及比超像素更细的五官仍能保留。 |
| 手动触发脸部复识别 | `work/runtime.js:1329`、`work/runtime.js:1370`、`work/runtime.js:1398` | `work/verify-layers.test.mjs:683` 用 mock 验证整图流程累计仅一次调用，传入确认后才增加一次。另验证裁片实际坐标、白色补边、五官映回、衣服保护、无脸部像素和已取消的请求。 |
| 部位锚点 | `work/runtime.js:1418`、`work/runtime.js:1518` | `work/verify-layers.test.mjs:641` 用穷举距离核对 C 形区域的结果，覆盖较小的深宽孤岛、单像素部位、空部位和贴边区域。 |
| 免补画建议 | `work/runtime.js:1584` | `work/verify-layers.test.mjs:670` 验证两个严格面积阈值及等于阈值的行为，覆盖按名称直接建议免补画、空填补区与蒙版尺寸不符。 |

## 接口约定

- `R.decodePartMap(dataUrl, source, parts, { minComponentArea })` 返回原尺寸的标签数组，保留 `segments`。解码在 Lab 中选择最近色，白底和旧黑底映射为 0。细五官保留对齐后像素，大部位继续吸附到超像素。四连通碎块按外缘相邻像素最多的标签回填，平票取较小标签编号。大部位默认阈值为原图像素数的 0.001%，细五官为 0.0001%，向上取整后限制在 2 至 32 像素。传 0 可禁用清理。已有草稿中的有效显式部位颜色优先沿用。
- `await R.requestFacePartMap(endpoint, { source, parts, labelMap, confirmed: true }, { signal })` 返回可直接传给 `R.encodeLabelMap` 的原尺寸标签数组。`labelMap` 可传已解码数组或灰度 PNG data URL。内核使用第一遍脸和五官的并集外接框，四周扩展长边的 25%，贴原图边界裁切，再等比放大到默认 1024×1024 的白底画布。合并只采用裁片内识别到的脸与五官，可纠正误标为前发、后发或未认领的像素。第二遍省略的细五官在脸色覆盖时保留。缺少确认或第一遍没有脸和五官像素时，请求在提交前返回错误。
- `R.partAnchors(labelMap, parts)` 按部位顺序返回 `{ partId, index, x, y, area, bbox }` 或 `null`。锚点取最大四连通域内欧氏距离变换的最大值，坐标是原图从零开始的整数像素。 `area` 和 `bbox: { x, y, width, height }` 统计该标签的全部可见像素。
- `R.suggestNoFill(labelMap, parts, fillMasks)` 接收已解码的标签及按部位 ID 索引的填补区 `Uint8Array`，返回建议免补画的 ID。填补区面积低于该部位可见面积的 3%，或低于原图面积的 0.05%，即建议免补画。眼、瞳、眉、嘴、前发和配饰类直接推荐，空填补区也推荐。前端可覆盖建议。

## 测试与未决事项

- `node --test work/verify-layers.test.mjs work/verify-kernel-tapnow.test.mjs` 通过 36 项。临时构建独立 HTML 后补跑现有画布离线回归，合计通过 63 项，跳过 3 项需要回环 HTTP 的测试。
- `python3 work/verify-layers-align.py` 通过 3 项，`python3 work/verify-agent-chat.py` 通过 7 项。前端静态契约验证通过。PSD 的 Node 像素验证通过 6 个有效样本和 26 个无效输入检查。
- 沙箱拒绝绑定 `127.0.0.1`，返回 `EPERM`。依赖本机 HTTP 或 Chrome 调试端口的 UI、后台路由和 PSD 浏览器回归待补跑。真实生图、真实局部重绘调用均为 **0 次**。
- 前端复识别按钮、引线和默认免补画勾选待接入上述接口。若第一遍完全没有脸或五官标签，需先手工标出脸部种子区域。本轮的合成测试验证了像素和请求逻辑，1344×1776 恶魔女孩的实际识别提升及补画层数仍待经授权的模型实测。
