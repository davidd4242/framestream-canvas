// 图片工具的纯计算：切分格子、拼图排版、调色板、扩图画框与蒙版、图层变形矩阵、向下合并。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './graph.js';
import './image-tools.js';

const T = globalThis.CanvasImageTools, G = globalThis.CanvasGraph;
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

test('切分：格子铺满、不重叠、除不尽的像素不丢，分隔线和外边框被裁掉', () => {
  const cells = T.gridCells(100, 70, { rows: 3, cols: 3 });
  assert.equal(cells.length, 9);
  assert.equal(cells.reduce((sum, cell) => sum + cell.width * cell.height, 0), 7000);
  assert.deepEqual(cells.slice(0, 3).map(({ x, width }) => [x, width]), [[0, 33], [33, 34], [67, 33]]);
  const gapped = T.gridCells(110, 110, { rows: 2, cols: 2, gap: 10, margin: 5 });
  assert.deepEqual(gapped.map(({ x, y, width, height }) => [x, y, width, height]), [[5, 5, 45, 45], [60, 5, 45, 45], [5, 60, 45, 45], [60, 60, 45, 45]]);
  assert.throws(() => T.gridCells(20, 20, { rows: 8, cols: 8 }), /格子太小/);
  assert.throws(() => T.gridCells(100, 100, { rows: 0, cols: 2 }), /1 到 8/);
});

test('多宫格：提示词写明行列，切分能读回来；比例按格子数换算', () => {
  for (const [kind, rows, cols] of [['turnaround', 1, 3], ['angles', 3, 3], ['storyboard', 2, 3]]) {
    assert.deepEqual(T.gridFromPrompt(T.gridPrompt(kind, { rows, cols, story: '她推开门' })), { rows, cols });
  }
  assert.match(T.gridPrompt('storyboard', { rows: 2, cols: 2, story: '她推开门' }), /4 格.*她推开门/su);
  assert.equal(T.gridFromPrompt('一只猫'), null);
  assert.equal(T.gridRatio(16 / 9, 3, 3, G.ratios), '16:9');
  assert.equal(T.gridRatio(3 / 4, 2, 3, G.ratios), '1:1');
});

test('拼图：长边不超过目标，格子在画布内，铺满与完整显示的缩放方向正确', () => {
  const sizes = [{ width: 200, height: 100 }, { width: 100, height: 200 }, { width: 100, height: 100 }];
  for (const columns of [1, 2, 3]) {
    const layout = T.collageLayout(sizes, { columns, gap: 10, ratio: 1, edge: 1000 });
    assert.ok(Math.max(layout.width, layout.height) <= 1000 && Math.max(layout.width, layout.height) > 980);
    for (const cell of layout.cells) assert.ok(cell.x >= 10 && cell.y >= 10 && cell.x + cell.width <= layout.width - 10 && cell.y + cell.height <= layout.height - 10);
  }
  const cover = T.collageLayout(sizes, { columns: 3, ratio: 1, fit: 'cover' }).cells[0], contain = T.collageLayout(sizes, { columns: 3, ratio: 1, fit: 'contain' }).cells[0];
  near(cover.draw.height, cover.height); assert.ok(cover.draw.width > cover.width);
  near(contain.draw.width, contain.width); assert.ok(contain.draw.height < contain.height);
});

test('调色板：按占比排序，忽略透明像素，同图结果一致', () => {
  const pixels = [];
  const add = (count, ...rgba) => { for (let i = 0; i < count; i++) pixels.push(...rgba); };
  add(600, 200, 30, 30, 255); add(300, 20, 40, 200, 255); add(100, 240, 240, 240, 255); add(500, 0, 255, 0, 0);
  const colors = T.palette(Uint8ClampedArray.from(pixels), 5);
  assert.deepEqual(colors.map(({ hex }) => hex), ['#c81e1e', '#1428c8', '#f0f0f0']);
  near(colors[0].share, 0.6);
  assert.deepEqual(T.palette(Uint8ClampedArray.from(pixels), 5), colors);
  assert.deepEqual(T.palette(new Uint8ClampedArray(16), 5), []);
});

