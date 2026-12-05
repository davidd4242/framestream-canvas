(() => {
  'use strict';

  // Adobe Photoshop File Formats Specification:
  // https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/
  const MAX_FILE_BYTES = 128 * 1024 * 1024;
  const MAX_COMPOSITE_BYTES = 64 * 1024 * 1024;
  const ZIP_INPUT_CHUNK_BYTES = 16 * 1024;
  const MAX_SIDE = 8192;
  const MAX_PIXELS = 16_000_000;
  const PSD_SIGNATURE = 0x38425053; // 8BPS
  const RESOURCE_SIGNATURE = 0x3842494d; // 8BIM
  const VERSION_INFO_RESOURCE = 1057;

  function isPsd(file) {
    return Boolean(file && (/\.psd$/i.test(file.name || '') ||
      /^(image|application)\/(vnd\.adobe\.photoshop|(?:x-)?(?:photoshop|psd))$/i.test(file.type || '')));
  }

  function corrupt() {
    return new Error('PSD 文件已损坏或数据不完整。');
  }

  function requireBytes(offset, count, end) {
    if (count > end - offset) throw corrupt();
  }

  function section(view, offset, limit = view.byteLength) {
    requireBytes(offset, 4, limit);
    const start = offset + 4;
    const length = view.getUint32(offset);
    requireBytes(start, length, limit);
    return { start, end: start + length };
  }

  function checkMergedImageResource(view, { start, end }) {
    for (let offset = start; offset < end;) {
      requireBytes(offset, 7, end);
      const signature = view.getUint32(offset);
      const id = view.getUint16(offset + 4);
      const nameLength = 1 + view.getUint8(offset + 6);
      offset += 6 + nameLength + (nameLength % 2);
      requireBytes(offset, 4, end);
      const length = view.getUint32(offset);
      offset += 4;
      requireBytes(offset, length + (length % 2), end);
      if (signature === RESOURCE_SIGNATURE && id === VERSION_INFO_RESOURCE) {
        if (length < 5) throw corrupt();
        if (view.getUint8(offset + 4) === 0) {
          throw new Error('此 PSD 未保存可用的合成图。');
        }
      }
      offset += length + (length % 2);
    }
  }

  function hasMergedTransparency(view, { start, end }) {
    if (start === end) return false;
    const layers = section(view, start, end);
    if (layers.start === layers.end) return false;
    requireBytes(layers.start, 2, layers.end);
    // A negative layer count explicitly identifies the first extra plane as
    // merged transparency. Other extra planes may be selections or spot inks.
    return view.getInt16(layers.start) < 0;
  }

  function readHeader(view) {
    requireBytes(0, 26, view.byteLength);
    if (view.getUint32(0) !== PSD_SIGNATURE) throw new Error('文件不是有效的 PSD。');
    const version = view.getUint16(4);
    if (version === 2) throw new Error('此 PSB 文件需要转换后才能预览。');
    if (version !== 1) throw corrupt();
    if (view.getUint32(6) !== 0 || view.getUint16(10) !== 0) throw corrupt();

    const channels = view.getUint16(12);
    const height = view.getUint32(14);
    const width = view.getUint32(18);
    const depth = view.getUint16(22);
    const mode = view.getUint16(24);
    if (depth !== 8 || (mode !== 1 && mode !== 3)) {
      throw new Error('浏览器预览支持 8 位 RGB 或灰度 PSD。');
    }
    const colors = mode === 1 ? 1 : 3;
    if (channels < colors || channels > 56 || width === 0 || height === 0) throw corrupt();
    const pixels = width * height;
    if (width > MAX_SIDE || height > MAX_SIDE || pixels > MAX_PIXELS ||
        pixels * channels > MAX_COMPOSITE_BYTES) {
      throw new Error('PSD 合成图超出浏览器的预览尺寸限制。');
    }

    const colorData = section(view, 26);
    const resources = section(view, colorData.end);
    checkMergedImageResource(view, resources);
    const layersAndMasks = section(view, resources.end);
    const hasAlpha = hasMergedTransparency(view, layersAndMasks);
    if (hasAlpha && channels === colors) throw corrupt();
    requireBytes(layersAndMasks.end, 2, view.byteLength);
    const compression = view.getUint16(layersAndMasks.end);
    if (compression > 3) throw new Error('浏览器无法解码此 PSD 的压缩格式。');
    return { width, height, channels, colors, hasAlpha, pixels, compression, offset: layersAndMasks.end + 2 };
  }

  function decodePackBits(input, start, end, row) {
    let written = 0;
    while (start < end) {
      const control = input[start++];
      if (control === 128) continue;
      const literal = control < 128;
      const count = literal ? control + 1 : 257 - control;
      requireBytes(start, literal ? count : 1, end);
      requireBytes(written, count, row.length);
      if (literal) {
        row.set(input.subarray(start, start + count), written);
        start += count;
      } else {
        row.fill(input[start++], written, written + count);
      }
      written += count;
    }
    if (written !== row.length) throw corrupt();
  }

  function readPackBits(view, input, header) {
    const { width, height, channels, colors, hasAlpha, pixels, offset } = header;
    const visibleChannels = colors + Number(hasAlpha);
    const rowCount = height * channels;
    requireBytes(offset, rowCount * 2, input.length);
    const planes = new Uint8Array(pixels * visibleChannels);
    let source = offset + rowCount * 2;
    const row = new Uint8Array(width);
    for (let line = 0; line < rowCount; line++) {
      const length = view.getUint16(offset + line * 2);
      requireBytes(source, length, input.length);
      decodePackBits(input, source, source + length, row);
      if (line < height * visibleChannels) planes.set(row, line * width);
      source += length;
    }
    if (source !== input.length) throw corrupt();
    return planes;
  }

  async function readZip(bytes, expectedLength) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('此浏览器无法解码 ZIP 压缩的 PSD。');
    }
    const output = new Uint8Array(expectedLength);
    let offset = 0;
    // Limit each chunk handed to the native inflater before inspecting its output.
    const input = new ReadableStream({
      pull(controller) {
        if (offset === bytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(bytes.length, offset + ZIP_INPUT_CHUNK_BYTES);
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
      }
    });
    const stream = input.pipeThrough(new DecompressionStream('deflate')).getReader();
    try {
      let written = 0;
      while (true) {
        const { done, value } = await stream.read();
        if (done) break;
        requireBytes(written, value.length, output.length);
        output.set(value, written);
        written += value.length;
      }
      if (written !== expectedLength) throw corrupt();
      return output;
    } catch {
      await stream.cancel().catch(() => {});
      throw corrupt();
    } finally {
      stream.releaseLock();
    }
  }

  async function compositePlanes(view, header) {
    const bytes = new Uint8Array(view.buffer);
    const { compression, offset, pixels, channels, width } = header;
    const byteCount = pixels * channels;
    if (compression === 0) {
      if (bytes.length - offset !== byteCount) throw corrupt();
      return bytes.subarray(offset);
    }
    if (compression === 1) return readPackBits(view, bytes, header);

    const planes = await readZip(bytes.subarray(offset), byteCount);
    if (compression === 3) {
      // The 8-bit predictor stores differences between adjacent pixels within each row.
      for (let start = 0; start < planes.length; start += width) {
        for (let pixel = start + 1; pixel < start + width; pixel++) planes[pixel] += planes[pixel - 1];
      }
    }
    return planes;
  }

  function renderPng(header, planes) {
    const { width, height, pixels, colors, hasAlpha } = header;
    const canvas = document.createElement('canvas');
    try {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('浏览器无法创建 PSD 图像预览。');
      const image = context.createImageData(width, height);
      const rgba = image.data;
      const green = colors === 1 ? 0 : pixels;
      const blue = green * 2;
      const alpha = colors * pixels;
      for (let pixel = 0, target = 0; pixel < pixels; pixel++, target += 4) {
        const opacity = hasAlpha ? planes[alpha + pixel] : 255;
        rgba[target + 3] = opacity;
        if (opacity === 0) continue;
        rgba[target] = planes[pixel];
        rgba[target + 1] = planes[green + pixel];
        rgba[target + 2] = planes[blue + pixel];
        if (opacity < 255) {
          // Photoshop stores the merged color planes over white.
          const white = 255 - opacity;
          const scale = 255 / opacity;
          rgba[target] = (rgba[target] - white) * scale;
          rgba[target + 1] = (rgba[target + 1] - white) * scale;
          rgba[target + 2] = (rgba[target + 2] - white) * scale;
        }
      }
      context.putImageData(image, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('浏览器无法导出 PSD 图像预览。');
      return dataUrl;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  async function read(file) {
    if (!file || typeof file.arrayBuffer !== 'function' || !file.size) throw corrupt();
    if (file.size > MAX_FILE_BYTES) throw new Error('PSD 文件超过浏览器的 128 MiB 预览上限。');
    const view = new DataView(await file.arrayBuffer());
    const header = readHeader(view);
    const dataUrl = renderPng(header, await compositePlanes(view, header));
    const name = file.name || '未命名.psd';
    return { name, dataUrl, width: header.width, height: header.height, media: { kind: 'document', format: 'PSD', name } };
  }

  globalThis.CanvasPsd = Object.freeze({ isPsd, read });
})();
