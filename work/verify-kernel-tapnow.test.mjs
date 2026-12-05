import assert from 'node:assert/strict';
import { test } from 'node:test';

import './graph.js';
import './runtime.js';

const G = globalThis.CanvasGraph;
const R = globalThis.CanvasRuntime;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=', 'base64');
const dataUrl = `data:image/png;base64,${png.toString('base64')}`;

function useGlobal(t, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  });
}

function useBitmapStubs(t) {
  useGlobal(t, 'FileReader', class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((bytes) => { this.result = bytes; this.onload(); });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((bytes) => {
        this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
        this.onload();
      });
    }
  });
  useGlobal(t, 'Image', class {
    set src(value) {
      assert.equal(value, dataUrl);
      this.naturalWidth = this.naturalHeight = 1;
      queueMicrotask(() => this.onload());
    }
  });
}

test('TapNow 节点字段归一化并随草稿、快照和生成任务保存', () => {
  const state = G.create({ nodes: [
    { id: 'generate', type: 'generate', mark: 'ok', variants: 4 },
    { id: 'text', type: 'text', color: '#aB1234', mark: 'ng' },
    { id: 'old', type: 'generate', mark: 'bad', color: '#aabbcc', variants: 99 },
  ] });
  const [gen, notes, old] = state.nodes;
  assert.deepEqual([gen.mark, gen.variants, notes.color, notes.mark], ['ok', 4, '#aB1234', 'ng']);
  assert.deepEqual([old.mark, old.color, old.variants], [null, null, 1]);
  const newGen = G.addNode(state, 'generate');
  assert.deepEqual([newGen.mark, newGen.color, newGen.variants], [null, null, 1]);
  const job = G.buildJob(state, gen.id);
  assert.equal(job.variants, 4);
  assert.equal(G.normalizeJob({ ...job, variants: 1.5 }).variants, 1);
  assert.equal(G.create(JSON.parse(JSON.stringify(state))).nodes[0].variants, 4);

  const snapshot = G.snapshotGraph(state);
  Object.assign(gen, { mark: 'ng', variants: 2 });
  notes.color = '#eeeeee';
  G.restoreGraph(state, snapshot);
  assert.equal(state.nodes[0], gen);
  assert.deepEqual([gen.mark, gen.variants, notes.color], ['ok', 4, '#aB1234']);
  delete snapshot.nodes[0].variants;
  snapshot.nodes[1].color = 'red';
  G.restoreGraph(state, snapshot);
  assert.deepEqual([gen.variants, notes.color], [1, null]);
});

test('TapNow 复制粘贴保留图片和内部连线，为节点和边分配新编号并平移', () => {
  const state = G.create();
  const gen = G.addNode(state, 'generate', {
    name: '镜头', x: 60, y: -40, variants: 3, fields: { subject: '看 @参考 并结合 @只在外部' },
  });
  const ref = G.addNode(state, 'reference', { name: '参考', x: -10, y: 10, dataUrl, width: 1, height: 1, mark: 'ok' });
  const outside = G.addNode(state, 'reference', { name: '只在外部' });
  const inside = G.connect(state, ref.id, gen.id, '构图参考');
  G.connect(state, outside.id, gen.id);
  const clip = G.copyNodes(state, new Set([gen.id, ref.id]));
  assert.equal(clip.edges.length, 1);
  assert.equal(clip.nodes[1].dataUrl, dataUrl);
  assert.notEqual(clip.nodes[0].fields, gen.fields);
  const newIds = G.pasteNodes(state, JSON.parse(JSON.stringify(clip)), { x: 100, y: 200 });
  const [newGen, newRef] = newIds.map((id) => state.nodes.find((node) => node.id === id));
  assert.deepEqual([newGen.x, newGen.y, newRef.x, newRef.y], [170, 200, 100, 250]);
  assert.deepEqual([newGen.variants, newRef.mark, newRef.dataUrl], [3, 'ok', dataUrl]);
  assert.equal(newGen.fields.subject, '看 @参考 2 并结合 @只在外部');
  assert.equal(state.edges.length, 3);
  const copied = state.edges[2];
  assert.notEqual(copied.id, inside.id);
  assert.deepEqual([copied.source, copied.target, copied.role], [newRef.id, newGen.id, '构图参考']);
  assert.ok(![gen.id, ref.id].some((id) => newIds.includes(id)));

  const previous = G.snapshotGraph(state);
  for (const malformed of [null, { ...clip, edges: [...clip.edges, clip.edges[0]] },
    { ...clip, edges: [{ ...inside, target: outside.id }] },
    { ...clip, nodes: [{ ...clip.nodes[0], x: Infinity }, clip.nodes[1]] }]) {
    assert.throws(() => G.pasteNodes(state, malformed, { x: 0, y: 0 }), /剪贴内容/);
    assert.deepEqual(G.snapshotGraph(state), previous);
  }
});

