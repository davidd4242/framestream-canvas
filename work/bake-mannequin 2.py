#!/usr/bin/env python3
"""Bake a binary Z-up STL to an MSDF v1 volume using a local C++17 compiler."""

import argparse
from array import array
from collections import Counter
import math
import os
from pathlib import Path
import random
import shutil
import struct
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from time import monotonic
import zlib


HEADER = struct.Struct("<4s5H5f")
FACET = struct.Struct("<12fH")
MODEL_HEIGHT = 7.5
PADDING = 8
MAX_VOXELS = 4_000_000 - HEADER.size
SLICE_FRACTIONS = (
    (0.20, 0.35, 0.50, 0.62, 0.76),  # fixed Z, viewed from the front
    (0.15, 0.34, 0.50, 0.66, 0.85),  # fixed X, viewed from the right
    (0.10, 0.28, 0.47, 0.67, 0.88),  # fixed Y, viewed from above
)


def cross(a, b, c):
    u = tuple(b[i] - a[i] for i in range(3))
    v = tuple(c[i] - a[i] for i in range(3))
    return (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0])


def read_mesh(path):
    raw = path.read_bytes()
    if len(raw) < 84 or len(raw) != 84 + FACET.size * struct.unpack_from("<I", raw, 80)[0]:
        raise ValueError("STL 文件长度与二进制面数不符。")

    vertices = {}
    unique_faces = set()
    triangles = []
    edges = Counter()
    skipped = 0
    for facet in FACET.iter_unpack(memoryview(raw)[84:]):
        a, b, c = facet[3:6], facet[6:9], facet[9:12]
        if not all(map(math.isfinite, facet[3:12])):
            raise ValueError("STL 顶点包含非有限坐标。")
        if not any(cross(a, b, c)):
            skipped += 1
            continue
        i, j, k = (vertices.setdefault(point, len(vertices)) for point in (a, b, c))
        key = tuple(sorted((i, j, k)))
        if key in unique_faces:
            skipped += 1
            continue
        unique_faces.add(key)
        triangles.append((a, b, c))
        edges.update((min(p, q), max(p, q)) for p, q in ((i, j), (j, k), (k, i)))

    if not triangles:
        raise ValueError("STL 没有有效三角面。")
    lower = tuple(min(point[axis] for point in vertices) for axis in range(3))
    upper = tuple(max(point[axis] for point in vertices) for axis in range(3))
    return triangles, lower, upper, Counter(edges.values()), skipped


def normalize(triangles, lower, upper, front):
    height = upper[2] - lower[2]
    if height <= 0:
        raise ValueError("STL 的 Z 轴高度必须大于零。")
    scale = MODEL_HEIGHT / height
    center_x = (lower[0] + upper[0]) / 2
    center_y = (lower[1] + upper[1]) / 2
    direction = 1 if front == "-y" else -1

    def point(x, y, z):
        return ((x - center_x) * scale * direction, (z - lower[2]) * scale,
                (center_y - y) * scale * direction)

    result = [tuple(point(*vertex) for vertex in face) for face in triangles]
    half_x = (upper[0] - lower[0]) * scale / 2
    half_z = (upper[1] - lower[1]) * scale / 2
    return result, (half_x, MODEL_HEIGHT, half_z)


def float32(value):
    return struct.unpack("<f", struct.pack("<f", value))[0]


def volume_grid(extents, height_voxels):
    voxel = float32(MODEL_HEIGHT / height_voxels)
    dmax = voxel * PADDING
    half_x = math.ceil(extents[0] / voxel) + PADDING
    half_z = math.ceil(extents[2] / voxel) + PADDING
    # Floor and ceiling are measured between sample positions, including both ends.
    # Allow for float32 origin rounding when the requested border lands on a sample.
    for axis, half in ((0, half_x), (2, half_z)):
        origin = float32(-half * voxel)
        edge = min(-origin, origin + 2 * half * voxel)
        if edge - extents[axis] < dmax:
            if axis == 0:
                half_x += 1
            else:
                half_z += 1
    ny = math.ceil(MODEL_HEIGHT / voxel) + 2 * PADDING + 1
    dimensions = (2 * half_x + 1, ny, 2 * half_z + 1)
    if max(dimensions) > 65535 or math.prod(dimensions) > MAX_VOXELS:
        raise ValueError(f"网格 {' × '.join(map(str, dimensions))} 超过 4 MB 上限，请降低 --height-voxels。")
    origin = (float32(-half_x * voxel), -dmax, float32(-half_z * voxel))
    return dimensions, voxel, dmax, origin


