;(function () {
  'use strict';
  // 第 26 轮算法工作台：独立对话框，只依赖同源的 /art-coach/v26 接口。
  // 宿主调用 CanvasArtCoachTools.open({source, nodes, onImage, onError})；本模块不读写画布，只通过回调交付结果。
  const scope = typeof globalThis !== 'undefined' ? globalThis : window;
  const API = '/art-coach/v26';
  const RUN_TIMEOUT_MS = 10 * 60 * 1000;
  const STORE_KEY = 'canvas-art-coach-tools-v26';
  const SOURCE_DEFAULT_NAMES = ['source', 'character', 'generated', 'before', 'input'];
  const TYPES = ['image', 'mask', 'job', 'json', 'text', 'int', 'float', 'bool', 'choice', 'tuple', 'list'];
  const INPUT_TYPES = ['image', 'mask', 'job', 'json'];
  const WIDE_TYPES = ['image', 'mask', 'job', 'json', 'text', 'tuple', 'list'];
  const REPORT_LIMIT = 200000;
  const FILES_PAGE = 120;

  // ================= 纯函数（无 DOM，可在 node 中测试） =================
  const str = (value) => (typeof value === 'string' ? value : value == null ? '' : String(value));
  const extOf = (name) => { const match = /\.([a-z0-9]+)$/i.exec(str(name)); return match ? match[1].toLowerCase() : ''; };
  const baseName = (name) => str(name).split('/').pop();
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', json: 'application/json',
    txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv', yaml: 'text/yaml', yml: 'text/yaml', svg: 'image/svg+xml', zip: 'application/zip' };
  const guessType = (name) => MIME[extOf(name)] || 'application/octet-stream';
  // 绝对路径或带 .. 的相对名一律丢弃：既不能拿来取文件，也不该把本机路径显示出来。
  const unsafeName = (name) => !name || /^[\\/]/.test(name) || /^[a-z]:/i.test(name) || name.split(/[\\/]/).some((part) => part === '..') || /[\0]/.test(name);

  function normalizeField(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = str(raw.name).trim();
    if (!name) return null;
    let type = str(raw.type || 'text').toLowerCase();
    if (!TYPES.includes(type)) type = 'text';
    const field = { name, label: str(raw.label).trim() || name, type, required: raw.required === true, multiple: raw.multiple === true,
      help: typeof raw.help === 'string' ? raw.help : '' };
    if (raw.default !== undefined && raw.default !== null) field.default = raw.default;
    field.choices = Array.isArray(raw.choices) ? raw.choices.filter((value) => ['string', 'number', 'boolean'].includes(typeof value)) : [];
    if (field.type === 'choice' && !field.choices.length) field.type = 'text';
    const count = Math.round(Number(raw.count));
    field.count = field.type === 'tuple' ? (count >= 1 && count <= 16 ? count : Array.isArray(raw.default) && raw.default.length ? Math.min(16, raw.default.length) : 2) : 0;
    field.accepts = Array.isArray(raw.accepts) ? raw.accepts.map(str).filter(Boolean) : typeof raw.accepts === 'string' && raw.accepts ? [raw.accepts] : [];
    return field;
  }

  function normalizeOperation(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = str(raw.id).trim();
    if (!id) return null;
    const names = new Set();
    const fields = [];
    for (const item of Array.isArray(raw.fields) ? raw.fields : []) {
      const field = normalizeField(item);
      if (field && !names.has(field.name)) { names.add(field.name); fields.push(field); }
    }
    const exclusive = [];
    const claimed = new Set();
    for (const group of Array.isArray(raw.exclusive) ? raw.exclusive : []) {
      const members = [...new Set((Array.isArray(group?.fields) ? group.fields : []).map(str))].filter((name) => names.has(name) && !claimed.has(name));
      if (members.length === 1 && group.required === true) { fields.find((field) => field.name === members[0]).required = true; continue; }
      if (members.length < 2) continue;
      members.forEach((name) => claimed.add(name));
      exclusive.push({ fields: members, required: group.required === true });
    }
    return { id, label: str(raw.label).trim() || id, group: str(raw.group).trim() || '其他', description: str(raw.description),
      ready: raw.ready !== false, reason: str(raw.reason), fields, exclusive };
  }

  function normalizeStatus(raw) {
    const data = raw && typeof raw === 'object' ? raw : {};
    const operations = [];
    const ids = new Set();
    for (const item of Array.isArray(data.operations) ? data.operations : []) {
      const op = normalizeOperation(item);
      if (op && !ids.has(op.id)) { ids.add(op.id); operations.push(op); }
    }
    return { ready: data.ready !== false, reason: str(data.reason), version: str(data.version), operations };
  }

  function normalizeJob(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const jobId = str(raw.jobId).trim();
    if (!jobId) return null;
    const files = [];
    const seen = new Set();
    for (const file of Array.isArray(raw.files) ? raw.files : []) {
      const name = typeof file === 'string' ? file : str(file?.name);
      if (unsafeName(name) || seen.has(name)) continue;
      seen.add(name);
      const size = Number(file?.size);
      files.push({ name, type: str(file?.type) || guessType(name), size: Number.isFinite(size) && size >= 0 ? size : null });
    }
    let primary = typeof raw.primary === 'string' && !unsafeName(raw.primary) ? raw.primary : '';
    if (primary && !seen.has(primary)) files.unshift({ name: primary, type: 'image/png', size: null });
    const folders = [...new Set((Array.isArray(raw.folders) ? raw.folders : []).map(str).map((name) => name.replace(/\/+$/, '')))].filter((name) => !unsafeName(name));
    return { jobId, operation: str(raw.operation), label: str(raw.label) || str(raw.operation) || jobId, created: str(raw.created), files, folders, primary };
  }

  function normalizeJobs(raw) {
    const list = Array.isArray(raw?.jobs) ? raw.jobs : Array.isArray(raw) ? raw : [];
    const jobs = [];
    const ids = new Set();
    for (const item of list) {
      const job = normalizeJob(item);
      if (job && !ids.has(job.jobId)) { ids.add(job.jobId); jobs.push(job); }
    }
    const time = (job) => { const value = Date.parse(job.created); return Number.isFinite(value) ? value : -Infinity; };
    return jobs.map((job, index) => ({ job, index })).sort((a, b) => time(b.job) - time(a.job) || a.index - b.index).map((item) => item.job);
  }

  const groupsOf = (operations) => [...new Set(operations.map((op) => op.group))];
  const tokens = (query) => str(query).toLowerCase().split(/\s+/).filter(Boolean);
  function matchOperation(op, query) {
    const words = tokens(query);
    if (!words.length) return true;
    const hay = [op.label, op.id, op.group, op.description, ...op.fields.flatMap((field) => [field.label, field.name])].join(' ').toLowerCase();
    return words.every((word) => hay.includes(word));
  }
  // 搜索时跨分组查找；不搜索时按分组过滤。
  const filterOperations = (operations, { group = '*', query = '' } = {}) =>
    operations.filter((op) => (tokens(query).length ? true : group === '*' || op.group === group) && matchOperation(op, query));
  function matchJob(job, query) {
    const words = tokens(query);
    if (!words.length) return true;
    const hay = [job.label, job.operation, job.jobId, job.created, ...job.files.slice(0, 300).map((file) => file.name)].join(' ').toLowerCase();
    return words.every((word) => hay.includes(word));
  }
  const acceptsJob = (field, job) => Boolean(job) && (!field.accepts.length || field.accepts.includes(job.operation));
  const jobsFor = (field, jobs) => jobs.filter((job) => acceptsJob(field, job));
  const isPngFile = (file) => file.type === 'image/png' || (extOf(file.name) === 'png' && !/^image\//.test(file.type));
  const isImageFile = (file) => /^image\/(png|jpeg|webp|gif)$/.test(file.type) || (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extOf(file.name)) && !/^image\//.test(file.type));
  const isJsonFile = (file) => file.type === 'application/json' || /\+json$/.test(file.type) || extOf(file.name) === 'json';
  const isReportFile = (file) => isJsonFile(file) || /^text\//.test(file.type) || ['md', 'txt', 'csv', 'log', 'yaml', 'yml'].includes(extOf(file.name));
  function fileTag(name) {
    const lower = str(name).toLowerCase();
    if (/mask|蒙版|changed|alpha|diff|改动/.test(lower)) return '蒙版';
    if (/layer|图层|part/.test(lower)) return '图层';
    return '';
  }
  const fileUrl = (base, jobId, name) => str(base) + API + '/jobs/' + encodeURIComponent(jobId) + '/file?name=' + encodeURIComponent(name);
  const archiveUrl = (base, jobId) => str(base) + API + '/jobs/' + encodeURIComponent(jobId) + '/archive';

  function parseIntStrict(text) {
    const value = str(text).trim();
    if (!/^[+-]?\d+$/.test(value)) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : null;
  }
  function parseFloatStrict(text) {
    const value = str(text).trim();
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value)) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  function parseList(text) {
    const parts = str(text).split(/[\s,，;；]+/).filter(Boolean);
    const value = [];
    for (const part of parts) {
      const number = /^0x[0-9a-f]+$/i.test(part) ? parseInt(part, 16) : parseIntStrict(part);
      if (number === null || !Number.isSafeInteger(number)) return { error: '「' + part + '」不是整数；用逗号或空格分隔多个整数' };
      value.push(number);
    }
    return { value };
  }
  const looksNumeric = (text) => parseFloatStrict(text) !== null;
  function tupleKind(field, index) {
    const sample = Array.isArray(field.default) ? field.default[index] : undefined;
    return typeof sample === 'number' ? 'number' : typeof sample === 'string' ? 'string' : 'auto';
  }
  function parseTuple(field, parts) {
    const values = [];
    for (let index = 0; index < field.count; index++) {
      const text = str(parts[index]).trim();
      if (!text) return { error: '需要填满 ' + field.count + ' 项（第 ' + (index + 1) + ' 项为空）' };
      const kind = tupleKind(field, index);
      if (kind === 'number' || (kind === 'auto' && looksNumeric(text))) {
        const number = parseFloatStrict(text);
        if (number === null) return { error: '第 ' + (index + 1) + ' 项需要数字' };
        values.push(number);
      } else values.push(text);
    }
    return { value: values };
  }

  function defaultImageRef(field, ctx) {
    const sourceKey = ctx.sourceKey || '';
    if (SOURCE_DEFAULT_NAMES.includes(field.name.toLowerCase())) return sourceKey;
    if (!field.required) return '';
    const other = (ctx.images || []).find((image) => image.key !== sourceKey && image.origin === 'node');
    return other ? other.key : '';
  }

  function defaultRow(field, ctx, value = field.default) {
    switch (field.type) {
      case 'image': return { ref: defaultImageRef(field, ctx) };
      case 'mask': return { name: '', dataUrl: '', width: 0, height: 0, error: '' };
      case 'job': {
        const job = field.required ? jobsFor(field, ctx.jobs || [])[0] : null;
        return { jobId: job ? job.jobId : '', folder: '' };
      }
      case 'json': return { mode: 'upload', name: '', json: undefined, has: false, jobId: '', file: '', error: '' };
      case 'bool': return { checked: value === true };
      case 'choice': {
        const index = value === undefined ? -1 : field.choices.findIndex((choice) => String(choice) === String(value));
        return { index: index >= 0 ? String(index) : '' };
      }
      case 'tuple': {
        const list = Array.isArray(value) ? value : [];
        return { parts: Array.from({ length: field.count }, (_, index) => (list[index] === undefined || list[index] === null ? '' : String(list[index]))) };
      }
      case 'list': return { text: Array.isArray(value) ? value.join(', ') : '' };
      default: return { text: value !== undefined && value !== null && typeof value !== 'object' ? String(value) : '' };
    }
  }

  function defaultRows(field, ctx) {
    const value = field.default;
    if (field.multiple && Array.isArray(value) && value.length && (['tuple', 'list'].includes(field.type) ? Array.isArray(value[0]) : true)) {
      return value.map((item) => defaultRow(field, ctx, item));
    }
    return [defaultRow(field, ctx, field.multiple && Array.isArray(value) ? undefined : value)];
  }

  function defaultExclusive(op, ctx) {
    return op.exclusive.map((group) => {
      const members = group.fields.map((name) => op.fields.find((field) => field.name === name));
      const preset = members.find((field) => field.default !== undefined && !(field.type === 'bool' && field.default !== true));
      if (preset) return preset.name;
      if (!group.required) return '';
      const ready = members.find((field) => {
        const row = defaultRow({ ...field, required: true }, ctx);
        return !rowIsEmpty(field, row);
      });
      return (ready || members[0]).name;
    });
  }

  function createForm(op, ctx) {
    const values = {};
    const excl = defaultExclusive(op, ctx);
    const active = new Set(excl.filter(Boolean));
    for (const field of op.fields) {
      const inGroup = op.exclusive.some((group) => group.fields.includes(field.name));
      values[field.name] = defaultRows(inGroup && active.has(field.name) ? { ...field, required: true } : field, ctx);
    }
    return { values, excl, advOpen: false };
  }

  function rowIsEmpty(field, row) {
    if (!row) return true;
    if (row.error) return false;
    switch (field.type) {
      case 'image': return !row.ref;
      case 'mask': return !row.dataUrl;
      case 'job': return !row.jobId;
      case 'json': return row.mode === 'job' ? !(row.jobId && row.file) : !row.has;
      case 'bool': return false;
      case 'choice': return row.index === '' || row.index === undefined;
      case 'tuple': return (row.parts || []).every((part) => !str(part).trim());
      default: return !str(row.text).trim();
    }
  }

  function rowValue(field, row, ctx) {
    if (row.error) return { error: row.error };
    switch (field.type) {
      case 'image': {
        const dataUrl = ctx.resolveImage ? ctx.resolveImage(row.ref) : '';
        return dataUrl ? { value: { dataUrl } } : { error: '所选图片已不可用，请重新选择' };
      }
      case 'mask': return { value: { dataUrl: row.dataUrl } };
      case 'job': {
        const job = (ctx.jobs || []).find((item) => item.jobId === row.jobId);
        if (!job) return { error: '所选历史任务已不存在，请重新选择' };
        if (!acceptsJob(field, job)) return { error: '所选任务不是这一步可用的前序结果' };
        if (row.folder && !job.folders.includes(row.folder)) return { error: '所选子目录不在该任务中' };
        return { value: row.folder ? { jobId: row.jobId, folder: row.folder } : { jobId: row.jobId } };
      }
      case 'json': {
        if (row.mode === 'job') {
          const job = (ctx.jobs || []).find((item) => item.jobId === row.jobId);
          if (!job || !job.files.some((file) => file.name === row.file)) return { error: '所选历史文件已不存在，请重新选择' };
          return { value: { jobId: row.jobId, file: row.file } };
        }
        return { value: { json: row.json } };
      }
      case 'bool': return { value: Boolean(row.checked) };
      case 'int': {
        const number = parseIntStrict(row.text);
        return number === null ? { error: '需要整数' } : { value: number };
      }
      case 'float': {
        const number = parseFloatStrict(row.text);
        return number === null ? { error: '需要数字' } : { value: number };
      }
      case 'choice': {
        const index = Number(row.index);
        return Number.isInteger(index) && index >= 0 && index < field.choices.length ? { value: field.choices[index] } : { error: '请重新选择' };
      }
      case 'tuple': return parseTuple(field, row.parts || []);
      case 'list': return parseList(row.text);
      default: return { value: str(row.text).trim() };
    }
  }

  function missingProblem(field, ctx, operations) {
    if (field.type === 'job' && !jobsFor(field, ctx.jobs || []).length) {
      const jump = field.accepts.filter((id) => (operations || []).some((op) => op.id === id));
      return { kind: 'missing', field: field.name, jump, message: '「' + field.label + '」还没有可用的前序结果' + (jump.length ? '，请先运行下面的操作' : '') };
    }
    const verb = field.type === 'image' ? '未选择图片' : field.type === 'mask' ? '未上传蒙版' : field.type === 'job' ? '未选择历史任务' : field.type === 'json' ? '未提供 JSON' : field.type === 'choice' ? '未选择' : '未填写';
    return { kind: 'missing', field: field.name, message: '「' + field.label + '」' + verb };
  }

  // 把表单状态转换成 POST /run 的 inputs；未填的可选字段省略，互斥组只提交被选中的一项。
  function collectInputs(op, form, ctx, operations) {
    const inputs = {};
    const problems = [];
    const groupOf = new Map();
    op.exclusive.forEach((group, index) => group.fields.forEach((name) => groupOf.set(name, index)));
    op.exclusive.forEach((group, index) => {
      if (group.required && !form.excl[index]) {
        const labels = group.fields.map((name) => op.fields.find((field) => field.name === name).label);
        problems.push({ kind: 'missing', field: group.fields[0], group: index, message: '「' + labels.join(' / ') + '」需要选择其中一项' });
      }
    });
    for (const field of op.fields) {
      const groupIndex = groupOf.get(field.name);
      let needed = field.required;
      if (groupIndex !== undefined) {
        if (form.excl[groupIndex] !== field.name) continue;
        needed = true;
        if (field.type === 'bool' && !field.multiple) { inputs[field.name] = true; continue; }
      }
      const rows = form.values[field.name] || [];
      if (field.type === 'bool' && !field.multiple) {
        const checked = Boolean(rows[0]?.checked);
        // 勾选时提交 true；默认为 true 而被取消时明确提交 false；默认 false 未勾选则省略。
        if (checked || field.default === true) inputs[field.name] = checked;
        continue;
      }
      const values = [];
      let invalid = false;
      rows.forEach((row, index) => {
        if (rowIsEmpty(field, row)) return;
        const result = rowValue(field, row, ctx);
        if (result.error) {
          invalid = true;
          problems.push({ kind: 'invalid', field: field.name, row: index, message: '「' + field.label + '」' + (field.multiple ? '第 ' + (index + 1) + ' 项：' : '') + result.error });
        } else values.push(result.value);
      });
      if (values.length) inputs[field.name] = field.multiple ? values : values[0];
      else if (needed && !invalid) problems.push(missingProblem(field, ctx, operations));
    }
    return { inputs, problems };
  }

  function orderFields(op) {
    const groupOf = new Map();
    op.exclusive.forEach((group, index) => group.fields.forEach((name) => groupOf.set(name, index)));
    const primary = [];
    const advanced = [];
    const placed = new Set();
    const few = op.fields.length <= 4;
    for (const field of op.fields) {
      const index = groupOf.get(field.name);
      if (index !== undefined) {
        if (!placed.has(index)) { placed.add(index); primary.push({ kind: 'excl', index }); }
        continue;
      }
      (few || field.required || INPUT_TYPES.includes(field.type) ? primary : advanced).push({ kind: 'field', field });
    }
    if (advanced.length && advanced.length <= 2) primary.push(...advanced.splice(0));
    return { primary, advanced };
  }

  // 报告里出现的本机用户目录替换成 ~，避免把本机路径展示出来。
  const redactPaths = (text) => str(text)
    .replace(/\/(?:Users|home)\/[^/\s"'<>]+/g, '~')
    .replace(/[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\\/\s"'<>]+/g, '~');

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }
  function formatTime(iso, now = new Date()) {
    const time = Date.parse(iso);
    if (!Number.isFinite(time)) return str(iso);
    const date = new Date(time);
    const pad = (value) => String(value).padStart(2, '0');
    const day = date.toDateString() === now.toDateString() ? '今天 ' : (date.getFullYear() !== now.getFullYear() ? date.getFullYear() + '-' : '') + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ';
    return day + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }
  const formatElapsed = (ms) => { const seconds = Math.max(0, Math.floor(ms / 1000)); return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'); };
  function jsonSummary(value) {
    if (Array.isArray(value)) return '数组 · ' + value.length + ' 项';
    if (value && typeof value === 'object') return '对象 · ' + Object.keys(value).length + ' 个键';
    return typeof value;
  }

  // ================= DOM =================
  const ICONS = {
    close: 'm6 6 12 12M18 6 6 18', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 3-4.2-4.2', upload: 'M12 15V3m-4 4 4-4 4 4M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5',
    download: 'M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4', image: 'M3 5h18v14H3zm0 11 5-5 5 5 3-3 5 5m-6-9h.01', history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-4v4h4M12 8v5l3 2',
    wand: 'm4 20 10-10M13 7l4 4M18 3v4M16 5h4M7 4v3M5.5 5.5h3M20 14v3M18.5 15.5h3', stop: 'M7 7h10v10H7z', play: 'M8 5v14l11-7z', retry: 'M4 4v6h6M20 20v-6h-6M5.6 15a8 8 0 0 0 13.4 2M18.4 9A8 8 0 0 0 5 7',
    plus: 'M12 5v14M5 12h14', trash: 'M4 6h16m-14 0 1 14h10l1-14M9 6V3h6v3m-5 4v6m4-6v6', back: 'm15 6-6 6 6 6', arrow: 'M4 12h15m-6-6 6 6-6 6',
    output: 'M3 7h18v13H3zM8 4h8m-9 11 3 3 6-6', document: 'M6 3h8l4 4v14H6V3zm8 0v5h4M9 12h6m-6 4h6', folder: 'M3 6h7l2 2h9v11H3z', chevron: 'm7 10 5 5 5-5',
    alert: 'M12 3 2 20h20L12 3zm0 6v5m0 3h.01',
  };
  const iconSvg = (name) => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (ICONS[name] || ICONS.image) + '"></path></svg>';

  function h(tag, props, ...children) {
    const element = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (typeof value === 'boolean' && key.startsWith('aria-')) { element.setAttribute(key, String(value)); continue; }
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class') element.className = value;
        else if (key === 'text') element.textContent = value;
        else if (key === 'icon') element.insertAdjacentHTML('afterbegin', iconSvg(value));
        else if (key === 'data') { for (const [name, item] of Object.entries(value)) if (item !== null && item !== undefined) element.dataset[name] = String(item); }
        else element.setAttribute(key, value === true ? '' : String(value));
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false || child === '') continue;
      element.append(child instanceof Node ? child : String(child));
    }
    return element;
  }
  const button = (label, act, { data, ...rest } = {}) => h('button', { type: 'button', class: 'button', ...rest, data: { act, ...(data || {}) } }, label);

  let S = null;

  function readStore() {
    try { const value = JSON.parse(scope.localStorage?.getItem(STORE_KEY) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
  }
  function writeStore(patch) {
    try { scope.localStorage?.setItem(STORE_KEY, JSON.stringify({ ...readStore(), ...patch })); } catch { /* 本机存储可选 */ }
  }

  function friendlyError(error, fallback) {
    if (error?.name === 'AbortError') return error;
    if (error instanceof TypeError) return new Error('无法连接本机算法服务，请确认本机预览正在运行');
    return error instanceof Error ? error : new Error(str(error) || fallback);
  }
  async function readJson(response) {
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* 下面按状态码报错 */ }
    if (!response.ok) throw new Error(str(data?.error) || '请求失败（HTTP ' + response.status + '）');
    if (data === null || typeof data !== 'object') throw new Error('本机算法服务返回的不是 JSON');
    if (data.error) throw new Error(str(data.error));
    return data;
  }
  async function getJson(session, path, signal) {
    try { return await readJson(await fetch(session.base + API + path, { headers: { Accept: 'application/json' }, signal })); }
    catch (error) { throw friendlyError(error, '读取失败'); }
  }
  const readAsDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(str(reader.result));
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsDataURL(blob);
  });
  function imageSize(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error('无法解码这张图片'));
      image.src = dataUrl;
    });
  }

  function report(error) {
    if (!S) return;
    try { S.onError?.(error); } catch { /* 宿主回调出错不影响面板 */ }
  }
  function setMessage(text, tone = '') {
    if (!S) return;
    S.message = { text, tone };
    renderFoot();
  }

  // ---------- 会话 ----------
  function buildImages(source, nodes) {
    const images = [];
    const seen = new Set();
    const add = (node, origin) => {
      if (!node || typeof node !== 'object') return;
      const dataUrl = str(node.dataUrl);
      if (!/^data:image\/(?!svg)[\w.+-]+[;,]/i.test(dataUrl)) return;
      const key = 'node:' + str(node.id || images.length);
      if (seen.has(key)) return;
      seen.add(key);
      images.push({ key, origin, name: str(node.name).trim() || '图片', dataUrl, width: Number(node.width) || 0, height: Number(node.height) || 0 });
    };
    add(source, 'node');
    for (const node of Array.isArray(nodes) ? nodes : []) add(node, 'node');
    return images;
  }

  function ctxOf(session = S) {
    return { sourceKey: session.sourceKey, images: session.images, jobs: session.jobs,
      resolveImage: (key) => session.images.find((image) => image.key === key)?.dataUrl || '' };
  }
  const currentOp = () => (S && S.opId ? S.operations.find((op) => op.id === S.opId) : null);
  function formFor(op) {
    if (!S.forms.has(op.id)) S.forms.set(op.id, createForm(op, ctxOf()));
    return S.forms.get(op.id);
  }

  function open(options = {}) {
    if (typeof document === 'undefined') throw new Error('算法工作台需要在浏览器中打开');
    const source = options.source;
    const onError = typeof options.onError === 'function' ? options.onError : null;
    if (!source || !/^data:image\//i.test(str(source.dataUrl))) {
      const error = new Error('请先选中一张已就绪的位图');
      try { onError?.(error); } catch { /* ignore */ }
      return null;
    }
    if (S) close(true);
    const store = readStore();
    const images = buildImages(source, options.nodes);
    S = {
      base: typeof options.base === 'string' ? options.base.replace(/\/+$/, '') : '',
      source: { id: str(source.id), name: str(source.name).trim() || '源图', width: Number(source.width) || 0, height: Number(source.height) || 0, dataUrl: str(source.dataUrl) },
      sourceKey: images[0]?.key || '',
      images, imports: 0,
      onImage: typeof options.onImage === 'function' ? options.onImage : null,
      onError,
      status: null, loadState: 'loading', loadError: '',
      operations: [], jobs: [], jobsState: 'loading', jobsError: '',
      tab: store.tab === 'jobs' ? 'jobs' : 'ops', group: typeof store.group === 'string' ? store.group : '*', query: '',
      recent: Array.isArray(store.recent) ? store.recent.map(str).slice(0, 8) : [],
      opId: '', jobId: '', detail: 'empty', view: 'list',
      forms: new Map(), result: null, running: null, confirmClose: false, message: { text: '', tone: '' }, done: null,
      pending: null, loads: new AbortController(), reportLoads: null,
    };
    mount();
    load();
    return { close: () => close(), get element() { return S?.dialog || null; } };
  }

  function mount() {
    const dialog = h('dialog', { id: 'art-coach-tools', class: 'act-dialog', 'aria-labelledby': 'act-title' });
    const head = h('header', { class: 'dialog-head act-head' });
    const banner = h('div', { class: 'act-banner', hidden: true });
    const main = h('div', { class: 'act-main', data: { view: 'list' } });
    const browser = h('aside', { class: 'act-browser', 'aria-label': '操作与历史任务' });
    const detail = h('section', { class: 'act-detail', 'aria-label': '详情' });
    const scroll = h('div', { class: 'act-scroll', tabindex: '-1' });
    const foot = h('footer', { class: 'act-foot' });
    const file = h('input', { type: 'file', id: 'act-file', class: 'act-file', hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
    detail.append(scroll, foot);
    main.append(browser, detail);
    dialog.append(head, banner, main, file);
    Object.assign(S, { dialog, head, banner, main, browser, detail, scroll, foot, file });
    dialog.addEventListener('click', onClick);
    dialog.addEventListener('input', onInput);
    dialog.addEventListener('change', onChange);
    dialog.addEventListener('keydown', onKey);
    dialog.addEventListener('toggle', onToggle, true);
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); requestClose(); });
    dialog.addEventListener('close', () => { if (S && S.dialog === dialog) close(true); });
    file.addEventListener('change', onFile);
    (document.getElementById('app') || document.body).append(dialog);
    renderAll();
    dialog.showModal();
    S.browser.querySelector('.act-search')?.focus();
  }

  async function load() {
    const session = S;
    session.loadState = 'loading';
    session.jobsState = 'loading';
    renderAll();
    const signal = session.loads.signal;
    const jobs = loadJobs(session);
    try {
      const status = normalizeStatus(await getJson(session, '/status', signal));
      if (S !== session) return;
      session.status = status;
      session.operations = status.operations;
      session.loadState = 'ok';
      if (session.group !== '*' && !groupsOf(status.operations).includes(session.group)) session.group = '*';
      const remembered = readStore().op;
      if (!session.opId && session.detail === 'empty' && remembered && status.operations.some((op) => op.id === remembered)) {
        session.opId = remembered;
        session.detail = 'form';
      }
    } catch (error) {
      if (S !== session || error.name === 'AbortError') return;
      session.loadState = 'error';
      session.loadError = error.message;
      report(error);
    }
    await jobs;
    if (S === session) renderAll();
  }

  async function loadJobs(session = S) {
    session.jobsState = 'loading';
    if (S === session && session.loadState !== 'loading') renderBrowser();
    try {
      const jobs = normalizeJobs(await getJson(session, '/jobs', session.loads.signal));
      if (S !== session) return;
      session.jobs = jobs;
      session.jobsState = 'ok';
      session.jobsError = '';
    } catch (error) {
      if (S !== session || error.name === 'AbortError') return;
      session.jobsState = 'error';
      session.jobsError = error.message;
    }
    if (S === session && session.loadState !== 'loading') { renderBrowser(); if (session.detail === 'form') renderDetail(); }
  }

  function requestClose() {
    if (!S) return;
    if (S.running) { S.confirmClose = true; renderBanner(); S.banner.querySelector('[data-act="confirm-close"]')?.focus(); return; }
    close();
  }

  function close(silent) {
    const session = S;
    if (!session) return;
    S = null;
    session.loads.abort();
    session.reportLoads?.abort();
    if (session.running) { session.running.cancelled = true; session.running.controller.abort(); clearTimeout(session.running.timer); clearInterval(session.running.tick); }
    if (session.dialog.open) { try { session.dialog.close(); } catch { /* 已关闭 */ } }
    session.dialog.remove();
    void silent;
  }

  // ---------- 渲染 ----------
  function renderAll() { renderHead(); renderBanner(); renderBrowser(); renderDetail(); renderFoot(); }

  function renderHead() {
    const { source, status } = S;
    S.head.replaceChildren(
      h('div', { class: 'act-title' }, h('strong', { id: 'act-title' }, '算法工作台'),
        h('span', { class: 'badge', title: status?.version ? '算法版本 ' + status.version : '第 26 轮算法' }, 'v26')),
      h('div', { class: 'act-src', title: '当前源图：' + source.name },
        h('img', { src: source.dataUrl, alt: '' }), h('span', null, source.name), source.width && source.height ? h('small', null, source.width + ' × ' + source.height) : null),
      h('button', { type: 'button', class: 'icon-button', data: { act: 'close' }, 'aria-label': '关闭算法工作台', title: '关闭（Esc）', icon: 'close' }),
    );
  }

  function renderBanner() {
    const banner = S.banner;
    banner.replaceChildren();
    banner.className = 'act-banner';
    if (S.confirmClose && S.running) {
      banner.classList.add('warn');
      banner.setAttribute('role', 'alertdialog');
      banner.append(h('p', null, '「' + S.running.label + '」仍在运行。关闭会中止这次任务。'),
        h('div', { class: 'act-banner-actions' }, button('继续等待', 'keep-open'), button('中止并关闭', 'confirm-close', { class: 'button act-danger' })));
    } else if (S.loadState === 'error') {
      banner.classList.add('bad');
      banner.setAttribute('role', 'alert');
      banner.append(h('p', null, '读取算法列表失败：' + S.loadError), h('div', { class: 'act-banner-actions' }, button('重试', 'retry-load', { icon: 'retry' })));
    } else if (S.status && !S.status.ready) {
      banner.classList.add('warn');
      banner.setAttribute('role', 'status');
      banner.append(h('p', null, '本机第 26 轮算法环境未就绪' + (S.status.reason ? '：' + S.status.reason : '') + '。可以浏览参数与历史任务，但暂时不能运行。'));
    }
    banner.hidden = !banner.childNodes.length;
  }

  // 搜索框只建一次，不随列表重建（输入法组字期间替换输入框会打断中文输入）。
  function renderBrowser() {
    const browser = S.browser;
    if (!S.browseBody) {
      S.browseTabs = h('div', { class: 'seg act-tabs', role: 'tablist', 'aria-label': '浏览' });
      S.browseSearch = h('input', { type: 'search', class: 'act-search', data: { input: 'search' }, 'aria-label': '搜索', autocomplete: 'off', enterkeyhint: 'search' });
      S.browseBody = h('div', { class: 'act-browse-body' });
      browser.append(S.browseTabs, h('label', { class: 'act-searchbox' }, h('span', { class: 'act-ico', icon: 'search' }), S.browseSearch), S.browseBody);
    }
    S.browseTabs.replaceChildren(
      h('button', { type: 'button', role: 'tab', 'aria-selected': S.tab === 'ops', 'aria-pressed': S.tab === 'ops', data: { act: 'tab', value: 'ops' } }, '操作' + (S.operations.length ? ' ' + S.operations.length : '')),
      h('button', { type: 'button', role: 'tab', 'aria-selected': S.tab === 'jobs', 'aria-pressed': S.tab === 'jobs', data: { act: 'tab', value: 'jobs' } }, '历史任务' + (S.jobs.length ? ' ' + S.jobs.length : '')));
    S.browseSearch.placeholder = S.tab === 'ops' ? '搜索操作、参数（按 / 聚焦）' : '搜索任务、文件名';
    if (S.browseSearch.value !== S.query) S.browseSearch.value = S.query;
    const top = S.browseBody.querySelector('.act-list')?.scrollTop || 0;
    S.browseBody.replaceChildren(...(S.tab === 'ops' ? browseOps() : browseJobs()));
    const list = S.browseBody.querySelector('.act-list');
    if (list) list.scrollTop = top;
  }

  function browseOps() {
    if (S.loadState === 'loading') return [h('p', { class: 'act-note', role: 'status' }, h('span', { class: 'act-spin' }), '正在读取算法列表…')];
    if (S.loadState === 'error') return [h('p', { class: 'act-note' }, '算法列表不可用。'), button('重新读取', 'retry-load', { icon: 'retry' })];
    const ops = S.operations;
    const searching = tokens(S.query).length > 0;
    const parts = [];
    if (!searching) {
      const recent = S.recent.map((id) => ops.find((op) => op.id === id)).filter(Boolean).slice(0, 4);
      const quick = recent.length ? recent : groupsOf(ops).map((group) => ops.find((op) => op.group === group && op.ready)).filter(Boolean).slice(0, 4);
      if (quick.length) {
        parts.push(h('div', { class: 'act-quick', role: 'group', 'aria-label': '常用' }, h('span', { class: 'act-mini' }, recent.length ? '最近用过' : '常用入口'),
          ...quick.map((op) => h('button', { type: 'button', class: 'act-chip', data: { act: 'op', value: op.id }, 'aria-current': op.id === S.opId && S.detail === 'form' ? 'true' : null, title: op.description || op.label }, op.label))));
      }
      parts.push(h('div', { class: 'act-chips act-groups', role: 'tablist', 'aria-label': '分组' },
        ...['*', ...groupsOf(ops)].map((group) => h('button', { type: 'button', role: 'tab', class: 'act-chip', 'aria-selected': S.group === group, 'aria-pressed': S.group === group, data: { act: 'group', value: group } },
          group === '*' ? '全部' : group, h('small', null, String(group === '*' ? ops.length : ops.filter((op) => op.group === group).length))))));
    }
    const list = filterOperations(ops, { group: S.group, query: S.query });
    const box = h('div', { class: 'act-list', role: 'list', 'aria-label': '操作' });
    if (searching) box.append(h('p', { class: 'act-mini' }, '在全部分组中找到 ' + list.length + ' 项'));
    let lastGroup = null;
    for (const op of list) {
      if (!searching && S.group === '*' && op.group !== lastGroup) { lastGroup = op.group; box.append(h('h4', { class: 'act-gh' }, op.group)); }
      box.append(h('button', { type: 'button', role: 'listitem', class: 'act-item', data: { act: 'op', value: op.id }, 'aria-current': op.id === S.opId && S.detail === 'form' ? 'true' : null },
        h('span', { class: 'act-item-top' }, h('strong', null, op.label), searching ? h('span', { class: 'act-tag' }, op.group) : null,
          !op.ready ? h('span', { class: 'act-flag', title: op.reason || '未就绪' }, '未就绪') : null),
        op.description ? h('small', null, op.description) : null));
    }
    if (!list.length) box.append(h('p', { class: 'act-note' }, ops.length ? '没有匹配的操作，换个关键词试试。' : '后端没有提供可用操作。'));
    parts.push(box);
    return parts;
  }

  function browseJobs() {
    const parts = [];
    const head = h('div', { class: 'act-jobs-head' }, h('span', { class: 'act-mini' }, S.jobsState === 'loading' ? '正在读取…' : '共 ' + S.jobs.length + ' 个任务 · 最新在前'),
      h('button', { type: 'button', class: 'icon-button', data: { act: 'refresh-jobs' }, 'aria-label': '刷新历史任务', title: '刷新', icon: 'retry', disabled: S.jobsState === 'loading' }));
    parts.push(head);
    if (S.jobsState === 'error') parts.push(h('p', { class: 'act-note act-bad' }, '读取历史任务失败：' + S.jobsError));
    const list = S.jobs.filter((job) => matchJob(job, S.query));
    const box = h('div', { class: 'act-list', role: 'list', 'aria-label': '历史任务' });
    for (const job of list) {
      box.append(h('button', { type: 'button', role: 'listitem', class: 'act-item act-job', data: { act: 'job', value: job.jobId }, 'aria-current': job.jobId === S.jobId && S.detail === 'result' ? 'true' : null },
        h('span', { class: 'act-jthumb' }, job.primary ? h('img', { src: fileUrl(S.base, job.jobId, job.primary), alt: '', loading: 'lazy' }) : h('span', { class: 'act-ico', icon: 'document' })),
        h('span', { class: 'act-jtext' }, h('strong', null, job.label), h('small', null, [formatTime(job.created), job.files.length + ' 个文件'].filter(Boolean).join(' · ')))));
    }
    if (S.jobsState !== 'loading' && !list.length) box.append(h('p', { class: 'act-note' }, S.jobs.length ? '没有匹配的任务。' : '还没有历史任务。运行一个操作后会出现在这里。'));
    parts.push(box);
    return parts;
  }

  function renderDetail() {
    const top = S.scroll.scrollTop;
    const keep = S.detail === S.renderedDetail && (S.detail === 'form' ? S.opId : S.jobId) === S.renderedKey;
    S.scroll.replaceChildren();
    if (S.detail === 'form' && currentOp()) renderForm(currentOp());
    else if (S.detail === 'result' && S.jobs.some((job) => job.jobId === S.jobId)) renderResult(S.jobs.find((job) => job.jobId === S.jobId));
    else renderWelcome();
    S.renderedDetail = S.detail;
    S.renderedKey = S.detail === 'form' ? S.opId : S.jobId;
    S.scroll.scrollTop = keep ? top : 0;
    S.main.dataset.view = S.view;
    if (!keep && S.dialog.open) globalThis.CanvasSpring?.swap(S.scroll, { x: 40 });
  }

  function renderWelcome() {
    S.detail = 'empty';
    const parts = [h('div', { class: 'act-welcome' }, h('span', { class: 'act-ico act-big', icon: 'wand' }), h('h3', null, '选择一个算法操作'),
      h('p', null, '左侧按分组浏览或搜索。运行结果会保存在「历史任务」里，可预览图片、蒙版与报告，选 PNG 回填到画布，也可以作为下一步的输入继续处理。'),
      S.loadState === 'loading' ? h('p', { class: 'act-note', role: 'status' }, h('span', { class: 'act-spin' }), '正在读取…') : null)];
    S.scroll.append(...parts);
  }

  function fieldShell(field, content, options = {}) {
    const wide = options.wide ?? (WIDE_TYPES.includes(field.type) || field.multiple);
    return h('div', { class: 'act-field' + (wide ? ' wide' : ''), data: { field: field.name } },
      options.noLabel ? null : h('div', { class: 'act-label' }, h('span', null, field.label), field.required || options.required ? h('small', { class: 'act-req' }, '必填') : h('small', null, '可选'),
        h('small', { class: 'act-miss', hidden: true }, '未填')),
      content,
      field.help ? h('p', { class: 'act-help' }, field.help) : null,
      h('p', { class: 'act-ferr', role: 'alert', hidden: true }));
  }

  function renderForm(op) {
    const form = formFor(op);
    const running = S.running && S.running.opId === op.id;
    const { primary, advanced } = orderFields(op);
    const head = h('div', { class: 'act-dhead' },
      h('button', { type: 'button', class: 'button subtle act-back', data: { act: 'back' }, icon: 'back' }, '操作列表'),
      h('div', { class: 'act-dtitle' }, h('span', { class: 'act-tag' }, op.group), h('h3', null, op.label),
        h('button', { type: 'button', class: 'button subtle act-reset', data: { act: 'reset-form' }, title: '把这个操作的参数恢复为默认值' }, '恢复默认')),
      op.description ? h('p', { class: 'act-desc' }, op.description) : null);
    const missing = h('div', { class: 'act-missing', role: 'status', 'aria-live': 'polite', hidden: true });
    const fieldset = h('fieldset', { class: 'act-form', disabled: running ? true : null, 'aria-label': op.label + ' 参数' });
    const grid = h('div', { class: 'act-fields' });
    for (const item of primary) grid.append(item.kind === 'excl' ? renderExclusive(op, form, item.index) : renderField(op, item.field, form));
    fieldset.append(grid);
    if (advanced.length) {
      const changed = advanced.filter((item) => isModified(item.field, form)).length;
      const details = h('details', { class: 'act-adv', open: form.advOpen ? true : null, data: { adv: op.id } },
        h('summary', null, h('span', { class: 'act-ico', icon: 'chevron' }), '高级参数', h('small', null, advanced.length + ' 项' + (changed ? ' · 已改 ' + changed + ' 项' : ' · 均为默认'))),
        h('div', { class: 'act-fields' }, ...advanced.map((item) => renderField(op, item.field, form))));
      fieldset.append(details);
    }
    if (!op.fields.length) fieldset.append(h('p', { class: 'act-note' }, '这个操作没有参数，直接运行即可（使用当前源图由后端决定）。'));
    S.scroll.append(head, missing, fieldset);
    validate();
  }

  function renderExclusive(op, form, index) {
    const group = op.exclusive[index];
    const members = group.fields.map((name) => op.fields.find((field) => field.name === name));
    const active = form.excl[index] || '';
    const activeField = members.find((field) => field.name === active);
    const seg = h('div', { class: 'seg act-excl-seg', role: 'radiogroup', 'aria-label': members.map((field) => field.label).join(' / ') + '（只能选一项）' },
      ...members.map((field) => h('button', { type: 'button', role: 'radio', 'aria-checked': active === field.name, 'aria-pressed': active === field.name, data: { act: 'excl', excl: index, value: field.name } }, field.label)),
      group.required ? null : h('button', { type: 'button', role: 'radio', 'aria-checked': !active, 'aria-pressed': !active, data: { act: 'excl', excl: index, value: '' } }, '都不用'));
    const box = h('div', { class: 'act-excl act-field wide', data: { excl: index, field: group.fields[0] } },
      h('div', { class: 'act-label' }, h('span', null, members.length === 2 ? '二选一' : members.length + ' 选一'), h('small', { class: group.required ? 'act-req' : null }, group.required ? '必选一项' : '可选'),
        h('small', { class: 'act-miss', hidden: true }, '未选')),
      seg,
      h('p', { class: 'act-help' }, '这几项互斥，只会提交选中的一项；切换后另一项的内容会保留但不提交。'));
    if (activeField) {
      if (activeField.type === 'bool' && !activeField.multiple) box.append(h('p', { class: 'act-note' }, '已启用「' + activeField.label + '」。' + (activeField.help ? ' ' + activeField.help : '')));
      else box.append(renderField(op, activeField, form, { required: true }));
    }
    return box;
  }

  function renderField(op, field, form, options = {}) {
    const rows = form.values[field.name] || (form.values[field.name] = [defaultRow(field, ctxOf())]);
    if (field.type === 'bool' && !field.multiple) {
      const content = h('label', { class: 'check act-bool' }, h('input', { type: 'checkbox', checked: rows[0].checked ? true : null, data: { f: field.name, r: 0, p: 'checked' } }),
        h('span', null, field.label), field.default === true ? h('small', { class: 'act-mini' }, '默认开启') : null);
      return fieldShell(field, content, { noLabel: true, wide: false });
    }
    const list = h('div', { class: 'act-rows' });
    rows.forEach((row, index) => {
      const widget = renderWidget(field, row, index);
      const removable = field.multiple && (rows.length > 1 || !field.required);
      list.append(h('div', { class: 'act-row', data: { row: index } }, widget,
        removable ? h('button', { type: 'button', class: 'icon-button act-remove', data: { act: 'remove-row', f: field.name, r: index }, 'aria-label': '删除「' + field.label + '」第 ' + (index + 1) + ' 项', title: '删除这一项', icon: 'trash' }) : null));
    });
    if (field.multiple) list.append(h('button', { type: 'button', class: 'button subtle act-add', data: { act: 'add-row', f: field.name }, icon: 'plus' }, rows.length ? '再添加一项' : '添加一项'));
    return fieldShell(field, list, options);
  }

  function renderWidget(field, row, index) {
    const at = { f: field.name, r: index };
    switch (field.type) {
      case 'image': return imageWidget(field, row, at);
      case 'mask': return maskWidget(field, row, at);
      case 'job': return jobWidget(field, row, at);
      case 'json': return jsonWidget(field, row, at);
      case 'bool': return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: row.checked ? true : null, data: { ...at, p: 'checked' } }), h('span', null, '开启'));
      case 'choice': return choiceWidget(field, row, at);
      case 'tuple': return h('div', { class: 'act-tuple', style: '--n:' + field.count },
        ...row.parts.map((part, part_index) => h('input', { class: 'form-input', type: 'text', inputmode: tupleKind(field, part_index) === 'string' ? 'text' : 'decimal', value: part,
          placeholder: Array.isArray(field.default) && field.default[part_index] !== undefined ? String(field.default[part_index]) : '第 ' + (part_index + 1) + ' 项',
          'aria-label': field.label + ' 第 ' + (part_index + 1) + ' 项', data: { ...at, p: 'part', i: part_index } })));
      case 'list': {
        const parsed = parseList(row.text);
        return h('div', { class: 'act-listbox' }, h('input', { class: 'form-input', type: 'text', value: row.text, placeholder: '整数，用逗号或空格分隔，例如 3, 7, 12', 'aria-label': field.label, inputmode: 'numeric', data: { ...at, p: 'text' } }),
          h('small', { class: 'act-mini act-count', data: { count: field.name + ':' + index } }, parsed.value && parsed.value.length ? '共 ' + parsed.value.length + ' 个' : ''));
      }
      case 'int': case 'float':
        return h('input', { class: 'form-input', type: 'text', inputmode: field.type === 'int' ? 'numeric' : 'decimal', value: row.text, 'aria-label': field.label,
          placeholder: field.default !== undefined ? '默认 ' + field.default : field.type === 'int' ? '整数' : '数字', data: { ...at, p: 'text' } });
      default:
        return h('input', { class: 'form-input', type: 'text', value: row.text, 'aria-label': field.label, placeholder: field.default !== undefined ? '默认 ' + field.default : field.required ? '' : '留空则不提交', data: { ...at, p: 'text' } });
    }
  }

  function imageWidget(field, row, at) {
    const selected = S.images.find((image) => image.key === row.ref);
    const select = h('select', { class: 'form-input', 'aria-label': field.label, data: { ...at, p: 'ref' } });
    select.append(h('option', { value: '', selected: !row.ref ? true : null }, field.required ? '请选择图片' : '（不使用）'));
    const canvasGroup = h('optgroup', { label: '画布图片' });
    const importGroup = h('optgroup', { label: '已导入 / 已回填' });
    for (const image of S.images) {
      const label = (image.key === S.sourceKey ? '当前 · ' : image.origin === 'import' ? '导入 · ' : image.origin === 'result' ? '回填 · ' : '') + image.name + (image.width && image.height ? '（' + image.width + '×' + image.height + '）' : '');
      (image.origin === 'node' ? canvasGroup : importGroup).append(h('option', { value: image.key, selected: image.key === row.ref ? true : null }, label));
    }
    select.append(canvasGroup);
    if (importGroup.childNodes.length) select.append(importGroup);
    return h('div', { class: 'act-image' },
      h('span', { class: 'act-thumb' }, selected ? h('img', { src: selected.dataUrl, alt: '' }) : h('span', { class: 'act-ico', icon: 'image' })),
      select,
      h('button', { type: 'button', class: 'button subtle', data: { act: 'import-image', ...at }, title: '从本机导入 PNG / JPEG / WebP', icon: 'upload' }, '导入'));
  }

  function maskWidget(field, row, at) {
    const sizeNote = row.dataUrl && S.source.width && (row.width !== S.source.width || row.height !== S.source.height)
      ? h('small', { class: 'act-warn' }, '尺寸 ' + row.width + '×' + row.height + ' 与源图 ' + S.source.width + '×' + S.source.height + ' 不同，可能被拒绝') : null;
    return h('div', { class: 'act-image act-mask' },
      h('span', { class: 'act-thumb act-checker' }, row.dataUrl ? h('img', { src: row.dataUrl, alt: '' }) : h('span', { class: 'act-ico', icon: 'image' })),
      h('span', { class: 'act-fname' }, row.dataUrl ? h('span', null, row.name || '蒙版.png') : h('span', { class: 'act-mini' }, '未上传 · 白色为作用区，需灰度 PNG'), row.dataUrl ? h('small', { class: 'act-mini' }, row.width + ' × ' + row.height) : null, sizeNote),
      h('button', { type: 'button', class: 'button subtle', data: { act: 'pick-mask', ...at }, icon: 'upload' }, row.dataUrl ? '更换' : '上传灰度 PNG'),
      row.dataUrl || row.error ? h('button', { type: 'button', class: 'button subtle', data: { act: 'clear-row', ...at } }, '清除') : null);
  }

  function jobOptionLabel(job) { return job.label + ' · ' + formatTime(job.created) + ' · ' + job.jobId.slice(-6); }

  function jobWidget(field, row, at) {
    const candidates = jobsFor(field, S.jobs);
    const wrap = h('div', { class: 'act-jobpick' });
    if (!candidates.length) {
      const jump = field.accepts.map((id) => S.operations.find((op) => op.id === id)).filter(Boolean);
      wrap.append(h('p', { class: 'act-note' }, S.jobsState === 'loading' ? '正在读取历史任务…' : '暂无可用的前序结果' + (field.accepts.length ? '，需要先运行：' : '。')),
        jump.length ? h('div', { class: 'act-inline' }, ...jump.map((op) => h('button', { type: 'button', class: 'button subtle', data: { act: 'jump', value: op.id }, icon: 'arrow' }, op.label))) : '');
      return wrap;
    }
    const select = h('select', { class: 'form-input', 'aria-label': field.label, data: { ...at, p: 'jobId' } },
      h('option', { value: '', selected: !row.jobId ? true : null }, field.required ? '请选择前序结果' : '（不使用）'),
      ...candidates.map((job) => h('option', { value: job.jobId, selected: job.jobId === row.jobId ? true : null }, jobOptionLabel(job))));
    wrap.append(select);
    const job = candidates.find((item) => item.jobId === row.jobId);
    if (job && job.folders.length) {
      wrap.append(h('select', { class: 'form-input act-folder', 'aria-label': field.label + ' 子目录', data: { ...at, p: 'folder' } },
        h('option', { value: '', selected: !row.folder ? true : null }, '整个任务'),
        ...job.folders.map((folder) => h('option', { value: folder, selected: folder === row.folder ? true : null }, '子目录 · ' + folder))));
    }
    if (job) wrap.append(h('button', { type: 'button', class: 'button subtle', data: { act: 'job', value: job.jobId }, title: '查看这个任务的结果' }, '查看'));
    if (field.accepts.length) wrap.append(h('small', { class: 'act-mini act-accepts' }, '可用：' + field.accepts.map((id) => S.operations.find((op) => op.id === id)?.label || id).join('、')));
    return wrap;
  }

  function jsonWidget(field, row, at) {
    const jobs = S.jobs.filter((job) => job.files.some(isJsonFile));
    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': field.label + ' 来源' },
      h('button', { type: 'button', role: 'radio', 'aria-checked': row.mode !== 'job', 'aria-pressed': row.mode !== 'job', data: { act: 'json-mode', ...at, value: 'upload' } }, '上传文件'),
      h('button', { type: 'button', role: 'radio', 'aria-checked': row.mode === 'job', 'aria-pressed': row.mode === 'job', data: { act: 'json-mode', ...at, value: 'job' } }, '历史任务文件'));
    const body = h('div', { class: 'act-jsonbody' });
    if (row.mode === 'job') {
      if (!jobs.length) body.append(h('p', { class: 'act-note' }, '历史任务里还没有 JSON 文件。'));
      else {
        body.append(h('select', { class: 'form-input', 'aria-label': field.label + ' 任务', data: { ...at, p: 'jobId' } },
          h('option', { value: '', selected: !row.jobId ? true : null }, '选择任务'),
          ...jobs.map((job) => h('option', { value: job.jobId, selected: job.jobId === row.jobId ? true : null }, jobOptionLabel(job)))));
        const job = jobs.find((item) => item.jobId === row.jobId);
        if (job) {
          body.append(h('select', { class: 'form-input', 'aria-label': field.label + ' 文件', data: { ...at, p: 'file' } },
            h('option', { value: '', selected: !row.file ? true : null }, '选择 JSON 文件'),
            ...job.files.filter(isJsonFile).map((file) => h('option', { value: file.name, selected: file.name === row.file ? true : null }, file.name + (file.size !== null ? ' · ' + formatSize(file.size) : '')))));
        }
      }
    } else {
      body.append(h('button', { type: 'button', class: 'button subtle', data: { act: 'pick-json', ...at }, icon: 'upload' }, row.has ? '更换文件' : '选择 JSON 文件'),
        row.has ? h('span', { class: 'act-fname' }, h('span', null, row.name), h('small', { class: 'act-mini' }, jsonSummary(row.json))) : h('span', { class: 'act-mini' }, '未选择'),
        row.has || row.error ? h('button', { type: 'button', class: 'button subtle', data: { act: 'clear-row', ...at } }, '清除') : '');
    }
    return h('div', { class: 'act-json' }, seg, body);
  }

  function choiceWidget(field, row, at) {
    const labels = field.choices.map((choice) => String(choice));
    const compact = labels.length <= 5 && labels.every((label) => label.length <= 10);
    if (compact) {
      return h('div', { class: 'seg act-choice', role: 'radiogroup', 'aria-label': field.label },
        ...labels.map((label, index) => h('button', { type: 'button', role: 'radio', 'aria-checked': row.index === String(index), 'aria-pressed': row.index === String(index), data: { act: 'choice', ...at, value: index } }, label)),
        field.required ? null : h('button', { type: 'button', role: 'radio', class: 'act-unset', 'aria-checked': row.index === '', 'aria-pressed': row.index === '', data: { act: 'choice', ...at, value: '' }, title: '不提交，使用后端默认' }, '不指定'));
    }
    return h('select', { class: 'form-input', 'aria-label': field.label, data: { ...at, p: 'index' } },
      h('option', { value: '', selected: row.index === '' ? true : null }, field.required ? '请选择' : '（不指定）'),
      ...labels.map((label, index) => h('option', { value: index, selected: row.index === String(index) ? true : null }, label)));
  }

  function isModified(field, form) {
    const rows = form.values[field.name] || [];
    return JSON.stringify(rows) !== JSON.stringify(defaultRows(field, ctxOf()));
  }

  // 只刷新提示与按钮，不重建输入框（保留焦点和光标）。
  function validate() {
    if (!S || S.detail !== 'form') { renderFoot(); return; }
    const op = currentOp();
    if (!op) return;
    const form = formFor(op);
    const { problems } = collectInputs(op, form, ctxOf(), S.operations);
    const blockers = [];
    if (S.status && !S.status.ready) blockers.push({ message: '本机算法环境未就绪' + (S.status.reason ? '：' + S.status.reason : '') });
    if (!op.ready) blockers.push({ message: '这个操作暂不可用' + (op.reason ? '：' + op.reason : '') });
    const box = S.scroll.querySelector('.act-missing');
    const all = [...blockers, ...problems];
    if (box) {
      box.replaceChildren();
      if (all.length) {
        box.append(h('strong', null, h('span', { class: 'act-ico', icon: 'alert' }), '运行前还需要'),
          h('ul', null, ...all.map((problem) => h('li', { class: problem.kind === 'invalid' ? 'act-bad' : '' }, problem.message,
            problem.jump && problem.jump.length ? h('span', { class: 'act-inline' }, ...problem.jump.map((id) => h('button', { type: 'button', class: 'button subtle', data: { act: 'jump', value: id }, icon: 'arrow' }, S.operations.find((item) => item.id === id).label))) : null))));
      }
      box.hidden = !all.length;
    }
    for (const element of S.scroll.querySelectorAll('.act-field[data-field]')) {
      const name = element.dataset.field;
      const own = problems.filter((problem) => problem.field === name && (element.classList.contains('act-excl') ? problem.group !== undefined : problem.group === undefined));
      const invalid = own.filter((problem) => problem.kind === 'invalid');
      const error = element.querySelector(':scope > .act-ferr');
      if (error) { error.textContent = invalid.map((problem) => problem.message).join('；'); error.hidden = !invalid.length; }
      const miss = element.querySelector(':scope > .act-label > .act-miss');
      if (miss) miss.hidden = !own.some((problem) => problem.kind === 'missing');
      element.classList.toggle('is-invalid', invalid.length > 0);
    }
    for (const count of S.scroll.querySelectorAll('[data-count]')) {
      const [name, index] = count.dataset.count.split(':');
      const parsed = parseList(form.values[name]?.[Number(index)]?.text);
      count.textContent = parsed.value && parsed.value.length ? '共 ' + parsed.value.length + ' 个' : '';
    }
    S.blocked = all;
    renderFoot();
  }

  function renderFoot() {
    if (!S) return;
    const foot = S.foot;
    foot.replaceChildren();
    const running = S.running;
    const state = h('p', { class: 'act-state' + (S.message.tone ? ' ' + S.message.tone : ''), role: 'status', 'aria-live': 'polite' });
    if (running) state.append(h('span', { class: 'act-spin' }), '正在运行「' + running.label + '」· ' + formatElapsed(Date.now() - running.started) + (running.opId !== S.opId || S.detail !== 'form' ? '' : ' · 最长等待 10 分钟'));
    else if (S.message.text) state.append(S.message.text);
    else if (S.detail === 'form' && S.blocked?.length) state.append('还有 ' + S.blocked.length + ' 项需要处理');
    else if (S.detail === 'form') state.append('参数已就绪');
    foot.append(state);
    if (!running && S.done && !(S.detail === 'result' && S.jobId === S.done.jobId)) foot.append(button('查看结果', 'job', { data: { value: S.done.jobId }, class: 'button subtle', icon: 'output' }));
    if (running) foot.append(button('中止', 'abort', { class: 'button act-danger', icon: 'stop', title: '中止这次运行' }));
    else foot.append(button('关闭', 'close', { class: 'button subtle act-close' }));
    if (S.detail === 'form' && currentOp()) {
      const blocked = Boolean(S.blocked?.length) || Boolean(running);
      foot.append(h('button', { type: 'button', class: 'button generate-button act-run', data: { act: 'run' }, disabled: blocked ? true : null, icon: 'play',
        title: running ? '同一时间只运行一个任务' : S.blocked?.length ? S.blocked.map((item) => item.message).join('\n') : '运行（⌘/Ctrl + Enter）' }, '运行'));
    }
  }

  // ---------- 结果 ----------
  function resultState(job) {
    if (!S.result || S.result.jobId !== job.jobId) {
      const images = job.files.filter(isImageFile);
      const image = job.primary || images.find(isPngFile)?.name || images[0]?.name || '';
      const reports = job.files.filter(isReportFile);
      const preferred = reports.find((file) => /report|summary|review|复核|报告/i.test(file.name) && isJsonFile(file)) || reports.find((file) => /report|summary|review|复核|报告/i.test(file.name)) || reports[0];
      S.result = { jobId: job.jobId, image, mode: 'image', report: preferred ? preferred.name : '', reportText: '', reportState: '', filter: '', folder: '', limit: FILES_PAGE };
      if (preferred) loadReport(job, preferred.name);
    }
    return S.result;
  }

  function continueOps(job) {
    return S.operations.filter((op) => op.fields.some((field) => field.type === 'job' && acceptsJob(field, job)));
  }

  function renderResult(job) {
    const state = resultState(job);
    const op = S.operations.find((item) => item.id === job.operation);
    const images = job.files.filter(isImageFile);
    images.sort((a, b) => (a.name === job.primary ? -1 : b.name === job.primary ? 1 : 0));
    const selected = images.find((file) => file.name === state.image);
    const head = h('div', { class: 'act-dhead' },
      h('button', { type: 'button', class: 'button subtle act-back', data: { act: 'back' }, icon: 'back' }, '返回列表'),
      h('div', { class: 'act-dtitle' }, h('span', { class: 'act-tag' }, '任务结果'), h('h3', null, job.label)),
      h('p', { class: 'act-desc' }, [formatTime(job.created), '编号 ' + job.jobId, job.files.length + ' 个文件'].filter(Boolean).join(' · ')),
      h('div', { class: 'act-inline' },
        op ? h('button', { type: 'button', class: 'button subtle', data: { act: 'op', value: op.id }, icon: 'back' }, '回到参数') : null,
        h('a', { class: 'button subtle', href: archiveUrl(S.base, job.jobId), download: true, icon: 'download' }, '下载完整包')));
    const parts = [head];
    if (images.length) {
      const mask = selected && fileTag(selected.name) === '蒙版';
      const modes = [['image', '结果'], ['source', '原图'], ...(mask ? [['overlay', '叠在原图上']] : [])];
      if (!modes.some(([value]) => value === state.mode)) state.mode = 'image';
      const stage = h('div', { class: 'act-stage act-checker', data: { mode: state.mode } });
      if (state.mode === 'source') stage.append(h('img', { src: S.source.dataUrl, alt: '原图' }));
      else if (selected) {
        if (state.mode === 'overlay') stage.append(h('img', { src: S.source.dataUrl, alt: '原图' }), h('img', { class: 'act-overlay', src: fileUrl(S.base, job.jobId, selected.name), alt: selected.name }));
        else stage.append(h('img', { class: 'act-main-img', src: fileUrl(S.base, job.jobId, selected.name), alt: selected.name }));
      }
      const tools = h('div', { class: 'act-viewbar' },
        h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '预览方式' }, ...modes.map(([value, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': state.mode === value, 'aria-pressed': state.mode === value, data: { act: 'view-mode', value } }, label))),
        h('span', { class: 'act-mini act-imgname' }, selected ? selected.name : ''),
        h('span', { class: 'act-spacer' }),
        selected ? h('a', { class: 'button subtle', href: fileUrl(S.base, job.jobId, selected.name), download: baseName(selected.name), icon: 'download' }, '下载此图') : null,
        h('button', { type: 'button', class: 'button generate-button act-backfill', data: { act: 'backfill' }, disabled: !selected || !isPngFile(selected) || !S.onImage || state.filling ? true : null,
          title: !S.onImage ? '宿主未提供回填' : selected && !isPngFile(selected) ? '只有 PNG 可以回填画布' : '把这张 PNG 作为新节点放到画布上', icon: 'output' }, state.filling ? '回填中…' : '回填画布'));
      parts.push(h('section', { class: 'act-viewer' }, stage, tools));
      if (images.length > 1) {
        parts.push(h('div', { class: 'act-strip', role: 'radiogroup', 'aria-label': '图片与蒙版' }, ...images.map((file) => {
          const tag = file.name === job.primary ? '主结果' : fileTag(file.name);
          return h('button', { type: 'button', role: 'radio', class: 'act-shot', 'aria-checked': file.name === state.image, 'aria-pressed': file.name === state.image, data: { act: 'pick-image', value: file.name }, title: file.name },
            h('span', { class: 'act-checker' }, h('img', { src: fileUrl(S.base, job.jobId, file.name), alt: '', loading: 'lazy' })),
            h('small', null, tag ? h('b', null, tag) : null, baseName(file.name)));
        })));
      }
    } else parts.push(h('p', { class: 'act-note' }, '这个任务没有图片产物，可查看下面的报告与文件。'));

    const reports = job.files.filter(isReportFile);
    if (reports.length) {
      const section = h('section', { class: 'act-sec' }, h('h4', null, '报告'),
        h('div', { class: 'act-chips' }, ...reports.slice(0, 24).map((file) => h('button', { type: 'button', class: 'act-chip', 'aria-pressed': file.name === state.report, data: { act: 'load-report', value: file.name } }, baseName(file.name)))));
      if (state.report) {
        if (state.reportState === 'loading') section.append(h('p', { class: 'act-note', role: 'status' }, h('span', { class: 'act-spin' }), '正在读取 ' + state.report + '…'));
        else if (state.reportState === 'error') section.append(h('p', { class: 'act-note act-bad' }, state.reportText));
        else section.append(h('pre', { class: 'act-pre', tabindex: '0', 'aria-label': state.report }, state.reportText));
      }
      parts.push(section);
    }

    const next = continueOps(job);
    if (next.length) {
      parts.push(h('section', { class: 'act-sec' }, h('h4', null, '继续处理'), h('p', { class: 'act-mini' }, '把这个任务作为前序结果，带入下一步操作。'),
        h('div', { class: 'act-inline' }, ...next.map((item) => h('button', { type: 'button', class: 'button subtle', data: { act: 'continue', value: item.id }, icon: 'arrow' }, item.label)))));
    }

    const files = h('details', { class: 'act-sec act-files', open: job.files.length <= 12 || state.filter || state.folder || state.filesOpen ? true : null, data: { files: job.jobId } },
      h('summary', null, h('span', { class: 'act-ico', icon: 'chevron' }), '全部文件', h('small', null, job.files.length + ' 个')));
    if (job.files.length > 12 || job.folders.length) {
      files.append(h('div', { class: 'act-inline act-filetools' },
        h('input', { type: 'search', class: 'form-input', placeholder: '筛选文件名', value: state.filter, 'aria-label': '筛选文件名', data: { input: 'files-filter' } }),
        job.folders.length ? h('select', { class: 'form-input', 'aria-label': '子目录', data: { input: 'files-folder' } }, h('option', { value: '' }, '全部目录'),
          ...job.folders.map((folder) => h('option', { value: folder, selected: folder === state.folder ? true : null }, folder))) : null));
    }
    files.append(h('div', { class: 'act-files-body' }, ...fileListParts(job, state)));
    parts.push(files);
    S.scroll.append(...parts);
  }

  function fileListParts(job, state) {
    const needle = state.filter.trim().toLowerCase();
    const filtered = job.files.filter((file) => (!state.folder || file.name.startsWith(state.folder + '/')) && (!needle || file.name.toLowerCase().includes(needle)));
    const table = h('ul', { class: 'act-filelist' });
    for (const file of filtered.slice(0, state.limit)) {
      table.append(h('li', null, h('span', { class: 'act-fname', title: file.name }, file.name), h('small', null, [file.type, formatSize(file.size)].filter(Boolean).join(' · ')),
        isImageFile(file) ? h('button', { type: 'button', class: 'icon-button', data: { act: 'pick-image', value: file.name }, 'aria-label': '预览 ' + file.name, title: '预览', icon: 'image' }) :
          isReportFile(file) ? h('button', { type: 'button', class: 'icon-button', data: { act: 'load-report', value: file.name }, 'aria-label': '查看 ' + file.name, title: '查看', icon: 'document' }) : h('span'),
        h('a', { class: 'icon-button', href: fileUrl(S.base, job.jobId, file.name), download: baseName(file.name), 'aria-label': '下载 ' + file.name, title: '下载', icon: 'download' })));
    }
    if (!filtered.length) table.append(h('li', { class: 'act-note' }, '没有匹配的文件'));
    const parts = [table];
    if (filtered.length > state.limit) parts.push(button('再显示 ' + Math.min(FILES_PAGE, filtered.length - state.limit) + ' 个（共 ' + filtered.length + '）', 'files-more', { class: 'button subtle' }));
    return parts;
  }

  function refreshFiles() {
    const job = S.jobs.find((item) => item.jobId === S.jobId);
    const body = S.scroll.querySelector('.act-files-body');
    if (job && body && S.result) body.replaceChildren(...fileListParts(job, S.result));
  }

  async function loadReport(job, name) {
    const state = S.result;
    S.reportLoads?.abort();
    const controller = new AbortController();
    S.reportLoads = controller;
    Object.assign(state, { report: name, reportState: 'loading', reportText: '' });
    try {
      const response = await fetch(fileUrl(S.base, job.jobId, name), { signal: controller.signal });
      if (!response.ok) throw new Error('读取报告失败（HTTP ' + response.status + '）');
      let text = await response.text();
      try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* 不是 JSON 就原样显示 */ }
      text = redactPaths(text);
      if (text.length > REPORT_LIMIT) text = text.slice(0, REPORT_LIMIT) + '\n…（内容过长已截断，完整内容请下载文件）';
      Object.assign(state, { reportState: 'ok', reportText: text });
    } catch (error) {
      if (error.name === 'AbortError') return;
      Object.assign(state, { reportState: 'error', reportText: friendlyError(error).message });
    }
    if (S && S.result === state && S.detail === 'result' && S.jobId === job.jobId) renderDetail();
  }

  async function backfill() {
    const session = S;
    const job = session.jobs.find((item) => item.jobId === session.jobId);
    const state = session.result;
    const file = job && job.files.find((item) => item.name === state?.image);
    if (!job || !file || !isPngFile(file) || !session.onImage || state.filling) return;
    state.filling = true;
    renderDetail();
    try {
      let response;
      try { response = await fetch(fileUrl(session.base, job.jobId, file.name)); } catch (error) { throw friendlyError(error); }
      if (!response.ok) throw new Error('读取结果图失败（HTTP ' + response.status + '）');
      const blob = await response.blob();
      if (blob.type && blob.type !== 'image/png') throw new Error('只有 PNG 可以回填画布（收到 ' + blob.type + '）');
      const dataUrl = (await readAsDataUrl(blob)).replace(/^data:[^;,]*/, 'data:image/png');
      const { width, height } = await imageSize(dataUrl);
      const stem = baseName(file.name).replace(/\.png$/i, '');
      const name = session.source.name + ' · ' + job.label + (file.name === job.primary ? '' : ' · ' + stem);
      await session.onImage({ dataUrl, name, width, height, jobId: job.jobId, operation: job.operation });
      if (S !== session) return;
      session.images.push({ key: 'result:' + (++session.imports), origin: 'result', name, dataUrl, width, height });
      setMessage('已回填到画布：' + name, 'ok');
    } catch (error) {
      if (S !== session) return;
      setMessage('回填失败：' + error.message, 'bad');
      report(error);
    } finally {
      if (S === session) { state.filling = false; if (session.detail === 'result') renderDetail(); }
    }
  }

  // ---------- 运行 ----------
  async function run() {
    const session = S;
    const op = currentOp();
    if (!op || session.running) return;
    const form = formFor(op);
    validate();
    if (session.blocked?.length) {
      session.scroll.querySelector('.act-missing')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const { inputs } = collectInputs(op, form, ctxOf(), session.operations);
    const controller = new AbortController();
    const running = { opId: op.id, label: op.label, controller, started: Date.now(), timedOut: false, cancelled: false };
    running.timer = setTimeout(() => { running.timedOut = true; controller.abort(); }, RUN_TIMEOUT_MS);
    running.tick = setInterval(() => { if (S === session) renderFoot(); }, 1000);
    session.running = running;
    session.message = { text: '', tone: '' };
    session.done = null;
    session.recent = [op.id, ...session.recent.filter((id) => id !== op.id)].slice(0, 8);
    writeStore({ recent: session.recent, op: op.id });
    renderDetail();
    try {
      let response;
      try {
        response = await fetch(session.base + API + '/run', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ operation: op.id, inputs }), signal: controller.signal });
      } catch (error) { throw friendlyError(error); }
      const job = normalizeJob(await readJson(response));
      if (!job) throw new Error('后端没有返回任务编号');
      if (!job.operation) job.operation = op.id;
      if (S !== session) return;
      session.jobs = [job, ...session.jobs.filter((item) => item.jobId !== job.jobId)];
      session.message = { text: '「' + op.label + '」完成，用时 ' + formatElapsed(Date.now() - running.started), tone: 'ok' };
      if (session.detail === 'form' && session.opId === op.id) { session.detail = 'result'; session.jobId = job.jobId; session.result = null; session.view = 'detail'; }
      else session.done = { jobId: job.jobId };
    } catch (error) {
      if (S !== session || running.cancelled) return;
      if (error.name === 'AbortError' && !running.timedOut) session.message = { text: '已中止「' + op.label + '」', tone: '' };
      else {
        const failure = running.timedOut ? new Error('「' + op.label + '」超过 10 分钟仍未完成，已停止等待') : error;
        session.message = { text: '运行失败：' + failure.message, tone: 'bad' };
        report(failure);
      }
    } finally {
      clearTimeout(running.timer);
      clearInterval(running.tick);
      if (S === session && session.running === running) {
        session.running = null;
        session.confirmClose = false;
        renderAll();
      }
    }
  }

  // ---------- 事件 ----------
  function selectOp(id, prefill) {
    const op = S.operations.find((item) => item.id === id);
    if (!op) return;
    S.opId = id;
    S.detail = 'form';
    S.view = 'detail';
    S.message = { text: '', tone: '' };
    const form = formFor(op);
    if (prefill) {
      const field = op.fields.find((item) => item.type === 'job' && acceptsJob(item, prefill));
      if (field) {
        form.values[field.name] = [{ jobId: prefill.jobId, folder: '' }];
        const index = op.exclusive.findIndex((group) => group.fields.includes(field.name));
        if (index >= 0) form.excl[index] = field.name;
        S.message = { text: '已带入前序结果「' + prefill.label + '」', tone: 'ok' };
      }
    }
    writeStore({ op: id });
    renderBrowser();
    renderDetail();
    renderFoot();
    S.scroll.focus?.({ preventScroll: true });
  }

  function showJob(id) {
    if (!S.jobs.some((job) => job.jobId === id)) return;
    S.jobId = id;
    S.detail = 'result';
    S.view = 'detail';
    if (S.done?.jobId === id) S.done = null;
    if (S.result?.jobId !== id) S.result = null;
    renderBrowser();
    renderDetail();
    renderFoot();
  }

  function rowAt(target) {
    const op = currentOp();
    if (!op) return {};
    const field = op.fields.find((item) => item.name === target.dataset.f);
    const form = formFor(op);
    const rows = field ? form.values[field.name] : null;
    const index = Number(target.dataset.r);
    return { op, field, form, rows, index, row: rows ? rows[index] : null };
  }

  function pickFile(kind, target, accept) {
    S.pending = { kind, f: target.dataset.f, r: Number(target.dataset.r), op: S.opId };
    S.file.accept = accept;
    S.file.value = '';
    S.file.click();
  }

  async function onFile() {
    const session = S;
    const pending = session?.pending;
    const file = session?.file.files?.[0];
    if (!pending || !file) return;
    session.pending = null;
    const op = session.operations.find((item) => item.id === pending.op);
    const form = op && formFor(op);
    const field = op?.fields.find((item) => item.name === pending.f);
    const rows = field && form.values[field.name];
    if (!rows || !rows[pending.r]) return;
    const row = rows[pending.r];
    try {
      if (pending.kind === 'json') {
        let json;
        try { json = JSON.parse(await file.text()); } catch { throw new Error('「' + file.name + '」不是有效的 JSON'); }
        Object.assign(row, { mode: 'upload', name: file.name, json, has: true, error: '' });
      } else if (pending.kind === 'mask') {
        if (file.type !== 'image/png' && !/\.png$/i.test(file.name)) throw new Error('蒙版需要灰度 PNG（收到 ' + (file.type || file.name) + '）');
        const dataUrl = (await readAsDataUrl(file)).replace(/^data:[^;,]*/, 'data:image/png');
        const size = await imageSize(dataUrl);
        Object.assign(row, { name: file.name, dataUrl, width: size.width, height: size.height, error: '' });
      } else {
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('只能导入 PNG / JPEG / WebP 图片');
        const dataUrl = await readAsDataUrl(file);
        const size = await imageSize(dataUrl);
        const key = 'import:' + (++session.imports);
        session.images.push({ key, origin: 'import', name: file.name, dataUrl, width: size.width, height: size.height });
        row.ref = key;
      }
      if (S !== session) return;
      session.message = { text: '', tone: '' };
    } catch (error) {
      if (S !== session) return;
      if (pending.kind === 'image') session.message = { text: error.message, tone: 'bad' };
      else Object.assign(row, pending.kind === 'json' ? { has: false, json: undefined, name: file.name } : { dataUrl: '' }, { error: error.message });
    }
    if (S === session && session.detail === 'form' && session.opId === pending.op) renderDetail();
  }

  function onClick(event) {
    if (!S) return;
    const target = event.target.closest('[data-act]');
    if (!target || !S.dialog.contains(target) || target.disabled) return;
    const act = target.dataset.act;
    const value = target.dataset.value;
    switch (act) {
      case 'close': return requestClose();
      case 'keep-open': S.confirmClose = false; return renderBanner();
      case 'confirm-close': return close();
      case 'tab': S.tab = value === 'jobs' ? 'jobs' : 'ops'; writeStore({ tab: S.tab }); renderBrowser(); globalThis.CanvasSpring?.swap(S.browseBody, { x: S.tab === 'jobs' ? 28 : -28 }); return S.browser.querySelector('.act-search')?.focus();
      case 'group': S.group = value; writeStore({ group: value }); renderBrowser(); return globalThis.CanvasSpring?.swap(S.browseBody, { y: 20 });
      case 'op': return selectOp(value);
      case 'jump': S.tab = 'ops'; return selectOp(value);
      case 'job': return showJob(value);
      case 'back': S.view = 'list'; S.main.dataset.view = 'list'; globalThis.CanvasSpring?.swap(S.browser, { x: -40 }); return S.browser.querySelector('[aria-current="true"]')?.focus();
      case 'retry-load': S.loads.abort(); S.loads = new AbortController(); return load();
      case 'refresh-jobs': return loadJobs();
      case 'run': return run();
      case 'abort': S.running?.controller.abort(); return;
      case 'reset-form': { const op = currentOp(); if (!op) return; S.forms.set(op.id, createForm(op, ctxOf())); S.message = { text: '已恢复默认参数', tone: '' }; return renderDetail(); }
      case 'excl': { const op = currentOp(); const form = formFor(op); form.excl[Number(target.dataset.excl)] = value || ''; return renderDetail(); }
      case 'add-row': { const { field, rows } = rowAt(target); if (!field) return; rows.push(defaultRow({ ...field, required: false }, ctxOf(), undefined)); return renderDetail(); }
      case 'remove-row': { const { rows, index } = rowAt(target); if (!rows) return; rows.splice(index, 1); return renderDetail(); }
      case 'choice': { const { row } = rowAt(target); if (!row) return; row.index = value === undefined ? '' : value; for (const item of target.parentElement.children) { const on = item === target; item.setAttribute('aria-pressed', on); item.setAttribute('aria-checked', on); } return validate(); }
      case 'import-image': return pickFile('image', target, 'image/png,image/jpeg,image/webp');
      case 'pick-mask': return pickFile('mask', target, 'image/png');
      case 'pick-json': return pickFile('json', target, 'application/json,.json');
      case 'clear-row': { const { field, rows, index } = rowAt(target); if (!rows) return; rows[index] = defaultRow({ ...field, required: false }, ctxOf(), undefined); if (field.type === 'json') rows[index].mode = 'upload'; return renderDetail(); }
      case 'json-mode': { const { row } = rowAt(target); if (!row) return; row.mode = value === 'job' ? 'job' : 'upload'; return renderDetail(); }
      case 'continue': { const job = S.jobs.find((item) => item.jobId === S.jobId); return selectOp(value, job); }
      case 'pick-image': if (S.result) { S.result.image = value; if (S.result.mode === 'source') S.result.mode = 'image'; renderDetail(); S.scroll.querySelector('.act-viewer')?.scrollIntoView({ block: 'nearest' }); } return;
      case 'view-mode': if (S.result) { S.result.mode = value; renderDetail(); } return;
      case 'backfill': return backfill();
      case 'load-report': { const job = S.jobs.find((item) => item.jobId === S.jobId); if (job) { loadReport(job, value); renderDetail(); } return; }
      case 'files-more': if (S.result) { S.result.limit += FILES_PAGE; refreshFiles(); } return;
    }
  }

  function onInput(event) {
    if (!S) return;
    const target = event.target;
    if (target.dataset.input === 'search') {
      S.query = target.value;
      return renderBrowser();
    }
    if (target.dataset.input === 'files-filter' && S.result) {
      S.result.filter = target.value;
      S.result.limit = FILES_PAGE;
      return refreshFiles();
    }
    if (!target.dataset.f || target.tagName === 'SELECT' || target.type === 'checkbox') return;
    const { row } = rowAt(target);
    if (!row) return;
    if (target.dataset.p === 'part') row.parts[Number(target.dataset.i)] = target.value;
    else row[target.dataset.p] = target.value;
    validate();
  }

  function onChange(event) {
    if (!S) return;
    const target = event.target;
    if (target.dataset.input === 'files-folder' && S.result) { S.result.folder = target.value; S.result.limit = FILES_PAGE; return refreshFiles(); }
    if (!target.dataset.f) return;
    const { field, row } = rowAt(target);
    if (!row) return;
    const part = target.dataset.p;
    if (target.type === 'checkbox') { row.checked = target.checked; return validate(); }
    if (target.tagName !== 'SELECT') return;
    row[part] = target.value;
    if (field.type === 'job' && part === 'jobId') row.folder = '';
    if (field.type === 'json' && part === 'jobId') row.file = '';
    renderDetail();
    const again = S.scroll.querySelector('[data-f="' + CSS.escape(field.name) + '"][data-r="' + target.dataset.r + '"][data-p="' + part + '"]');
    again?.focus();
  }

  function onToggle(event) {
    const details = event.target;
    if (S && details.matches?.('details[data-files]') && S.result?.jobId === details.dataset.files) S.result.filesOpen = details.open;
    if (!S || !details.matches?.('details[data-adv]')) return;
    const op = S.operations.find((item) => item.id === details.dataset.adv);
    if (op) formFor(op).advOpen = details.open;
  }

  function onKey(event) {
    if (!S) return;
    const target = event.target;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && S.detail === 'form') { event.preventDefault(); return run(); }
    if (event.key === '/' && !typing) { event.preventDefault(); return S.browser.querySelector('.act-search')?.focus(); }
    if (target.dataset?.input === 'search' && event.key === 'Enter') {
      event.preventDefault();
      if (S.tab === 'ops') { const first = filterOperations(S.operations, { group: S.group, query: S.query })[0]; if (first) selectOp(first.id); }
      else { const first = S.jobs.find((job) => matchJob(job, S.query)); if (first) showJob(first.jobId); }
    }
  }

  scope.CanvasArtCoachTools = Object.freeze({
    version: '26.1',
    open,
    close: () => { if (S) requestClose(); },
    isOpen: () => Boolean(S),
    isRunning: () => Boolean(S?.running),
    _test: Object.freeze({ normalizeField, normalizeOperation, normalizeStatus, normalizeJob, normalizeJobs, groupsOf, filterOperations, matchJob, jobsFor, acceptsJob,
      isPngFile, isImageFile, isJsonFile, isReportFile, fileTag, fileUrl, archiveUrl, parseIntStrict, parseFloatStrict, parseList, parseTuple,
      defaultRow, defaultRows, createForm, rowIsEmpty, collectInputs, orderFields, redactPaths, formatSize, formatTime, formatElapsed, API, RUN_TIMEOUT_MS }),
  });
})();
