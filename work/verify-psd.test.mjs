import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import './psd.js';

const u16 = (values) => {
  const bytes = Buffer.alloc(values.length * 2);
  values.forEach((value, index) => bytes.writeUInt16BE(value, index * 2));
  return bytes;
};
const block = (data) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([size, data]);
};
const rgb = Buffer.from([11, 222, 43, 131, 205, 104, 22, 39, 122, 47, 98, 211, 9, 68, 244, 211, 122, 67]);
const opaque = [
  11, 22, 9, 255, 222, 39, 68, 255, 43, 122, 244, 255,
  131, 47, 211, 255, 205, 98, 122, 255, 104, 211, 67, 255
];
const syntheticAlpha = Buffer.from([255, 255, 255, 255, 128, 0]);
const mattedGray = Buffer.from([40, 40, 40, 68, 191, 255]);
const transparentGray = [
  40, 40, 40, 255, 40, 40, 40, 255, 40, 40, 40, 255,
  68, 68, 68, 255, 128, 128, 128, 128, 0, 0, 0, 0
];

const noMergedResource = Buffer.concat([
  Buffer.from('8BIM'), u16([1057]), Buffer.from([2, 65, 66, 0]),
  block(Buffer.from([0, 0, 0, 1, 0])), Buffer.from([0])
]);

function fixture({
  width = 3, height = 2, depth = 8, mode = 3, channels = 3, compression = 0,
  planes = rgb, encoded, transparency = false, resources = Buffer.alloc(0),
  layers, signature = '8BPS', version = 1
} = {}) {
  const header = Buffer.alloc(26);
  header.write(signature);
  header.writeUInt16BE(version, 4);
  header.writeUInt16BE(channels, 12);
  header.writeUInt32BE(height, 14);
  header.writeUInt32BE(width, 18);
  header.writeUInt16BE(depth, 22);
  header.writeUInt16BE(mode, 24);
  if (!encoded && compression === 3) {
    const predicted = Buffer.from(planes);
    for (let start = 0; start < predicted.length; start += width) {
      for (let pixel = start + width - 1; pixel > start; pixel--) predicted[pixel] -= predicted[pixel - 1];
    }
    encoded = deflateSync(predicted);
  }
  if (!encoded && compression === 2) encoded = deflateSync(planes);
  if (!encoded && compression === 1) {
    const rows = [];
    for (let start = 0; start < planes.length; start += width) {
      const row = planes.subarray(start, start + width);
      rows.push(row.every((value) => value === row[0])
        ? Buffer.from([128, 257 - width, row[0], 128])
        : Buffer.concat([Buffer.from([width - 1]), row]));
    }
    encoded = Buffer.concat([u16(rows.map((row) => row.length)), ...rows]);
  }
  return Buffer.concat([
    header, block(Buffer.alloc(0)), block(resources),
    block(layers ?? (transparency ? Buffer.concat([block(u16([65535])), block(Buffer.alloc(0))]) : Buffer.alloc(0))),
    u16([compression]), encoded ?? planes
  ]);
}