test('TapNow 参考缩略图按连线排序，角色修改报告是否真的改动', () => {
  const state = G.create();
  const ref = G.addNode(state, 'reference');
  const other = G.addNode(state, 'reference', { dataUrl });
  const gen = G.addNode(state, 'generate');
  const notes = G.addNode(state, 'text');
  const first = G.connect(state, other.id, gen.id);
  const context = G.connect(state, notes.id, gen.id);
  const last = G.connect(state, ref.id, gen.id, '画风参考');
  assert.deepEqual(G.referencesOf(state, gen.id), [
    { edgeId: first.id, node: other, role: '角色参考' },
    { edgeId: last.id, node: ref, role: '画风参考' },
  ]);
  assert.equal(G.setReferenceRole(state, first.id, '动作参考'), true);
  assert.equal(G.setReferenceRole(state, first.id, '动作参考'), false);
  assert.throws(() => G.setReferenceRole(state, context.id, '构图参考'), /没有参考用途/);
  assert.throws(() => G.setReferenceRole(state, first.id, '错误用途'), /参考用途/);
  assert.equal(G.referencesOf(state, gen.id)[0].role, '动作参考');
  assert.deepEqual(G.referencesOf(state, notes.id), []);
});

test('TapNow 多张生成顺序请求，单张报错后仍返回其余结果', async (t) => {
  useBitmapStubs(t);
  let inFlight = 0;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:9/mock-generate');
    assert.equal(JSON.parse(options.body).variants, 4);
    assert.equal(inFlight++, 0);
    await Promise.resolve();
    inFlight--;
    calls++;
    if (calls === 2) return Response.json({ error: '测试失败。' }, { status: 503 });
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  });
  const observed = [];
  const results = await R.generateVariants('http://127.0.0.1:9/mock-generate', { variants: 4 }, {
    onEach(index, outcome) { observed.push([index, outcome]); },
  });
  assert.equal(calls, 4);
  assert.deepEqual(observed, results.map((result, index) => [index, result]));
  assert.equal(results[1].message, '测试失败。');
  assert.deepEqual(results.filter((_, index) => index !== 1).map((result) => result.dataUrl), [dataUrl, dataUrl, dataUrl]);
  await assert.rejects(R.generateVariants('http://127.0.0.1:9/mock-generate', {}, { count: 5 }), /生成数量/);
});