def bake(triangles, dimensions, voxel, origin):
    compiler = shutil.which("c++")
    if compiler is None:
        raise ValueError("需要已安装的 C++17 编译器（c++）。")
    coordinates = array("d", ((point[axis] - origin[axis]) / voxel
                              for face in triangles for point in face for axis in range(3)))
    source = Path(__file__).with_name("bake-mannequin-geometry.cpp").resolve()
    with TemporaryDirectory(prefix="mannequin-bake-") as temporary:
        binary = Path(temporary) / "geometry"
        subprocess.run([compiler, "-std=c++17", "-O3", str(source), "-o", str(binary)], check=True)
        command = [str(binary), *map(str, dimensions), str(PADDING), str(len(triangles))]
        payload = subprocess.run(command, input=coordinates.tobytes(), stdout=subprocess.PIPE, check=True).stdout
    if len(payload) != math.prod(dimensions):
        raise ValueError("距离计算返回了不完整的体积。")
    return payload


def trilinear(payload, dimensions, grid_point):
    nx, ny, _ = dimensions
    ix, iy, iz = map(math.floor, grid_point)
    fx, fy, fz = (coordinate % 1 for coordinate in grid_point)
    result = 0.0
    for z, wz in ((iz, 1 - fz), (iz + 1, fz)):
        for y, wy in ((iy, 1 - fy), (iy + 1, fy)):
            row = (z * ny + y) * nx
            result += ((payload[row + ix] - 128) * (1 - fx) +
                       (payload[row + ix + 1] - 128) * fx) * wy * wz
    return result