const spotPlanes = Buffer.concat([rgb, Buffer.alloc(6, 0)]);
const largeWidth = 100;
const largeHeight = 66;
const largePixels = largeWidth * largeHeight;
let randomState = 0x12345678;
const randomPlanes = Buffer.alloc(largePixels * 3);
for (let index = 0; index < randomPlanes.length; index++) {
  randomState ^= randomState << 13;
  randomState ^= randomState >>> 17;
  randomState ^= randomState << 5;
  randomPlanes[index] = randomState & 255;
}
const randomPixels = Array.from({ length: largePixels * 4 }, (_, index) => {
  const channel = index % 4;
  return channel === 3 ? 255 : randomPlanes[channel * largePixels + Math.floor(index / 4)];
});
const multiChunkZipped = fixture({ width: largeWidth, height: largeHeight, compression: 2, planes: randomPlanes });
assert(multiChunkZipped.length > 16 * 1024);
const successCases = [
  { name: 'raw RGB', encoded: fixture(), expected: opaque },
  { name: 'extra non-transparency plane', encoded: fixture({ channels: 4, planes: spotPlanes }), expected: opaque },
  {
    name: 'RLE grayscale with merged alpha and PackBits no-ops',
    encoded: fixture({ channels: 2, mode: 1, compression: 1, transparency: true, planes: Buffer.concat([mattedGray, syntheticAlpha]) }),
    expected: transparentGray
  },
  { name: 'ZIP RGB', encoded: fixture({ compression: 2 }), expected: opaque },
  { name: 'ZIP prediction RGB', encoded: fixture({ compression: 3 }), expected: opaque },
  { name: 'ZIP spread across input chunks', encoded: multiChunkZipped, expected: randomPixels, width: largeWidth, height: largeHeight }
];
const malformedCases = [
  { name: 'truncated header', encoded: fixture().subarray(0, 20) },
  { name: 'truncated raw data', encoded: fixture().subarray(0, -1) },
  { name: 'overlong raw data', encoded: Buffer.concat([fixture(), Buffer.from([0])]) },
  { name: 'truncated scanline table', encoded: fixture({ compression: 1, encoded: Buffer.alloc(11) }) },
  { name: 'RLE row overrun', encoded: fixture({ compression: 1, encoded: Buffer.concat([u16([2, 2, 2, 2, 2, 2]), Buffer.from([253, 5])]) }) },
  { name: 'RLE row underrun', encoded: fixture({ compression: 1, encoded: Buffer.concat([u16([2, 2, 2, 2, 2, 2]), Buffer.from([0, 5])]) }) },
  { name: 'RLE truncated literal', encoded: fixture({ compression: 1, encoded: Buffer.concat([u16([2, 2, 2, 2, 2, 2]), Buffer.from([2, 5])]) }) },
  { name: 'truncated RLE data', encoded: fixture({ compression: 1 }).subarray(0, -1) },
  { name: 'truncated ZIP data', encoded: fixture({ compression: 2 }).subarray(0, -1) },
  { name: 'unexpected trailing ZIP data', encoded: Buffer.concat([fixture({ compression: 2 }), Buffer.from([1])]) },
  { name: 'ZIP with extra decoded bytes', encoded: fixture({ compression: 2, planes: Buffer.alloc(rgb.length + 1) }) },
  { name: 'PSD has no real merged data', encoded: fixture({ resources: noMergedResource }), error: '未保存可用的合成图' },
  { name: 'truncated resource', encoded: fixture({ resources: noMergedResource.subarray(0, -1) }) },
  { name: 'truncated nested layer info', encoded: fixture({ layers: Buffer.from([0, 0, 0, 10]) }) },
  { name: 'oversize side', encoded: fixture({ width: 8193 }), error: '尺寸限制' },
  { name: 'oversize area', encoded: fixture({ width: 5000, height: 5000 }), error: '尺寸限制' },
  { name: 'oversize decoded composite', encoded: fixture({ width: 4000, height: 3000, channels: 6 }), error: '尺寸限制' },
  { name: 'empty dimension', encoded: fixture({ width: 0 }) },
  { name: 'missing alpha plane', encoded: fixture({ transparency: true }) },
  { name: 'invalid channel count', encoded: fixture({ channels: 57 }) },
  { name: 'unsupported color mode', encoded: fixture({ mode: 4 }), error: '8 位 RGB' },
  { name: 'unsupported depth', encoded: fixture({ depth: 16 }), error: '8 位 RGB' },
  { name: 'invalid signature', encoded: fixture({ signature: '8BMI' }), error: '有效的 PSD' },
  { name: 'unsupported version', encoded: fixture({ version: 2 }), error: 'PSB' },
  { name: 'unknown compression', encoded: fixture({ compression: 9 }), error: '压缩格式' }
];

assert(CanvasPsd.isPsd({ name: '例图.PSD' }));
assert(CanvasPsd.isPsd({ type: 'image/vnd.adobe.photoshop' }));
assert(!CanvasPsd.isPsd({ name: 'picture.psd.png', type: 'image/png' }));
assert(!CanvasPsd.isPsd(null));
assert(Object.isFrozen(CanvasPsd));
let imageData;
globalThis.document = {
  createElement() {
    return {
      getContext() {
        return {
          createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
          putImageData: ({ data }) => { imageData = Array.from(data); }
        };
      },
      toDataURL: () => 'data:image/png;base64,test'
    };
  }
};
for (const { name, encoded, expected, width = 3, height = 2 } of successCases) {
  const image = await CanvasPsd.read(new File([encoded], '例图.PSD'));
  assert.deepEqual(imageData, expected, name);
  assert.deepEqual(image, {
    name: '例图.PSD',
    dataUrl: 'data:image/png;base64,test',
    width,
    height,
    media: { kind: 'document', format: 'PSD', name: '例图.PSD' }
  }, name);
}
for (const { name, encoded, error = '不完整' } of malformedCases) {
  await assert.rejects(CanvasPsd.read(new File([encoded], '无效.psd')), new RegExp(error), name);
}
await assert.rejects(
  CanvasPsd.read({ size: 128 * 1024 * 1024 + 1, arrayBuffer: () => assert.fail('oversized file read') }),
  /128 MiB/
);
console.log(`Node verified pixels for ${successCases.length} PSDs and rejected ${malformedCases.length + 1} invalid files.`);

