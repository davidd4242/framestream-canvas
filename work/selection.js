(function () {
  'use strict';

  // Pure selection-mask helpers (magic wand, boolean ops, grow/shrink, outline).
  // A mask is a Uint8Array(width * height); 255 = selected, 0 = not selected
  // (any non-zero input value is treated as selected).
  //
  // Colour difference: CIE76 (Euclidean distance in CIE L*a*b*, D65). It is much cheaper than
  // CIEDE2000 and fast enough for 4000x4000 scans. Tolerance 0-100 maps directly to a maximum
  // delta E (tolerance 0 = identical colour only, 100 = almost everything).
  // Transparent pixels are first composited over a white background (in sRGB space), then compared.

  const modes = Object.freeze(['replace', 'add', 'subtract', 'intersect']);

  // sRGB 0..255 -> linear light 0..1
  const srgbToLinear = new Float64Array(256);
  for (let i = 0; i < 256; i += 1) {
    const c = i / 255;
    srgbToLinear[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  const labEpsilon = 216 / 24389;
  const labKappa = 24389 / 27;
  const whiteX = 0.95047;
  const whiteZ = 1.08883;

  function labF(t) {
    return t > labEpsilon ? Math.cbrt(t) : (labKappa * t + 16) / 116;
  }

  // r,g,b are (possibly fractional) sRGB values in 0..255; writes L,a,b into out[0..2].
  function toLab(r, g, b, out) {
    const lr = lin(r);
    const lg = lin(g);
    const lb = lin(b);
    const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / whiteX;
    const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
    const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / whiteZ;
    const fx = labF(x);
    const fy = labF(y);
    const fz = labF(z);
    out[0] = 116 * fy - 16;
    out[1] = 500 * (fx - fy);
    out[2] = 200 * (fy - fz);
  }

  function lin(v) {
    // Integer values use the lookup table; fractional (composited) values are computed directly.
    if (v === (v | 0)) return srgbToLinear[v];
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function validImage(image) {
    if (!image || !image.data) return false;
    const { width, height, data } = image;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return false;
    return data.length >= width * height * 4;
  }

  /**
   * Magic wand. Returns a fresh mask; never mutates `image`.
   * Out-of-bounds / non-finite seed or invalid image -> all-zero mask (size w*h when known).
   */
  function wandSelect(image, x, y, options) {
    const opts = options || {};
    const contiguous = opts.contiguous !== false;
    let tolerance = opts.tolerance === undefined ? 32 : Number(opts.tolerance);
    if (!Number.isFinite(tolerance)) tolerance = 32;
    tolerance = Math.min(100, Math.max(0, tolerance));

    const width = image && Number.isInteger(image.width) && image.width > 0 ? image.width : 0;
    const height = image && Number.isInteger(image.height) && image.height > 0 ? image.height : 0;
    const mask = new Uint8Array(width * height);
    if (!validImage(image)) return mask;
    const sx = Math.floor(Number(x));
    const sy = Math.floor(Number(y));
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx < 0 || sy < 0 || sx >= width || sy >= height) return mask;

    const data = image.data;
    const tol2 = tolerance * tolerance;
    const lab = [0, 0, 0];

    // Composite over white and convert to Lab (result in `lab`).
    function labAt(p) {
      const a = data[p + 3];
      if (a === 255) {
        toLab(data[p], data[p + 1], data[p + 2], lab);
      } else {
        const k = a / 255;
        const w = 255 * (1 - k);
        toLab(data[p] * k + w, data[p + 1] * k + w, data[p + 2] * k + w, lab);
      }
    }

    const seedP = (sy * width + sx) * 4;
    const seedKey = pixelKey(data, seedP);
    labAt(seedP);
    const sL = lab[0];
    const sA = lab[1];
    const sB = lab[2];

    // One-entry cache: flat regions and runs of the same colour skip the Lab conversion.
    let lastKey = seedKey;
    let lastResult = true;

    function matches(p) {
      const key = pixelKey(data, p);
      if (key === lastKey) return lastResult;
      let ok;
      if (key === seedKey) {
        ok = true;
      } else {
        labAt(p);
        const dl = lab[0] - sL;
        const da = lab[1] - sA;
        const db = lab[2] - sB;
        ok = dl * dl + da * da + db * db <= tol2;
      }
      lastKey = key;
      lastResult = ok;
      return ok;
    }

    if (!contiguous) {
      const total = width * height;
      for (let i = 0, p = 0; i < total; i += 1, p += 4) {
        if (matches(p)) mask[i] = 255;
      }
      return mask;
    }

    // Iterative scanline flood fill (4-connected). Stack holds (x, y) pairs of run seeds.
    let stack = new Int32Array(1024);
    let top = 0;
    function push(px, py) {
      if (top + 2 > stack.length) {
        const bigger = new Int32Array(stack.length * 2);
        bigger.set(stack);
        stack = bigger;
      }
      stack[top] = px;
      stack[top + 1] = py;
      top += 2;
    }

    push(sx, sy);
    while (top > 0) {
      top -= 2;
      const cx = stack[top];
      const cy = stack[top + 1];
      const row = cy * width;
      if (mask[row + cx] !== 0 || !matches((row + cx) * 4)) continue;

      let left = cx;
      while (left > 0 && mask[row + left - 1] === 0 && matches((row + left - 1) * 4)) left -= 1;
      let right = cx;
      while (right < width - 1 && mask[row + right + 1] === 0 && matches((row + right + 1) * 4)) right += 1;
      mask.fill(255, row + left, row + right + 1);

      for (let d = -1; d <= 1; d += 2) {
        const ny = cy + d;
        if (ny < 0 || ny >= height) continue;
        const nrow = ny * width;
        let inRun = false;
        for (let i = left; i <= right; i += 1) {
          const ok = mask[nrow + i] === 0 && matches((nrow + i) * 4);
          if (ok && !inRun) push(i, ny);
          inRun = ok;
        }
      }
    }
    return mask;
  }

  function pixelKey(data, p) {
    return ((data[p] * 256 + data[p + 1]) * 256 + data[p + 2]) * 256 + data[p + 3];
  }

  /** Combine a new selection `add` with `base` (null = no existing selection). */
  function combine(base, add, mode) {
    if (!modes.includes(mode)) throw new TypeError(`Unknown selection mode: ${mode}`);
    if (!add) throw new TypeError('combine: add mask is required');
    const n = add.length;
    const out = new Uint8Array(n);
    if (!base) {
      if (mode === 'replace' || mode === 'add') {
        for (let i = 0; i < n; i += 1) out[i] = add[i] ? 255 : 0;
      }
      return out; // subtract / intersect with nothing -> nothing
    }
    if (base.length !== n) throw new RangeError('combine: mask sizes differ');
    if (mode === 'replace') {
      for (let i = 0; i < n; i += 1) out[i] = add[i] ? 255 : 0;
    } else if (mode === 'add') {
      for (let i = 0; i < n; i += 1) out[i] = base[i] || add[i] ? 255 : 0;
    } else if (mode === 'subtract') {
      for (let i = 0; i < n; i += 1) out[i] = base[i] && !add[i] ? 255 : 0;
    } else {
      for (let i = 0; i < n; i += 1) out[i] = base[i] && add[i] ? 255 : 0;
    }
    return out;
  }

  function invert(mask) {
    const out = new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i += 1) out[i] = mask[i] ? 0 : 255;
    return out;
  }

  function checkSize(mask, width, height) {
    if (!mask || !Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0 || mask.length !== width * height) {
      throw new RangeError('mask size does not match width x height');
    }
  }

  // Square-element dilation of the pixels where (mask[i] !== 0) === want, radius r (Chebyshev).
  // Separable sliding window => O(w*h) regardless of r. Pixels outside the image never count.
  // Returns Uint8Array of 0/1.
  function dilate(mask, width, height, r, want) {
    const n = width * height;
    const tmp = new Uint8Array(n);
    // horizontal
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let c = 0;
      const init = Math.min(r, width - 1);
      for (let i = 0; i <= init; i += 1) if ((mask[row + i] !== 0) === want) c += 1;
      for (let x = 0; x < width; x += 1) {
        if (c > 0) tmp[row + x] = 1;
        const add = x + r + 1;
        if (add < width && (mask[row + add] !== 0) === want) c += 1;
        const rem = x - r;
        if (rem >= 0 && (mask[row + rem] !== 0) === want) c -= 1;
      }
    }
    // vertical, row-major friendly: keep a per-column counter over the window of rows
    const out = new Uint8Array(n);
    const cnt = new Int32Array(width);
    const init = Math.min(r, height - 1);
    for (let y = 0; y <= init; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) cnt[x] += tmp[row + x];
    }
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) if (cnt[x] > 0) out[row + x] = 1;
      const add = y + r + 1;
      if (add < height) {
        const arow = add * width;
        for (let x = 0; x < width; x += 1) cnt[x] += tmp[arow + x];
      }
      const rem = y - r;
      if (rem >= 0) {
        const rrow = rem * width;
        for (let x = 0; x < width; x += 1) cnt[x] -= tmp[rrow + x];
      }
    }
    return out;
  }

  function radius(px) {
    const r = Math.floor(Number(px));
    return Number.isFinite(r) && r > 0 ? r : 0;
  }

  /** Expand the selection by px pixels (square structuring element, radius px). */
  function grow(mask, width, height, px = 1) {
    checkSize(mask, width, height);
    const r = radius(px);
    const out = new Uint8Array(mask.length);
    if (r === 0) {
      for (let i = 0; i < out.length; i += 1) out[i] = mask[i] ? 255 : 0;
      return out;
    }
    const d = dilate(mask, width, height, Math.min(r, Math.max(width, height)), true);
    for (let i = 0; i < out.length; i += 1) out[i] = d[i] ? 255 : 0;
    return out;
  }

  /**
   * Contract the selection by px pixels (square structuring element). The image border does not
   * erode the selection: pixels outside the image are treated as selected (like Photoshop's Contract).
   */
  function shrink(mask, width, height, px = 1) {
    checkSize(mask, width, height);
    const r = radius(px);
    const out = new Uint8Array(mask.length);
    if (r === 0) {
      for (let i = 0; i < out.length; i += 1) out[i] = mask[i] ? 255 : 0;
      return out;
    }
    // erosion of selection == complement of dilation of the complement
    const d = dilate(mask, width, height, Math.min(r, Math.max(width, height)), false);
    for (let i = 0; i < out.length; i += 1) out[i] = d[i] ? 0 : 255;
    return out;
  }

  function isEmpty(mask) {
    for (let i = 0; i < mask.length; i += 1) if (mask[i]) return false;
    return true;
  }

  function count(mask) {
    let c = 0;
    for (let i = 0; i < mask.length; i += 1) if (mask[i]) c += 1;
    return c;
  }

  function bounds(mask, width, height) {
    checkSize(mask, width, height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        if (!mask[row + x]) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        maxY = y;
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }

  /**
   * Unit boundary segments between selected and unselected pixels (image border counts as
   * unselected). Int32Array of x1,y1,x2,y2 quadruples in pixel-corner coordinates.
   */
  function outlineSegments(mask, width, height) {
    checkSize(mask, width, height);
    function edges(emit) {
      for (let y = 0; y < height; y += 1) {
        const row = y * width;
        for (let x = 0; x < width; x += 1) {
          if (!mask[row + x]) continue;
          if (y === 0 || !mask[row - width + x]) emit(x, y, x + 1, y);
          if (y === height - 1 || !mask[row + width + x]) emit(x, y + 1, x + 1, y + 1);
          if (x === 0 || !mask[row + x - 1]) emit(x, y, x, y + 1);
          if (x === width - 1 || !mask[row + x + 1]) emit(x + 1, y, x + 1, y + 1);
        }
      }
    }
    let total = 0;
    edges(() => { total += 1; });
    const out = new Int32Array(total * 4);
    let o = 0;
    edges((x1, y1, x2, y2) => {
      out[o] = x1;
      out[o + 1] = y1;
      out[o + 2] = x2;
      out[o + 3] = y2;
      o += 4;
    });
    return out;
  }

  globalThis.CanvasSelection = Object.freeze({
    wandSelect, combine, invert, grow, shrink, isEmpty, count, bounds, outlineSegments,
  });
})();
