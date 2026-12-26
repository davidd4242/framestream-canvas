// ================= UPdream 生成核心：五种类型、素材上传、语音、音乐、文本 =================
  const udKinds = Object.entries(G.updreamKinds);
  const udModeLabels = {firstlast:'首尾帧',multiframe:'智能多帧',ref2v:'多图参考'};
  const udEmotions = {happy:'开心',sad:'悲伤',angry:'生气',fearful:'害怕',disgusted:'厌恶',surprised:'惊讶',calm:'平静'};
  const udPurposes = {reference:'曲风参考',vocal:'人声参考',melody:'旋律参考',instrumental:'伴奏参考'};
  const udMurekaPurposes = {lyrics:['reference','vocal','melody'],prompt:['reference','vocal'],instrumental:['instrumental']};
  // 翻唱模型的参考音频参数没有公开，先列出但不能选，避免白扣积分。
  const udBlockedModels = new Set(['music-cover','music-cover-free']);
  const udUploads = new Map();      // 地址 → {name, nodeId}，只用来在面板里认出素材
  const udUploadCache = new Map();  // 同一项目里同一份素材只传一次
  const udImageLimit = 20*1024*1024;
  let udPlayer = null;

  const udLines = (text) => String(text || '').split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const udAudioNode = (node) => node?.media?.kind==='audio' && node.media.blob instanceof Blob;
  const udAudioType = (type) => type==='audio' || type==='music';

  function normalizeUpdreamExtra(value) {
    const source = value && typeof value==='object' && !Array.isArray(value) ? value : {};
    const text = (item,limit) => typeof item==='string' ? item.slice(0,limit) : '';
    const number = (item) => typeof item==='number' && Number.isFinite(item) ? item : null;
    return {audioRefs:text(source.audioRefs,70000),voiceId:text(source.voiceId,200),customVoice:source.customVoice===true,
      speed:number(source.speed),vol:number(source.vol),pitch:number(source.pitch),emotion:text(source.emotion,40),format:text(source.format,20),
      lyrics:text(source.lyrics,5000),instrumental:source.instrumental===true,title:text(source.title,50),
      styles:Array.isArray(source.styles) ? source.styles.filter((item) => typeof item==='string' && item.length<=40).slice(0,20) : [],
      gender:['male','female'].includes(source.gender) ? source.gender : '',musicDuration:Number.isSafeInteger(source.musicDuration) ? source.musicDuration : null,
      purposes:source.purposes && typeof source.purposes==='object' ? Object.fromEntries(Object.entries(source.purposes).filter(([,item]) => Object.hasOwn(udPurposes,item)).slice(0,20)) : {}};
  }

  // 视频生成方式：默认「自动」（没有图是纯文本，一张图是首帧），其余由模型决定有没有。
  const udModeOptions = (model) => {
    const extra = model.generateTypes.filter((item) => Object.hasOwn(udModeLabels,item)).map((item) => ({value:item,label:udModeLabels[item]}));
    return extra.length ? [{value:'auto',label:'自动（文本 / 首帧）'},...extra] : [];
  };
  const udMode = (model) => {
    const saved = ud.form.params.generateType;
    return ud.form.type==='video' && model?.generateTypes.includes(saved) && Object.hasOwn(udModeLabels,saved) ? saved : 'auto';
  };

  const udMusicMode = (form) => form.extra.instrumental ? 'instrumental' : form.extra.lyrics.trim() ? 'lyrics' : 'prompt';
  function udPurpose(form,url) {
    const allowed = udMurekaPurposes[udMusicMode(form)];
    return allowed.includes(form.extra.purposes[url]) ? form.extra.purposes[url] : /\.mid$/i.test(url.split('?')[0]) && allowed.includes('melody') ? 'melody' : allowed[0];
  }

  // 当前模型能收多少参考素材：images / audios 都是 [最少, 最多]。
  function udRefSpec(panel,model) {
    const none = {images:[0,0],audios:[0,0],total:0};
    if (!model) return none;
    const maximum = Number.isSafeInteger(model.maxRefImages) ? model.maxRefImages : 0;
    switch (panel.form.type) {
      case 'image': return {...none,images:[0,Math.min(16,Number.isSafeInteger(model.maxRefImages) ? model.maxRefImages : 16)]};
      case 'video': {
        const mode = udMode(model);
        if (mode==='auto') return {...none,images:[model.generateTypes.length && !model.generateTypes.includes('t2v') ? 1 : 0,model.generateTypes.length && !model.generateTypes.includes('i2v') ? 0 : 1]};
        const limit = model.limits[mode];
        // 画布里的生成节点只连图片；参考音频在独立面板里使用。
        return panel.generator ? {...limit,audios:[0,0]} : limit;
      }
      case 'text': return {...none,images:[0,model.supportsImage ? maximum : 0]};
      case 'audio': return model.supportsVoice ? none : {images:[0,model.supportsReferenceImage ? 1 : 0],audios:[0,model.maxReferenceAudios],total:0};
      default: return {...none,audios:[0,model.value==='mureka-9.6' ? Math.min(2,model.maxReferenceAudios) : model.value==='happyshrimp-2.0' ? model.maxReferenceAudios : 0]};
    }
  }

  function udRefError(panel,model,images,audios) {
    const spec = udRefSpec(panel,model);
    const video = panel.form.type==='video';
    const mode = video ? udMode(model) : '';
    if (video && mode==='auto') {
      if (images.length > 1) return '视频只接受一张首帧图地址；多张图请换生成方式。';
      const kind = images.length ? 'i2v' : 't2v';
      if (model.generateTypes.length && !model.generateTypes.includes(kind)) return kind==='i2v' ? '该视频模型不支持首帧图，请清空参考地址。' : '该视频模型需要一张首帧图地址。';
      return '';
    }
    if (images.length > spec.images[1]) return spec.images[1] ? '该模型最多 ' + spec.images[1] + ' 张参考图。' : '该模型不接受参考图。';
    if (images.length < spec.images[0]) return udModeLabels[mode] + '需要' + (spec.images[0]===spec.images[1] ? ' ' : '至少 ') + spec.images[0] + ' 张图。';
    if (audios.length > spec.audios[1]) return spec.audios[1] ? '该模型最多 ' + spec.audios[1] + ' 段参考音频。' : '该模型不接受参考音频。';
    if (mode==='ref2v' && !images.length && !audios.length) return '多图参考至少需要 1 个参考素材。';
    if (spec.total && images.length+audios.length > spec.total) return '参考素材合计最多 ' + spec.total + ' 个。';
    if (panel.form.type==='audio' && images.length && audios.length) return '参考图和参考音频只能用一种。';
    return '';
  }

  // 语音、音乐的专用字段；其余类型返回空对象。规则细节由本机服务在「预估」时再核对一次。
  function udExtraDraft(panel,model,audios) {
    const {type,extra} = panel.form;
    if (type==='audio') {
      const fields = {format:udFormat(panel,model)};
      if (!model.supportsVoice) return {fields:{...fields,audioUrls:audios}};
      if (!extra.voiceId.trim()) return {error:'请选择音色。'};
      fields.voiceId = extra.voiceId.trim();
      for (const [key,label,range] of [['speed','语速',model.speedRange],['vol','音量',model.volRange],['pitch','音调',model.pitchRange]]) {
        if (extra[key]===null) continue;
        if (extra[key]<range[0] || extra[key]>range[1] || (key==='pitch' && !Number.isInteger(extra[key]))) return {error:label + '要在 ' + range.join(' 到 ') + ' 之间' + (key==='pitch' ? '的整数。' : '。')};
        fields[key] = extra[key];
      }
      if (model.emotions.includes(extra.emotion)) fields.emotion = extra.emotion;
      return {fields};
    }
    if (type==='music') {
      if (udBlockedModels.has(model.value)) return {error:'这个翻唱模型的参考音频参数没有公开，暂不支持，请换一个音乐模型。'};
      const instrumental = extra.instrumental && model.supportsInstrumental;
      const lyrics = instrumental ? '' : extra.lyrics.trim();
      const lyricLimit = model.value.startsWith('music-2.6') ? 3500 : model.maxLyricsLength || 5000;
      if (lyrics.length > lyricLimit) return {error:'歌词超过该模型上限 ' + lyricLimit + ' 字。'};
      if (model.value.startsWith('music-2.6') && !instrumental && !lyrics) return {error:'请输入歌词，或打开「纯音乐」。'};
      const fields = {lyrics,instrumental};
      if (model.value==='happyshrimp-2.0') {
        if (extra.title.trim()) fields.title = extra.title.trim();
        fields.audioRefs = audios.map((url) => ({url}));
      }
      if (model.value==='mureka-9.6') {
        const mode = udMusicMode(panel.form);
        fields.audioRefs = audios.map((url) => ({url,purpose:udPurpose(panel.form,url)}));
        if (new Set(fields.audioRefs.map((item) => item.purpose)).size!==audios.length) return {error:'两段参考音频要选不同的用途。'};
        const purposes = fields.audioRefs.map((item) => item.purpose);
        const described = Boolean(panel.form.prompt.trim());
        if (purposes.includes('melody') && (described || audios.length>1)) return {error:'旋律参考只能单独使用：请清空音乐描述，并只留这一段音频。'};
        if (described && purposes.includes(mode==='lyrics' ? 'reference' : 'instrumental')) return {error:(mode==='lyrics' ? '有歌词时，曲风参考' : '纯音乐的伴奏参考') + '和音乐描述只能用一种，请清空其中一个。'};
        if (!audios.length && extra.musicDuration!==null) {
          const [low,high] = [model.minDuration || 120,model.maxDuration || 300];
          if (extra.musicDuration<low || extra.musicDuration>high) return {error:'歌曲时长要在 ' + low + ' 到 ' + high + ' 秒之间。'};
          fields.duration = extra.musicDuration;
        }
        if (mode==='lyrics' && extra.gender) fields.gender = extra.gender;
        const styles = extra.styles.filter((item) => model.styles.includes(item));
        if (mode==='prompt' && styles.length) fields.styles = styles;
      }
      return {fields};
    }
    return {fields:type==='video' && audios.length ? {audioUrls:audios} : {}};
  }

  const udFormat = (panel,model) => model.formats.includes(panel.form.extra.format) ? panel.form.extra.format : model.formats.includes(model.defaultFormat) ? model.defaultFormat : model.formats[0];

  function udPromptLimit(type,model) {
    if (type==='text') return 10000;
    if (type==='music') return model?.value==='mureka-9.6' ? (udMusicMode(ud.form)==='prompt' ? 2000 : 1024) : model?.value==='happyshrimp-2.0' ? model.maxPromptLength || 5000 : 2000;
    return Math.min(12000,model?.maxPromptLength || 12000);
  }
  const udPromptOptional = (panel,model) => panel.form.type==='music' && model.value==='mureka-9.6' &&
    (Boolean(panel.form.extra.lyrics.trim() && !panel.form.extra.instrumental) || udLines(panel.form.extra.audioRefs).length > 0);

  // ---- 素材区 ----
  function udRoleOf(panel,model,kind,index,count) {
    if (kind==='audios') return '音频 ' + (index+1);
    const mode = udMode(model);
    if (panel.form.type==='video' && mode==='auto') return '首帧';
    if (mode==='firstlast') return index ? '尾帧' : '首帧';
    return mode==='multiframe' ? (index ? index===count-1 ? '末帧' : '第 ' + (index+1) + ' 帧' : '首帧') : '图 ' + (index+1);
  }

  function udMaterialRows(panel,model,kind) {
    const urls = kind==='images' ? updreamRefs() : udLines(panel.form.extra.audioRefs);
    const purposes = kind==='audios' && panel.form.type==='music' && model?.value==='mureka-9.6' ? udMurekaPurposes[udMusicMode(panel.form)] : null;
    return urls.map((url,index) => {
      const known = udUploads.get(url);
      const node = known?.nodeId && lookup(known.nodeId);
      const name = known?.name || decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || url).slice(0,60);
      const tool = (command,mark,label,off) => '<button type="button" class="icon-button" data-action="' + command + '" data-value="' + kind + '" data-key="' + index + '" aria-label="' + label + '" title="' + label + '"' + (off ? ' disabled' : '') + '>' + icon(mark) + '</button>';
      return '<li class="ud-mat">' + (kind==='images' && canSeeImage(node) ? '<img alt="" data-image-node="' + esc(node.id) + '">' : '<span class="ud-mat-mark">' + icon(kind==='images' ? 'image' : 'mic') + '</span>') +
        '<span class="ud-mat-name" title="' + esc(url) + '"><b>' + udRoleOf(panel,model,kind,index,urls.length) + '</b>' + esc(name) + '</span>' +
        (purposes ? '<select class="form-input" data-udx="purpose" data-url="' + esc(url) + '" aria-label="参考用途">' + purposes.map((item) => udOption(item,udPurposes[item],udPurpose(panel.form,url))).join('') + '</select>' : '') +
        (index ? tool('ud-mat-up','arrowup','往前移一位') : '') + tool('ud-mat-remove','close','移除') + '</li>';
    }).join('');
  }

  const udPickable = (kind) => state.nodes.filter((node) => kind==='images' ? G.canReference(node) && canSeeImage(node) : udAudioNode(node));

  function udMaterialsHtml(panel,model,off) {
    const spec = udRefSpec(panel,model);
    const field = (kind) => {
      const [min,max] = spec[kind];
      const saved = kind==='images' ? panel.form.refs : panel.form.extra.audioRefs;
      if (!max && !saved.trim()) return '';
      const picture = kind==='images';
      const label = picture ? (panel.form.type==='video' && udMode(model)==='auto' ? '首帧图' : '参考图') : '参考音频';
      const range = !max ? '（该模型不接受）' : min && min===max ? '（' + max + (picture ? ' 张）' : ' 段）') : '（' + (min ? min + '–' : '最多 ') + max + (picture ? ' 张）' : ' 段）');
      const locked = off || !max || panel.uploading ? ' disabled' : '';
      const choices = panel.picker===kind ? udPickable(kind) : [];
      return '<section class="ud-materials" aria-label="' + label + '"><div class="ud-mat-head"><span>' + label + range + '</span>' +
        ('<button type="button" class="button subtle" data-action="ud-pick" data-value="' + kind + '" aria-expanded="' + (panel.picker===kind) + '"' + locked + '>' + icon(picture ? 'image' : 'mic') + '从画布选</button>') +
        '<button type="button" class="button subtle" data-action="ud-file" data-value="' + kind + '"' + locked + '>' + icon('upload') + '上传文件</button></div>' +
        (panel.picker===kind ? '<div class="ud-picker">' + (choices.length ? choices.map((node) => '<button type="button" data-action="ud-pick-node" data-value="' + kind + '" data-id="' + esc(node.id) + '" title="' + esc(node.name) + '"' + locked + '>' +
          (picture ? '<img alt="" data-image-node="' + esc(node.id) + '">' : icon('mic')) + '<span>' + esc(node.name) + '</span></button>').join('') : '<p class="ac-hint">画布上还没有' + (picture ? '可用的图片' : '音频') + '，可以改用「上传文件」。</p>') + '</div>' : '') +
        '<ul class="ud-mats" id="ud-mats-' + kind + '">' + udMaterialRows(panel,model,kind) + '</ul>' +
        '<textarea id="' + (picture ? 'ud-refs' : 'ud-audio-refs') + '" class="note-editor ud-refs" ' + (picture ? 'data-ud="refs"' : 'data-udx="audioRefs"') + ' rows="2" spellcheck="false" aria-label="' + label + '地址" placeholder="也可以每行填一个公网 HTTPS 地址"' + (off ? ' disabled' : '') + '>' +
        esc(saved) + '</textarea></section>';
    };
    const html = field('images') + field('audios');
    if (!html) return '';
    return html + (panel.uploading ? '<p class="ud-notice" role="status">正在上传素材 ' + panel.uploading.done + ' / ' + panel.uploading.total + '…</p>' :
      '<p class="ac-hint">上传会把素材存进所选 UPdream 项目，不扣积分。</p>');
  }

  // ---- 语音、音乐字段 ----
  function udExtraHtml(panel,model,off) {
    const {type,extra} = panel.form;
    if (!model || !udAudioType(type)) return '';
    const number = (key,label,range,step,placeholder) => '<label class="field"><span>' + label + '（' + range.join('–') + '）</span><input id="ud-x-' + key + '" type="number" class="form-input" data-udx="' + key + '" min="' + range[0] + '" max="' + range[1] + '" step="' + step + '" placeholder="' + placeholder + '" value="' + (extra[key] ?? '') + '"' + off + '></label>';
    const formats = model.formats.length ? '<label class="field"><span>格式</span><select id="ud-x-format" class="form-input" data-udx="format"' + off + '>' + model.formats.map((item) => udOption(item,item.toUpperCase().replace('_',' '),udFormat(panel,model))).join('') + '</select></label>' : '';
    if (type==='audio') {
      if (!model.supportsVoice) return '<div class="ud-grid">' + formats + '</div>';
      const voices = panel.models.voices || [];
      const known = voices.find((item) => item.id===extra.voiceId);
      const custom = extra.customVoice || (extra.voiceId && !known);
      return '<div class="ud-grid"><label class="field"><span>音色</span><select id="ud-x-voiceId" class="form-input" data-udx="voiceId"' + off + '>' + (known || custom ? '' : '<option value="" disabled selected>请选择音色</option>') +
        voices.map((item) => udOption(item.id,item.label,custom ? '' : extra.voiceId)).join('') + udOption('__custom','自己填音色 ID…',custom ? '__custom' : '') + '</select></label>' +
        (custom ? '<label class="field"><span>音色 ID</span><input id="ud-x-voiceCustom" class="form-input" data-udx="voiceCustom" maxlength="200" value="' + esc(extra.voiceId) + '"' + off + '></label>' :
          known?.previewUrl ? '<div class="field"><span>试听</span><button type="button" class="button" data-action="ud-voice-preview" data-value="' + esc(known.previewUrl) + '">' + icon(udPlayer?.key===known.previewUrl ? 'stop' : 'mic') + (udPlayer?.key===known.previewUrl ? '停止' : '听一下') + '</button></div>' : '') +
        number('speed','语速',model.speedRange,0.1,'1') + number('vol','音量',model.volRange,0.1,'1') + number('pitch','音调',model.pitchRange,1,'0') +
        (model.emotions.length ? '<label class="field"><span>情绪</span><select id="ud-x-emotion" class="form-input" data-udx="emotion"' + off + '>' + udOption('','自动',extra.emotion) + model.emotions.map((item) => udOption(item,udEmotions[item] || item,extra.emotion)).join('') + '</select></label>' : '') + formats + '</div>';
    }
    if (udBlockedModels.has(model.value)) return '';
    const mureka = model.value==='mureka-9.6';
    const mode = udMusicMode(panel.form);
    const range = [model.minDuration || 120,model.maxDuration || 300];
    return (model.supportsInstrumental ? '<label class="processing-toggle"><input type="checkbox" id="ud-x-instrumental" data-udx="instrumental"' + (extra.instrumental ? ' checked' : '') + off + '><span>纯音乐（没有人声）</span></label>' : '') +
      (extra.instrumental && model.supportsInstrumental ? '' : '<label class="field"><span>歌词' + (model.value.startsWith('music-2.6') ? '（必填）' : '（可留空）') + '</span><textarea id="ud-x-lyrics" class="note-editor" data-udx="lyrics" rows="5" maxlength="5000" placeholder="[Verse]&#10;…&#10;[Chorus]&#10;…"' + off + '>' + esc(extra.lyrics) + '</textarea></label>') +
      '<div class="ud-grid">' + (model.value==='happyshrimp-2.0' ? '<label class="field"><span>歌名（可留空）</span><input id="ud-x-title" class="form-input" data-udx="title" maxlength="50" value="' + esc(extra.title) + '"' + off + '></label>' : '') +
      (mureka && !udLines(extra.audioRefs).length ? '<label class="field"><span>时长（' + range.join('–') + ' 秒）</span><input id="ud-x-musicDuration" type="number" class="form-input" data-udx="musicDuration" min="' + range[0] + '" max="' + range[1] + '" step="1" placeholder="自动" value="' + (extra.musicDuration ?? '') + '"' + off + '></label>' : '') +
      (mureka && mode==='lyrics' ? '<label class="field"><span>人声</span><select id="ud-x-gender" class="form-input" data-udx="gender"' + off + '>' + udOption('','自动',extra.gender) + udOption('female','女声',extra.gender) + udOption('male','男声',extra.gender) + '</select></label>' : '') + '</div>' +
      (mureka && mode==='prompt' && model.styles.length ? '<fieldset class="ud-styles"><legend>曲风（可多选）</legend>' + model.styles.map((item) => '<label><input type="checkbox" data-udx="style" value="' + esc(item) + '"' + (extra.styles.includes(item) ? ' checked' : '') + off + '><span>' + esc(item) + '</span></label>').join('') + '</fieldset>' : '');
  }

  function udExtraInput(control,commit) {
    const key = control.dataset.udx;
    if (!key || !ud || ud.submitting) return Boolean(key);
    const {extra} = ud.form;
    const before = udMusicMode(ud.form);
    let redraw = commit && control.matches('select,[type=checkbox]');
    if (control.matches('select,[type=checkbox]') && !commit) return true;
    if (key==='voiceId') {
      extra.customVoice = control.value==='__custom';
      extra.voiceId = extra.customVoice ? '' : control.value;
      udStopAudio();
    } else if (key==='voiceCustom') extra.voiceId = control.value.slice(0,200);
    else if (['speed','vol','pitch','musicDuration'].includes(key)) {
      const value = control.value.trim()==='' ? null : Number(control.value);
      extra[key] = value===null || !Number.isFinite(value) ? null : key==='musicDuration' ? Math.round(value) : value;
    } else if (key==='instrumental') extra.instrumental = control.checked;
    else if (key==='style') extra.styles = control.checked ? [...new Set([...extra.styles,control.value])] : extra.styles.filter((item) => item!==control.value);
    else if (key==='purpose') extra.purposes[control.dataset.url] = control.value;
    else if (['emotion','format','gender','lyrics','title','audioRefs'].includes(key)) extra[key] = control.value;
    persist();
    // 歌词从无到有会改变可用选项（人声、曲风、参考用途），等输入框失焦再重画，不打断输入。
    if (commit && key==='lyrics' && ud.lyricMode && ud.lyricMode!==udMusicMode(ud.form)) redraw = true;
    ud.lyricMode = redraw ? '' : ud.lyricMode || before;
    syncUpdreamActions();
    if (redraw) setTimeout(renderUpdream);
    return true;
  }

  // ---- 上传 ----
  // PNG / JPEG / WebP 原样上传；其他格式或超过 20 MB 时在本机转成 UPdream 能收的格式。
  async function udImageBlob(dataUrl) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/i.exec(dataUrl);
    if (match) {
      const bytes = Uint8Array.from(atob(match[2]),(letter) => letter.charCodeAt(0));
      if (bytes.length<=udImageLimit) return new Blob([bytes],{type:match[1].toLowerCase()});
    }
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const board = document.createElement('canvas');
    board.width = image.naturalWidth;
    board.height = image.naturalHeight;
    board.getContext('2d').drawImage(image,0,0);
    for (const [type,quality] of [['image/png'],['image/webp',0.95],['image/jpeg',0.9]]) {
      const blob = await new Promise((done) => board.toBlob(done,type,quality));
      if (blob && blob.type===type && blob.size<=udImageLimit) return blob;
    }
    throw new Error('图片超过 20 MB，请先缩小再上传。');
  }

  const udNodeSource = (node,kind) => kind==='images' ? {name:node.name,nodeId:node.id,key:node.dataUrl,blob:() => udImageBlob(node.dataUrl)} :
    {name:node.name,nodeId:node.id,key:node.media.blob,blob:async () => node.media.blob};

  async function udUpload(kind,sources,replace=false) {
    const panel = ud;
    if (!udLive(panel) || panel.uploading || panel.submitting || !sources.length) return;
    const project = panel.projects.list.find((item) => item.id===panel.form.projectId);
    if (!project) { panel.error = '请先选择项目，素材会存进这个项目。'; return renderUpdream(); }
    const model = updreamModelOf(panel);
    const max = udRefSpec(panel,model)[kind][1];
    const current = replace ? [] : kind==='images' ? updreamRefs() : udLines(panel.form.extra.audioRefs);
    // 只收一份素材时，新选的直接替换旧的。
    const kept = max===1 ? [] : current;
    if (kept.length + sources.length > max) { panel.error = '该模型最多 ' + max + (kind==='images' ? ' 张参考图。' : ' 段参考音频。'); return renderUpdream(); }
    const teamId = project.teamId || panel.form.teamId;
    const controller = new AbortController();
    panel.controllers.add(controller);
    panel.uploading = {done:0,total:sources.length};
    panel.error = '';
    panel.notice = '';
    renderUpdream();
    const added = [];
    try {
      for (const source of sources) {
        const cache = udUploadCache.get(source.key) || new Map();
        let url = cache.get(project.id);
        if (!url) {
          url = (await R.updream.upload(await source.blob(),{name:source.name,projectId:project.id,teamId},{signal:controller.signal})).url;
          cache.set(project.id,url);
          udUploadCache.set(source.key,cache);
        }
        udUploads.set(url,{name:source.name,nodeId:source.nodeId || ''});
        if (!added.includes(url)) added.push(url);
        panel.uploading.done++;
        if (udLive(panel)) renderUpdream();
      }
    } catch (error) {
      if (udLive(panel)) panel.error = (added.length ? '已上传 ' + added.length + ' 个，其余没有完成：' : '') + (error.message || '上传素材失败。');
    } finally {
      panel.controllers.delete(controller);
      panel.uploading = null;
      if (udLive(panel)) {
        // 「上传已连接的」按连线顺序整体替换；中途失败就保留原来的地址，免得顺序对不上。
        if (added.length && !(replace && added.length!==sources.length)) {
          const lines = [...new Set([...kept,...added])].join('\n');
          if (panel.generator) panel.form.refs = ''; else if (kind==='images') panel.form.refs = lines; else panel.form.extra.audioRefs = lines;
          panel.picker = '';
          rememberProvider(panel);
        }
        renderUpdream();
      }
    }
  }

  function udChooseFiles(kind) {
    $('#ud-file')?.remove();
    const input = Object.assign(document.createElement('input'),{type:'file',id:'ud-file',hidden:true,multiple:true,
      accept:kind==='images' ? 'image/png,image/jpeg,image/webp,image/gif,image/avif' : '.mp3,.wav,.m4a,.mid'});
    input.addEventListener('change',() => {
      const files = [...input.files];
      input.remove();
      udUpload(kind,files.map((file) => ({name:file.name.replace(/\.[^.]+$/,''),key:file,
        blob:async () => kind==='audios' ? file : udImageBlob(await new Promise((done,fail) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.onerror = () => fail(new Error('读取文件失败。')); reader.readAsDataURL(file); }))})));
    });
    document.body.append(input);
    input.click();
  }

  function udCoreAction(command,control) {
    const {value,id,key} = control.dataset;
    if (!ud) return command==='ud-voice-preview';
    switch (command) {
      case 'ud-pick': ud.picker = ud.picker===value ? '' : value; renderUpdream(); return true;
      case 'ud-file': udChooseFiles(value); return true;
      case 'ud-pick-node': { const node = lookup(id); if (node) udUpload(value,[udNodeSource(node,value)]); return true; }
      case 'ud-mat-up': case 'ud-mat-remove': {
        if (ud.submitting || ud.uploading) return true;
        const lines = value==='images' ? updreamRefs() : udLines(ud.form.extra.audioRefs);
        const index = Number(key);
        const [line] = lines.splice(index,1);
        if (command==='ud-mat-up' && line) lines.splice(Math.max(0,index-1),0,line);
        if (value==='images') ud.form.refs = lines.join('\n'); else ud.form.extra.audioRefs = lines.join('\n');
        rememberProvider(ud);
        syncUpdreamActions();
        renderUpdream();
        return true;
      }
      case 'ud-voice-preview': if (udPlayer?.key===value) udStopAudio(); else udPlay(value,value); renderUpdream(); return true;
      default: return false;
    }
  }

  // ---- 播放：全画布同一时间只放一段 ----
  function udStopAudio() {
    if (!udPlayer) return;
    const {audio,url} = udPlayer;
    udPlayer = null;
    audio.pause();
    audio.removeAttribute('src');
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }

  function udPlay(key,url) {
    udStopAudio();
    const audio = new Audio();
    const player = udPlayer = {key,url,audio};
    const ended = (message) => {
      if (udPlayer!==player) return;
      udStopAudio();
      if (message) toast(message);
      renderGraph();
      renderUpdream();
    };
    audio.addEventListener('ended',() => ended());
    audio.addEventListener('timeupdate',() => {
      const bar = document.querySelector('article[data-node="' + CSS.escape(key) + '"] .ud-progress i');
      if (bar && audio.duration) bar.style.width = Math.min(100,audio.currentTime/audio.duration*100) + '%';
    });
    audio.src = url;
    audio.play().catch(() => ended('这段音频无法播放，可以下载后用其他播放器打开'));
  }

  function toggleUpdreamAudio(node) {
    if (!udAudioNode(node)) return toast('音频还没有载入，请点「重新载入」');
    if (udPlayer?.key===node.id) udStopAudio(); else udPlay(node.id,URL.createObjectURL(node.media.blob));
    renderGraph();
  }

  // ---- 精细透明：白底图 → 黑底图 → 本机合成 ----
  const fineHeld = (node) => node?.updream?.fine?.step==='white' && node.status!=='running' && G.updreamPhase(node.updream.taskStatus)==='done';
  const fineStage = (task) => !task.fine ? '' : task.fine.step==='white' ? '白底图 1/2 ' + updreamStatusLabel(task.taskStatus) :
    task.fine.step==='submitting' ? '正在提交黑底图' : G.updreamPhase(task.taskStatus)==='done' ? '正在合成透明' : '黑底图 2/2 ' + updreamStatusLabel(task.taskStatus);

  // 每张白底图最多提交一次黑底图：复制节点、复制画布或开两个标签页也不会重复扣费。
  const fineLedgerKey = 'canvas-updream-fine';
  const fineLedger = () => { try { const list = JSON.parse(localStorage.getItem(fineLedgerKey)); return Array.isArray(list) ? list : []; } catch { return []; } };
  function fineMark(taskId,sent) {
    const list = fineLedger().filter((id) => id!==taskId);
    if (sent) list.push(taskId);
    try { localStorage.setItem(fineLedgerKey,JSON.stringify(list.slice(-500))); } catch { /* 存不下时仍有节点自己的记录 */ }
  }

  // 黑底图任务失败：退回白底图已完成的状态，要不要再出一次由用户决定。
  function fineBack(node) {
    const {whiteTaskId,whiteUrl,limit} = node.updream.fine;
    fineMark(whiteTaskId,false);
    node.updream = {...node.updream,taskId:whiteTaskId,resultUrls:whiteUrl ? [whiteUrl] : [],taskStatus:'completed',fine:{step:'white',limit}};
    node.error = '黑底图生成失败，白底图还在。可先到 UPdream 项目查看原因。';
  }

  // 白底图还没生成，先用占位地址给黑底图报价（报价只看参考图数量，不会读取这个地址）。
  async function fineQuote(draft,signal) {
    const startedAt = Date.now();
    const first = await R.updream.prepare(draft,{signal});
    const second = await R.updream.prepare({...draft,prompt:CanvasFineMatte.blackPrompt,referenceUrls:['https://www.updream.cn/quote.png']},{signal});
    if (first.estimatedCredits===null || second.estimatedCredits===null) throw new Error('这次没有查到两张图的报价，请重新预估。');
    return {...first,startedAt,estimatedCredits:first.estimatedCredits + second.estimatedCredits,fine:{first:first.estimatedCredits,limit:second.estimatedCredits}};
  }

  // 白底图完成后提交黑底图。只提交一次，报价不能超过用户确认过的数；出错就停下来等用户决定。返回 true 表示继续查询黑底图。
  async function fineNext(node,run,live,approved) {
    const stop = (message) => { node.status = 'error'; node.error = message; return false; };
    const task = node.updream;
    if (task.fine.step==='submitting') return stop('黑底图的提交状态未确认，请先到 UPdream 项目核对。白底图可用外链打开。');
    if (!task.resultUrls[0]) return stop('白底图已完成，但没有返回图片地址，请到 UPdream 项目查看。');
    if (!approved && Date.now() - task.submittedAt > 30*60_000) return stop('白底图已完成。离确认已超过 30 分钟，要点「继续出黑底图」才会提交。');
    const draft = {type:'image',projectId:task.projectId,model:task.model,prompt:CanvasFineMatte.blackPrompt,referenceUrls:[task.resultUrls[0]]};
    if (task.teamId) draft.teamId = task.teamId;
    for (const [key,name] of [['ratio','ratio'],['resolution','image_resolution'],['quality','image_quality']]) if (task.params[name]) draft[key] = task.params[name];
    let quote;
    try {
      quote = await R.updream.prepare(draft,{signal:run.controller.signal});
    } catch (error) {
      return live() ? stop('黑底图还没有提交：' + (error.message || '预估失败。')) : false;
    }
    if (!live()) return false;
    if (quote.estimatedCredits===null) return stop('黑底图还没有提交：这次没有查到报价。');
    if (quote.estimatedCredits > task.fine.limit) {
      const before = task.fine.limit;
      node.updream = {...task,fine:{...task.fine,limit:quote.estimatedCredits}};
      return stop('黑底图还没有提交：报价由 ' + before + ' 变成 ' + quote.estimatedCredits + ' 积分，请确认后再继续。');
    }
    if (fineLedger().includes(task.taskId)) return stop('这张白底图已经提交过黑底图，不会重复提交，请到 UPdream 项目查看。');
    fineMark(task.taskId,true);
    const white = {whiteTaskId:task.taskId,whiteUrl:task.resultUrls[0]};
    // 先存下「已发出」再提交：中途刷新页面也不会再交一次。
    node.updream = {...task,fine:{...task.fine,...white,step:'submitting'}};
    updreamUsedTickets.add(quote.ticket);
    renderGraph();
    if (!await savedNow() || !live()) {
      fineMark(task.taskId,false);
      node.updream = {...task};
      return live() ? stop('黑底图还没有提交：画布没能保存到本机，请先处理保存问题。') : false;
    }
    let made = null;
    let failure = null;
    try {
      // 不带中止信号：停止查询也不会丢掉已经发出的提交。
      made = await R.updream.submit(quote.ticket);
    } catch (error) {
      failure = error;
    }
    if (lookup(node.id)!==node) {
      if (made) toast('黑底图已提交，但节点已移除或画布已切换。任务 ID：' + made.taskId);
      return false;
    }
    if (made) {
      node.updream = {...node.updream,taskId:made.taskId,idempotencyKey:made.idempotencyKey,taskStatus:'submitted',resultUrls:[],
        submittedAt:Date.now(),fine:{...node.updream.fine,step:'black'}};
      persistNow();
      return live();
    }
    if (!failure.unconfirmed) { fineMark(task.taskId,false); node.updream = {...task}; }
    persistNow();
    return live() ? stop(failure.unconfirmed ? '黑底图的提交状态未确认，请先到 UPdream 项目核对。白底图可用外链打开。' : '黑底图还没有提交：' + (failure.message || '提交失败。')) : false;
  }

  // 两张都有了就在本机合成；对不上时保留白底图，不交出坏掉的透明图。
  async function fineFinish(node,run,live,black) {
    const {fine} = node.updream;
    const white = await R.updream.result({...node.updream,taskId:fine.whiteTaskId,index:0},{signal:run.controller.signal});
    if (!live()) return;
    let made = null;
    let problem = '';
    try {
      made = await CanvasFineMatte.combine(white.dataUrl,black.dataUrl);
    } catch (error) {
      if (!error.mismatch) throw error;
      problem = error.message;
    }
    if (!live()) return;
    const shown = made || white;
    node.updream = {...node.updream,fine:{...fine,problem}};
    Object.assign(node,{dataUrl:shown.dataUrl,width:shown.width,height:shown.height,media:null,status:'ready',error:'',svgSource:'',transparency:made ? 'matte' : ''});
    toast(made ? 'UPdream 精细透明 PNG 已回填到画布' : problem + '，没有合成透明图，已保留白底图');
  }

  // ---- 结果卡片 ----
  function updreamReadyMedia(node) {
    const id = esc(node.id);
    if (node.updream.type==='text') return '<div class="node-media updream-media ud-text"><div class="gen-brief note-scroll" aria-label="文本结果">' + cardText(node.updream.resultText || '','存为文本节点查看全文') + '</div></div>';
    if (!udAudioNode(node)) return '<div class="node-media updream-media">' + icon('mic') + '<span>音频没有随草稿保存，请重新载入</span></div>';
    const playing = udPlayer?.key===node.id;
    return '<div class="node-media updream-media ud-sound' + (playing ? ' is-playing' : '') + '"><button type="button" class="ud-play" data-action="updream-play" data-id="' + id + '" aria-label="' + (playing ? '停止' : '播放') + '">' + icon(playing ? 'stop' : 'play') + '</button>' +
      '<span>' + (node.media.duration ? CanvasMedia.durationText(node.media.duration) : '时长未知') + '</span><div class="ud-progress"><i></i></div></div>';
  }

  const updreamPictureless = (node) => Boolean(node?.updream) && ['audio','music','text'].includes(node.updream.type);

  function updreamTextNode(node) {
    const text = node.updream?.resultText;
    if (!text) return toast('还没有文本结果');
    const made = step(() => G.addNode(state,'text',{name:node.name,text,x:node.x+320,y:node.y}));
    renderGraph();
    setSelection('node',made.id);
    reveal(made);
  }

  function downloadUpdreamFile(node) {
    const audio = udAudioNode(node);
    const blob = audio ? node.media.blob : node.updream?.resultText ? new Blob([node.updream.resultText],{type:'text/plain;charset=utf-8'}) : null;
    if (!blob) return toast('还没有可下载的结果');
    const extension = audio ? (/\.([a-z0-9]{2,4})$/i.exec(node.media.name)?.[1] || 'mp3') : 'txt';
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'),{href:url,download:(node.name.replace(/[\\/:*?"<>|\x00-\x1f]/gu,'-').trim() || '结果') + '.' + extension});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),30_000);
  }