const browser = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sandbox = mkdtempSync(resolve('work', 'psd-local-qa-'));
const browserTest = resolve(sandbox, 'test.html');
const serializedSuccess = successCases.map(({ name, encoded, expected, width = 3, height = 2 }) => [
  name, encoded.toString('base64'), expected, width, height
]);
const serializedErrors = malformedCases.map(({ name, encoded, error = '不完整' }) => [name, encoded.toString('base64'), error]);
writeFileSync(browserTest, `<!doctype html>
<meta charset="utf-8">
<title>PSD test</title>
<pre id="status">RUNNING</pre>
<script>${readFileSync(new URL('./psd.js', import.meta.url), 'utf8')}</script>
<script>
(async () => {
  const status = document.getElementById('status');
  const createFile = (bytes) => new File([Uint8Array.from(atob(bytes), (value) => value.charCodeAt(0))], '例图.psd');
  try {
    for (const [name, bytes, expected, width, height] of ${JSON.stringify(serializedSuccess)}) {
      const result = await CanvasPsd.read(createFile(bytes));
      if (result.width !== width || result.height !== height || result.media.name !== '例图.psd') {
        throw new Error(name + ' wrong metadata');
      }
      const image = new Image();
      image.src = result.dataUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const actual = context.getImageData(0, 0, width, height).data;
      if (!expected.every((value, index) => Math.abs(value - actual[index]) <= 1)) {
        throw new Error(name + ': pixel mismatch');
      }
    }
    for (const [name, bytes, message] of ${JSON.stringify(serializedErrors)}) {
      try {
        await CanvasPsd.read(createFile(bytes));
        throw new Error('incorrectly accepted');
      } catch (error) {
        if (!error.message.includes(message)) throw new Error(name + ': ' + error.message);
      }
    }
    status.textContent = 'PASS';
  } catch (error) {
    status.textContent = 'FAIL ' + error.message;
  }
})();
</script>`);
const chromeProfile = resolve(sandbox, 'profile');
const debugPortFile = resolve(chromeProfile, 'DevToolsActivePort');
const chrome = spawn(browser, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', `--user-data-dir=${chromeProfile}`, '--remote-debugging-port=0',
  pathToFileURL(browserTest).href
], { stdio: 'ignore' });
try {
  for (let attempt = 0; attempt < 50 && !existsSync(debugPortFile); attempt++) await setTimeout(100);
  const [port] = readFileSync(debugPortFile, 'utf8').split('\n');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find(({ url }) => url === pathToFileURL(browserTest).href);
  assert(page, 'Chrome test page missing');
  const cdp = new WebSocket(page.webSocketDebuggerUrl);
  try {
    await new Promise((opened, failed) => {
      cdp.addEventListener('open', opened, { once: true });
      cdp.addEventListener('error', failed, { once: true });
    });
    let status;
    for (let id = 1; id <= 50; id++) {
      status = await new Promise((responded) => {
        cdp.addEventListener('message', ({ data }) => responded(JSON.parse(data).result?.result?.value), { once: true });
        cdp.send(JSON.stringify({
          id,
          method: 'Runtime.evaluate',
          params: { expression: "document.getElementById('status')?.textContent", returnByValue: true }
        }));
      });
      if (status && status !== 'RUNNING') break;
      await setTimeout(100);
    }
    assert.equal(status, 'PASS');
  } finally {
    cdp.close();
  }
} finally {
  if (chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill();
    await once(chrome, 'exit');
  }
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`Chrome verified PNG pixels for ${successCases.length} PSDs and rejected ${malformedCases.length} invalid files.`);
