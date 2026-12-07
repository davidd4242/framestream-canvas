# 人偶换成用户 STL：烘焙 SDF 体积方案（2026-12-07）

用户要求：用 `/Volumes/A/已成年偶像.stl` 作为打光预览的人偶。
文件事实：二进制 STL，116,438 三角面，5.8 MB，单位未知；包围盒 X 90.2–165.8（宽 75.6）、Y 111.2–146.9（深 35.8）、Z 0–154（高，Z 向上）。

## 方案
现有渲染器是 SDF 光线步进（GPU 着色器 + CPU 回退，含软阴影/AO/两种着色）。不改渲染管线，只把「程序化人偶的 SDF」换成「从烘焙体积采样的 SDF」。
- 离线脚本把 STL 烘焙成低分辨率有符号距离体积（`work/bake-mannequin.py`，后端侧，由 Codex 写）。
- 前端渲染器读取该体积，GPU 侧用 2D 图集纹理（WebGL1 无 3D 纹理）做三线性采样，CPU 侧直接数组采样。
- **STL 是用户的素材，不进公开仓库**：烘焙产物放 `outputs/mannequin/relight-mannequin.bin`（已 .gitignore），由预览服务 `GET /relight-mannequin.bin` 提供；文件不存在或加载失败时回退到现有程序化人偶（行为不变）。不得把体积数据内嵌到 `outputs/infinite-canvas.html`。

## 体积二进制格式（小端）
```
offset size  field
0      4     magic  "MSDF"
4      2     version = 1
6      2     nx
8      2     ny
10     2     nz
12     2     reserved = 0
14     4     float32 voxel（体素边长，模型单位）
18     4     float32 dmax（距离量化上限，模型单位）
22     12    float32 min[3]（体积原点，模型单位，x,y,z）
34     ...   uint8 data，顺序 [z][y][x]（x 变化最快）
```
- 距离编码：`d = (byte - 128) / 127 * dmax`，byte 128 = 表面，< 128 在内部，> 128 在外部（外正内负）。体积边缘外一圈 ≥ dmax 的空白边距。
- 模型坐标系（烘焙时重定向与归一化）：**Y 向上、人物正面朝 +Z（朝向观者）、X 向右**（与渲染器现有一致）；脚底 y=0；总高度归一化为 7.5（以头高=1 为单位，与现有人偶同尺度）；x 方向以身体中线为 0、z 方向以身体厚度中心为 0。STL 的 Z-up 需要转成 Y-up；正面朝向用 `--front` 参数选择（`+y` 或 `-y`，STL 的 Y 轴哪一边是脸），默认先猜，最终由渲染截图确认。
- 分辨率目标：高度方向 ≥ 256 体素（体素约 0.03 头高），总体素数 ≤ 4M；压缩前文件 ≤ 4 MB；服务端可带 gzip。

## 验收线索
- 烘焙脚本：`python3 work/bake-mannequin.py <stl> --out outputs/mannequin/relight-mannequin.bin [--front -y] [--height-voxels 256]`，打印包围盒、体素数、耗时、距离误差抽样（表面处平均绝对误差 < 0.5 体素）。
- 头部、手臂、手、腿的体积不应出现「网格被抹平」：用若干正交切片图导出 PNG 供目视（`--debug-slices work/shots-relight/mannequin-slices.png`）。
- 路由：`GET /relight-mannequin.bin` 无文件 404（前端回退）、有文件 200 + `application/octet-stream` + `Cache-Control: no-cache`；沿用既有 Host 校验。
