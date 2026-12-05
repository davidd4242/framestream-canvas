(() => {
  'use strict';

  const videoTypes = new Map([
    ['mp4', 'video/mp4'],
    ['mov', 'video/quicktime'],
    ['webm', 'video/webm'],
    ['m4v', 'video/mp4'],
  ]);
  const maxVideoBytes = 128 * 1024 * 1024;
  const maxFrameDimension = 4096;

  function videoExtension(name) {
    return /\.([a-z0-9]+)$/i.exec(name || '')?.[1].toLowerCase();
  }

  function isVideo(file) {
    return /^video\//i.test(file?.type || '') || videoTypes.has(videoExtension(file?.name));
  }

  function frameIsReady(video) {
    return video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && !video.seeking;
  }

  function captureVideoFrame(video) {
    if (!frameIsReady(video)) throw new Error('视频帧尚未加载。');

    const scale = Math.min(1, maxFrameDimension / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器无法创建视频帧画布。');

    context.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    if (!dataUrl.startsWith('data:image/')) throw new Error('无法读取视频帧。');
    return { dataUrl, width, height, time: video.currentTime };
  }

  function waitForFrame(video, { begin, timeout, seek = false }) {
    return new Promise((resolve, reject) => {
      const events = seek ? ['seeked', 'loadeddata', 'canplay'] : ['loadeddata', 'canplay'];
      const timer = setTimeout(() => finish(new Error('读取视频帧超时。')), timeout);

      function finish(error) {
        clearTimeout(timer);
        for (const event of events) video.removeEventListener(event, check);
        video.removeEventListener('error', fail);
        if (error) reject(error);
        else resolve();
      }

      function check() {
        if (frameIsReady(video)) finish();
      }

      function fail() {
        finish(new Error('浏览器无法解码该视频。'));
      }

      for (const event of events) video.addEventListener(event, check);
      video.addEventListener('error', fail);
      try {
        begin();
        if (!seek) check();
      } catch (error) {
        finish(error);
      }
    });
  }

  async function extractFrame(blob, name) {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    const source = URL.createObjectURL(blob);

    try {
      await waitForFrame(video, { begin: () => { video.src = source; }, timeout: 8000 });
      const duration = Number.isFinite(video.duration) ? Math.max(0, video.duration) : 0;
      let frame = captureVideoFrame(video);
      const ranges = video.seekable;
      const seekableEnd = ranges.length ? ranges.end(ranges.length - 1) : 0;
      const sampleTime = (duration || seekableEnd) * 0.2;
      if (sampleTime > video.currentTime + 0.04) {
        try {
          await waitForFrame(video, { begin: () => { video.currentTime = sampleTime; }, timeout: 2500, seek: true });
          frame = captureVideoFrame(video);
        } catch {
          // Keep the first decoded frame if seeking is unavailable or too slow.
        }
      }

      const { dataUrl, width, height, time } = frame;
      return { name, dataUrl, width, height, media: { kind: 'video', blob, name, mime: blob.type, duration, time } };
    } finally {
      try {
        video.removeAttribute('src');
        video.load();
      } finally {
        URL.revokeObjectURL(source);
      }
    }
  }

  async function convertVideo(blob, extension) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const response = await fetch(`/convert-media?kind=video&ext=${extension}`, {
        method: 'POST',
        mode: 'same-origin',
        redirect: 'error',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: blob,
        signal: controller.signal,
      });
      if (!response.ok || Number(response.headers.get('Content-Length')) > maxVideoBytes) {
        throw new Error('无法转换该视频。');
      }

      const converted = await response.blob();
      if (!converted.size || converted.size > maxVideoBytes || converted.type !== 'video/mp4') {
        throw new Error('视频转换器没有返回有效的 MP4。');
      }
      return converted;
    } finally {
      clearTimeout(timer);
    }
  }

  async function readVideo(file) {
    if (!(file instanceof Blob) || !file.size) throw new Error('视频文件为空。');
    if (file.size > maxVideoBytes) throw new Error('视频文件超过 128 MB。');

    const extension = videoExtension(file.name);
    const name = file.name || '视频';
    const mime = /^video\//i.test(file.type) ? file.type : videoTypes.get(extension);
    const blob = mime && mime !== file.type ? file.slice(0, file.size, mime) : file;
    try {
      return await extractFrame(blob, name);
    } catch (nativeError) {
      const canConvert = videoTypes.has(extension) && globalThis.location?.protocol === 'http:'
        && globalThis.location.hostname === '127.0.0.1';
      if (canConvert) {
        try {
          return await extractFrame(await convertVideo(blob, extension), name);
        } catch {
          // Use one concise error for formats that both decoders reject.
        }
      }
      throw new Error(`${name} 无法读取。文件可能已损坏，或使用了不支持的编码。可尝试 H.264 MP4 或 WebM。`, { cause: nativeError });
    }
  }

  function durationText(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '—';
    const whole = Math.floor(seconds);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor(whole / 60) % 60;
    const remainder = String(whole % 60).padStart(2, '0');
    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
  }

  globalThis.CanvasMedia = Object.freeze({ isVideo, readVideo, captureVideoFrame, durationText });
})();