test('扩图：画框包住原图；蒙版只在外扩的边向内压，并且压得比羽化宽', () => {
  const wide = T.outpaintLayout(900, 1200, { ratio: 16 / 9 });
  assert.deepEqual([wide.height, wide.y, wide.reason], [1200, 0, '']);
  near(wide.width / wide.height, 16 / 9, 0.001);
  const keep = T.outpaintKeep(wide), scale = keep.maskWidth / wide.width;
  assert.equal(Math.max(keep.maskWidth, keep.maskHeight), 1536);
  assert.deepEqual([keep.y, keep.height], [0, keep.maskHeight], '上下没有外扩，不重画');
  const feather = Math.min(24, Math.round(0.015 * 1200));
  assert.ok(keep.x / scale >= wide.x + feather && (keep.x + keep.width) / scale <= wide.x + 900 - feather);
  const corner = T.outpaintLayout(1000, 1000, { zoom: 1.5, ax: 0, ay: 1 });
  assert.deepEqual([corner.x, corner.y, corner.width, corner.height], [0, 500, 1500, 1500]);
  assert.match(T.outpaintLayout(1000, 1000, {}).reason, /一样大/);
  assert.match(T.outpaintLayout(8000, 8000, { zoom: 2 }).reason, /过大/);
  assert.match(T.outpaintLayout(400, 1600, { zoom: 1.5 }).reason, /狭长/);
});

test('提示词：扩图不会触发后端的擦除流程，擦除一定会触发', () => {
  const removal = /移除|去掉|去除|除去|删掉|删除|拿掉|去下|脱掉|不要|取消|抹掉|擦掉/;
  assert.doesNotMatch(T.outpaintPrompt('右侧是海'), removal);
  assert.match(T.erasePrompt(), removal);
  assert.match(T.erasePrompt('路人'), /路人/);
});

test('图层变形：绕图层自身中心翻转、旋转、缩放，再平移', () => {
  const box = { x: 10, y: 20, width: 20, height: 10 };
  const at = (values, x, y) => { const [a, b, c, d, e, f] = T.layerMatrix(box, 200, 100, values); return [a * x + c * y + e, b * x + d * y + f]; };
  const same = (actual, expected) => actual.forEach((value, index) => near(value, expected[index]));
  same(at({}, 10, 20), [10, 20]);
  same(at({ flipX: 1 }, 10, 20), [30, 20]);
  same(at({ flipY: 1 }, 10, 20), [10, 30]);
  same(at({ rotate: 90 }, 30, 25), [20, 35]);
  same(at({ scale: 200 }, 30, 25), [40, 25]);
  same(at({ dx: 50, dy: -10, rotate: 45 }, 20, 25), [120, 15]);
  assert.equal(T.layerMoved({ ...T.layerMoves }), false);
  assert.equal(T.layerMoved({ ...T.layerMoves, opacity: 50 }), true);
});

test('向下合并：像素、分区编号、补画区一起并掉，其他层不变；并入「其他」也可以', () => {
  const png = (name) => 'data:image/png;base64,' + Buffer.from(name).toString('base64');
  const setup = () => {
    const state = G.create();
    const node = G.addNode(state, 'layers', { width: 10, height: 10, stage: 'done', labelMap: png('map'),
      parts: [{ id: 'a', index: 1, name: '身体' }, { id: 'b', index: 2, name: '脸' }], fillMasks: { a: png('fa'), b: png('fb') }, noFill: ['b'],
      layers: [{ id: 'other', name: '其他', dataUrl: png('o') }, { id: 'a', name: '身体', dataUrl: png('a'), rawDataUrl: png('ra') }, { id: 'b', name: '脸', dataUrl: png('b') }] });
    return { state, node };
  };
  let { state, node } = setup();
  G.mergeLayerDown(state, node.id, 'b', png('ab'), png('map2'));
  assert.deepEqual(node.layers.map(({ id, dataUrl, status }) => [id, dataUrl, status]), [['other', png('o'), 'ready'], ['a', png('ab'), 'ready']]);
  assert.deepEqual([node.parts.map(({ id }) => id), node.labelMap, node.fillMasks, node.noFill, node.stage], [['a'], png('map2'), {}, [], 'done']);
  assert.equal(node.layers[1].rawDataUrl, undefined);
  ({ state, node } = setup());
  G.mergeLayerDown(state, node.id, 'a', png('oa'), png('map3'));
  assert.deepEqual(node.layers.map(({ id }) => id), ['other', 'b']);
  assert.throws(() => G.mergeLayerDown(state, node.id, 'other', png('x'), png('y')), /下面没有/);
  assert.throws(() => G.mergeLayerDown(state, node.id, 'b', png('x')), /部位蒙版/);
});