def surface_errors(triangles, payload, dimensions, voxel, origin, sample_count=8192):
    """Sample by triangle area and measure the decoded, trilinear field on the STL surface."""
    rng = random.Random(0)
    weights = [math.sqrt(sum(component * component for component in cross(*face))) for face in triangles]
    errors = []
    for a, b, c in rng.choices(triangles, weights=weights, k=sample_count):
        u = math.sqrt(rng.random())
        v = rng.random()
        point = tuple(a[i] * (1 - u) + b[i] * u * (1 - v) + c[i] * u * v for i in range(3))
        grid_point = tuple((point[i] - origin[i]) / voxel for i in range(3))
        errors.append(abs(trilinear(payload, dimensions, grid_point)) * PADDING / 127)
    errors.sort()
    return sample_count, math.fsum(errors) / sample_count, errors[math.ceil(sample_count * 0.95) - 1], errors[-1]


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def slice_atlas(payload, dimensions, extents, voxel, origin):
    """Five cuts per row: front (fixed Z), right (fixed X), top (fixed Y)."""
    nx, ny, nz = dimensions
    hx, height, hz = extents
    gap = 6
    tile_width = max(nx, nz)
    width = 5 * tile_width + 6 * gap
    background = bytes((17, 21, 28))
    palette = []
    for value in range(256):
        if 120 <= value <= 136:
            rgb = (255, 236, 181)
        elif value < 120:
            rgb = (145 + value // 2, 46 + value, 59 + value // 2)
        else:
            intensity = 255 - value
            rgb = (25 + intensity // 3, 33 + intensity // 2, 45 + intensity)
        palette.append(bytes(rgb))

    def row(tiles):
        padding = [background * ((tile_width - len(tile)) // 2) for tile in tiles]
        pixels = [left + b"".join(palette[value] for value in tile) +
                  background * (tile_width - len(tile) - len(left) // 3)
                  for tile, left in zip(tiles, padding)]
        return b"\0" + background * gap + (background * gap).join(pixels) + background * gap

    def indices(axis, lower, upper, fractions):
        return [round((lower + (upper - lower) * fraction - origin[axis]) / voxel) for fraction in fractions]

    blank = b"\0" + background * width
    rows = [blank] * gap
    z_cuts = indices(2, -hz, hz, SLICE_FRACTIONS[0])
    for y in range(ny - 1, -1, -1):
        rows.append(row([payload[(z * ny + y) * nx:(z * ny + y + 1) * nx] for z in z_cuts]))
    rows.extend([blank] * gap)
    x_cuts = indices(0, -hx, hx, SLICE_FRACTIONS[1])
    for y in range(ny - 1, -1, -1):
        rows.append(row([payload[y * nx + x::nx * ny][::-1] for x in x_cuts]))
    rows.extend([blank] * gap)
    y_cuts = indices(1, 0, height, SLICE_FRACTIONS[2])
    for z in range(nz):
        rows.append(row([payload[(z * ny + y) * nx:(z * ny + y + 1) * nx] for y in y_cuts]))
    rows.extend([blank] * gap)
    metadata = "Description\0Rows: front Z {}, right X {}, top Y {}. Cream: near zero; warm: inside; blue: outside."
    return (b"\x89PNG\r\n\x1a\n"
            + png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, len(rows), 8, 2, 0, 0, 0))
            + png_chunk(b"tEXt", metadata.format(*SLICE_FRACTIONS).encode("ascii"))
            + png_chunk(b"IDAT", zlib.compress(b"".join(rows)))
            + png_chunk(b"IEND", b""))


def write_atomic(path, *parts):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as file:
        staging = Path(file.name)
        try:
            with file:
                for part in parts:
                    file.write(part)
            os.replace(staging, path)
        finally:
            staging.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stl", type=Path, help="源二进制 STL")
    parser.add_argument("--out", type=Path, required=True, help="输出 MSDF 文件")
    parser.add_argument("--front", choices=("-y", "+y"), default="-y", help="STL 正面朝向，默认 -y")
    parser.add_argument("--height-voxels", type=int, default=256, help="模型高度体素数，不含边距，默认 256")
    parser.add_argument("--debug-slices", type=Path, metavar="PNG", help="输出正面、侧面、顶面的切片图")
    argv = sys.argv[1:]
    # argparse otherwise interprets the separate value -y as another option.
    argv = [arg if arg != "-y" or index == 0 or argv[index - 1] != "--front" else "-y"
            for index, arg in enumerate(argv)]
    if "--front" in argv:
        index = argv.index("--front")
        if argv[index + 1:index + 2] == ["-y"]:
            argv[index:index + 2] = ["--front=-y"]
    args = parser.parse_args(argv)
    if not 1 <= args.height_voxels <= 65535:
        parser.error("--height-voxels 必须在 1 到 65535 之间。")

    started = monotonic()
    try:
        paths = [path.resolve() for path in (args.stl, args.out, args.debug_slices) if path is not None]
        if len(set(paths)) != len(paths):
            raise ValueError("源 STL、体积和切片文件必须使用不同路径。")
        triangles, lower, upper, edges, skipped = read_mesh(args.stl)
        boundary = edges[1]
        non_manifold = sum(count for incidence, count in edges.items() if incidence > 2)
        water_tight = boundary == 0 and non_manifold == 0
        print(f"STL 包围盒 {lower} → {upper}，三角面 {len(triangles):,}，"
              f"跳过退化或重复面 {skipped:,}。", flush=True)
        print(f"水密性 {'是' if water_tight else '否'}，开放边 {boundary:,}，"
              f"非流形边 {non_manifold:,}，双面共享边 {edges[2]:,}。", flush=True)
        triangles, extents = normalize(triangles, lower, upper, args.front)
        dimensions, voxel, dmax, origin = volume_grid(extents, args.height_voxels)
        hx, height, hz = extents
        print(f"正面 {args.front} → +Z，归一化包围盒 {(-hx, 0.0, -hz)} → {(hx, height, hz)}。", flush=True)
        print(f"体积 {' × '.join(map(str, dimensions))} = {math.prod(dimensions):,} 体素，"
              f"voxel {voxel:.9g}，dmax {dmax:.9g}，原点 {origin}。", flush=True)
        payload = bake(triangles, dimensions, voxel, origin)
        count, mean, p95, maximum = surface_errors(triangles, payload, dimensions, voxel, origin)
        print(f"表面抽样 {count:,} 点，绝对误差均值 {mean:.5f}、P95 {p95:.5f}、"
              f"最大 {maximum:.5f} 体素。")
        if args.debug_slices is not None:
            write_atomic(args.debug_slices, slice_atlas(payload, dimensions, extents, voxel, origin))
            print(f"切片 {args.debug_slices}，从上到下为正面、右侧、顶面，每行 5 张。")
        header = HEADER.pack(b"MSDF", 1, *dimensions, 0, voxel, dmax, *origin)
        write_atomic(args.out, header, payload)
        print(f"已写入 {args.out}，{len(header) + len(payload):,} 字节，耗时 {monotonic() - started:.2f} 秒。")
    except (OSError, RuntimeError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"烘焙失败：{error}\n")


if __name__ == "__main__":
    main()