test('TapNow 多张生成取消当前请求并停止后续请求', async (t) => {
  const controller = new AbortController();
  let beginRequest;
  const started = new Promise((resolve) => { beginRequest = resolve; });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => {
    calls += 1;
    beginRequest();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const run = R.generateVariants('http://127.0.0.1:9/mock-generate', {}, {
    count: 3, signal: controller.signal, onEach: () => assert.fail('取消后不得交付结果'),
  });
  await started;
  controller.abort();
  await assert.rejects(run, { name: 'AbortError', message: '生成已取消。' });
  assert.equal(calls, 1);
});

// Model the IDB subset used by the library, with cloned records and queued atomic transactions.
function fakeIndexedDB() {
  const databases = new Map();
  const control = { databases, abortNextWrite: false };
  function transaction(database, source, mode) {
    const tx = {};
    const queued = [];
    let records, nextKey;
    let pending = 0;
    let failed = false;
    let release;
    const previous = database.tail;
    database.tail = new Promise((resolve) => { release = resolve; });

    function finish() {
      if (pending) return;
      if (mode === 'readwrite' && control.abortNextWrite) {
        control.abortNextWrite = false;
        failed = true;
      }
      if (!failed && mode === 'readwrite') Object.assign(source, { records, nextKey });
      release();
      if (failed) tx.onabort?.();
      else tx.oncomplete?.();
    }

    function enqueue(operation, request = {}) {
      pending++;
      const step = () => queueMicrotask(() => {
        try {
          if (!failed) {
            request.result = operation();
            request.onsuccess?.();
          }
        } catch (error) {
          failed = true;
          tx.error = error;
        } finally {
          pending--;
          finish();
        }
      });
      if (records) step();
      else queued.push(step);
      return request;
    }

    function put(record, addOnly) {
      return enqueue(() => {
        const key = source.keyPath ? record[source.keyPath] : nextKey++;
        if (addOnly && records.has(key)) throw new Error('Duplicate key');
        records.set(key, structuredClone(record));
        return key;
      });
    }

    function openCursor(field, direction, keysOnly) {
      let sorted;
      let position = -1;
      const request = {};
      const step = (count) => enqueue(() => {
        if (!sorted) {
          assert.equal(direction, 'prev');
          sorted = [...records].sort(([a, first], [b, second]) => second[field] - first[field] || b - a);
        }
        position += count;
        const item = sorted[position];
        if (!item) return null;
        const [primaryKey, value] = item;
        const cursor = { primaryKey, continue: () => step(1), advance: step };
        if (!keysOnly) cursor.value = structuredClone(value);
        return cursor;
      }, request);
      return step(1);
    }

    tx.objectStore = () => ({
      get: (id) => enqueue(() => structuredClone(records.get(id))),
      getAll: () => enqueue(() => structuredClone([...records.values()])),
      delete: (id) => enqueue(() => records.delete(id)),
      add: (record) => put(record, true),
      put: (record) => put(record, false),
      index(name) {
        const field = source.indexes.get(name);
        assert.ok(field);
        return {
          getAll: (key) => enqueue(() => structuredClone([...records.values()].filter((value) => value[field] === key))),
          openCursor: (_query, direction) => openCursor(field, direction, false),
          openKeyCursor: (_query, direction) => openCursor(field, direction, true),
        };
      },
    });
    previous.then(() => {
      records = new Map(source.records);
      nextKey = source.nextKey;
      if (!pending) finish();
      else queued.forEach((step) => step());
    });
    return tx;
  }

  control.indexedDB = {
    open(name, version) {
      assert.equal(version, 1);
      const request = {};
      queueMicrotask(() => {
        const upgrade = !databases.has(name);
        if (upgrade) databases.set(name, { stores: new Map(), tail: Promise.resolve() });
        const database = databases.get(name);
        request.result = {
          close() {},
          createObjectStore(storeName, { keyPath } = {}) {
            assert.ok(!database.stores.has(storeName));
            const indexes = new Map();
            database.stores.set(storeName, { keyPath, indexes, records: new Map(), nextKey: 1 });
            return { createIndex: (index, field) => indexes.set(index, field) };
          },
          transaction(storeName, mode) {
            assert.ok(database.stores.has(storeName));
            return transaction(database, database.stores.get(storeName), mode);
          },
        };
        if (upgrade) request.onupgradeneeded();
        request.onsuccess();
      });
      return request;
    },
  };
  return control;
}

test('TapNow 素材库保存 dataUrl 和 Blob，分类筛选、重命名、移动、读取及删除', async (t) => {
  useBitmapStubs(t);
  const fake = fakeIndexedDB();
  useGlobal(t, 'indexedDB', fake.indexedDB);
  assert.deepEqual(R.library.categories, ['角色', '场景', '道具', '风格', '其他']);
  const asset = await R.library.add({ name: ' 场记 ', category: '场景', dataUrl });
  const style = await R.library.add({ name: '胶片', category: '风格', blob: new Blob([png]) });
  assert.deepEqual(await R.library.get(asset.id), { ...asset, name: '场记', dataUrl });
  assert.deepEqual(await R.library.list({ category: '风格' }), [style]);
  assert.equal(style.dataUrl, dataUrl);
  await Promise.all([R.library.rename(asset.id, '站台'), R.library.move(asset.id, '角色')]);
  assert.deepEqual(await R.library.get(asset.id), { ...asset, name: '站台', category: '角色' });
  assert.equal((await R.library.list()).length, 2);
  await R.library.remove(asset.id);
  assert.equal(await R.library.get(asset.id), undefined);
  assert.deepEqual(await R.library.list({ category: '角色' }), []);
  assert.deepEqual([...fake.databases.keys()], ['canvas-library']);
  await assert.rejects(R.library.add({ name: '损坏', category: '其他', dataUrl: 'data:image/png;base64,!!!!' }), /图片数据/);
  const oversized = new Blob([png]);
  Object.defineProperty(oversized, 'size', { value: 128 * 1024 * 1024 + 1 });
  await assert.rejects(R.library.add({ name: '超限', category: '其他', blob: oversized }), /128 MB/);
  await assert.rejects(R.library.move(style.id, '音效'), /素材分类/);
  await assert.rejects(R.library.rename(asset.id, '遗失'), /素材不存在/);
  fake.abortNextWrite = true;
  await assert.rejects(R.library.remove(style.id), /本机素材库/);
  assert.deepEqual(await R.library.get(style.id), style);
});

test('TapNow 生成历史按时间倒序并在并发写入时原子淘汰到近 50 条', async (t) => {
  const fake = fakeIndexedDB();
  useGlobal(t, 'indexedDB', fake.indexedDB);
  const add = (index, createdAt = index) => R.history.add({
    nodeId: `out-${index}`, name: '结果', dataUrl, prompt: '夜景', createdAt,
  });
  await Promise.all(Array.from({ length: 52 }, (_, index) => add(index)));
  await add(99, 0);
  const entries = await R.history.list();
  assert.equal(entries.length, 50);
  assert.equal(entries[0].nodeId, 'out-51');
  assert.equal(entries.at(-1).nodeId, 'out-2');
  assert.equal(fake.databases.get('canvas-library').stores.get('history').records.size, 50);
  assert.deepEqual(await R.history.list({ limit: 2 }), entries.slice(0, 2));
  assert.deepEqual(await R.history.list({ limit: 0 }), []);
  await add(52, 51);
  assert.deepEqual((await R.history.list({ limit: 2 })).map(({ nodeId }) => nodeId), ['out-52', 'out-51']);
  assert.deepEqual(await R.library.list(), []);
  await assert.rejects(R.history.add({ nodeId: 'out-53', name: '错误', dataUrl, createdAt: Infinity }), /时间无效/);
});

test('TapNow Agent 对话客户端走本机 POST，只交付三种有效动作', async (t) => {
  useGlobal(t, 'location', new URL('http://127.0.0.1:9/canvas.html'));
  const request = { messages: [{ role: 'user', text: '建议下一步' }], canvas: { selected: [], nodes: [] }, references: [] };
  const actions = [
    { type: 'create-text', name: '说明', text: '草稿' },
    { type: 'create-generate', name: '镜头', prompt: '夜景', ratio: '16:9', resolution: '2K', referenceIds: ['ref'] },
    { type: 'set-prompt', nodeId: 'shot', prompt: '补充指示' },
  ];
  let response = { text: ' 建议 ', actions: [...actions,
    { type: 'generate', prompt: '不应执行' },
    { type: 'create-text', name: '类型不符', text: {} },
    { type: 'set-prompt', nodeId: 'shot', prompt: '', execute: true },
    { type: 'create-generate', name: '错误比例', prompt: '', ratio: '0:0' },
  ] };
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'http://127.0.0.1:9/agent-chat');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), request);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return Response.json(response);
  });
  assert.deepEqual(await R.agentChat(request), { text: '建议', actions });
  response = { text: '缺少动作数组', actions: null };
  await assert.rejects(R.agentChat(request), /无效的对话结果/);
  const canceled = new AbortController();
  canceled.abort(new Error('取消原因不应泄漏'));
  await assert.rejects(R.agentChat(request, { signal: canceled.signal }), {
    name: 'AbortError', message: 'Agent 对话已取消。',
  });
  assert.equal(fetch.mock.callCount(), 2);
});
