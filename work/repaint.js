(() => {
  'use strict';

  function mount(overlay, rectangle, imageWidth, imageHeight, selectionChanged) {
    const scale = Math.min(1, 1536 / Math.max(imageWidth, imageHeight));
    const width = Math.max(1, Math.round(imageWidth * scale));
    const height = Math.max(1, Math.round(imageHeight * scale));
    overlay.width = width;
    overlay.height = height;
    const mask = document.createElement('canvas');
    mask.width = width;
    mask.height = height;
    const paint = overlay.getContext('2d');
    const selection = mask.getContext('2d', { alpha: false });
    if (!paint || !selection) throw new Error('浏览器无法打开重绘画笔。');

    let mode = 'brush';
    let diameter = 36;
    let hasSelection = false;
    let gesture = null;

    function markSelection() {
      if (hasSelection) return;
      hasSelection = true;
      selectionChanged(true);
    }

    function position(event, bounds) {
      return {
        x: Math.max(0, Math.min(width, (event.clientX - bounds.left) * width / bounds.width)),
        y: Math.max(0, Math.min(height, (event.clientY - bounds.top) * height / bounds.height)),
      };
    }

    function brush(from, to, size) {
      for (const [context, color] of [[selection, '#fff'], [paint, '#7dd6d4']]) {
        context.beginPath();
        if (from.x === to.x && from.y === to.y) {
          context.arc(to.x, to.y, size / 2, 0, 2 * Math.PI);
          context.fillStyle = color;
          context.fill();
        } else {
          context.moveTo(from.x, from.y);
          context.lineTo(to.x, to.y);
          context.lineCap = 'round';
          context.lineWidth = size;
          context.strokeStyle = color;
          context.stroke();
        }
      }
      markSelection();
    }

    function box(from, to) {
      return {
        x: Math.min(from.x, to.x), y: Math.min(from.y, to.y),
        w: Math.abs(from.x - to.x), h: Math.abs(from.y - to.y),
      };
    }

    function showRectangle(area) {
      rectangle.style.left = `${100 * area.x / width}%`;
      rectangle.style.top = `${100 * area.y / height}%`;
      rectangle.style.width = `${100 * area.w / width}%`;
      rectangle.style.height = `${100 * area.h / height}%`;
      rectangle.hidden = false;
    }

    overlay.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || gesture) return;
      const bounds = overlay.getBoundingClientRect();
      const start = position(event, bounds);
      gesture = { id: event.pointerId, mode, start, last: start, bounds, size: diameter * width / bounds.width };
      overlay.setPointerCapture(event.pointerId);
      if (mode === 'brush') brush(start, start, gesture.size);
      else showRectangle(box(start, start));
      event.preventDefault();
    });

    overlay.addEventListener('pointermove', (event) => {
      if (gesture?.id !== event.pointerId) return;
      const point = position(event, gesture.bounds);
      if (gesture.mode === 'brush') brush(gesture.last, point, gesture.size);
      else showRectangle(box(gesture.start, point));
      gesture.last = point;
    });

    function end(event, cancelled = false) {
      if (gesture?.id !== event.pointerId) return;
      if (!cancelled && gesture.mode === 'rectangle') {
        const { x, y, w, h } = box(gesture.start, position(event, gesture.bounds));
        if (w >= 1 && h >= 1) {
          selection.fillStyle = '#fff';
          selection.fillRect(x, y, w, h);
          paint.fillStyle = '#7dd6d4';
          paint.fillRect(x, y, w, h);
          markSelection();
        }
      }
      gesture = null;
      rectangle.hidden = true;
      if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId);
    }

    overlay.addEventListener('pointerup', end);
    overlay.addEventListener('pointercancel', (event) => end(event, true));
    overlay.addEventListener('lostpointercapture', (event) => end(event, true));

    function clear() {
      const pointer = gesture?.id;
      gesture = null;
      if (pointer !== undefined && overlay.hasPointerCapture(pointer)) overlay.releasePointerCapture(pointer);
      selection.fillStyle = '#000';
      selection.fillRect(0, 0, width, height);
      paint.clearRect(0, 0, width, height);
      rectangle.hidden = true;
      hasSelection = false;
      selectionChanged(false);
    }

    clear();
    return {
      setMode: (value) => { mode = value === 'rectangle' ? 'rectangle' : 'brush'; },
      setSize: (value) => { diameter = value; },
      clear,
      dataUrl: () => hasSelection ? mask.toDataURL('image/png') : '',
    };
  }

  function adoptPixels(original, candidate, effective, selection) {
    if (original.length!==candidate.length || effective.length*4!==original.length || selection.length!==effective.length) {
      throw new Error('底稿、候选和蒙版须使用同一像素网格。');
    }
    const output=original.slice();
    for (let i=0;i<effective.length;i++) {
      if (!effective[i] || !selection[i]) continue;
      const at=i*4;
      if (selection[i]===255) {
        output.set(candidate.subarray(at,at+4),at);
        continue;
      }
      const weight=selection[i]/255;
      const oldAlpha=original[at+3]*(1-weight), newAlpha=candidate[at+3]*weight;
      const alpha=oldAlpha+newAlpha;
      output[at+3]=alpha;
      if (alpha) for (let channel=0;channel<3;channel++) {
        output[at+channel]=(original[at+channel]*oldAlpha+candidate[at+channel]*newAlpha)/alpha;
      }
    }
    return output;
  }

  globalThis.CanvasRepaint = Object.freeze({ mount, adoptPixels });
})();
