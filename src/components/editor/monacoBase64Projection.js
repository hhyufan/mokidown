// 缓存跟随模型生命周期。图片数据保留在 Monaco 文本树之外，避免分词和软换行反复处理。
const projections = new WeakMap();
const sourceCache = new WeakMap();
const imagePattern = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/gi;

/**
 * 为单个模型建立图片地址与短令牌的双向映射。删除图片后保留条目，
 * 让原生撤销恢复的令牌仍可还原。同一模型中相同的图片共用一个令牌。
 * 只压缩长度达到 256 的图片数据地址，保留媒体类型前缀以便折叠和分词识别。
 * 令牌带有模型独有的随机前缀，不能在不同模型之间直接传递。
 */
export function createBase64Projection() {
  const entries = new Map();
  const images = new Map();
  const nonce = [...globalThis.crypto.getRandomValues(new Uint32Array(4))].map((value) => value.toString(16).padStart(8, '0')).join('');
  const prefix = `MokiBase64${nonce}X`;
  const tokens = new RegExp(`data:image/[\\w.+-]+;base64,${prefix}[0-9]+X`, 'gi');
  /** 判断是否为图片占位串。 */
  const isToken = uri => uri.startsWith(prefix, uri.indexOf(',') + 1);
  return {
    /** 检测正文是否包含内嵌图片。 */
    get hasImages() { return entries.size > 0; },
    isToken,
    /** 检测输入中的占位标记。 */
    includesToken(text) { return text?.includes(prefix); },
    /** 构造图片占位说明。 */
    describe(text) { return text.replace(tokens, '… Base64 …'); },
    /** 将长图片地址替换为短标记。 */
    compact(text) {
      return text.replace(imagePattern, (uri) => {
        // 全部替换可能把紧凑文本整篇写回。令牌后紧跟长串字母时也不能把令牌再次压缩。
        if (uri.length < 256 || isToken(uri)) return uri;
        const existing = images.get(uri);
        if (existing) return existing;
        const token = `${uri.slice(0, uri.indexOf(',') + 1)}${prefix}${entries.size}X`;
        entries.set(token, uri);
        images.set(uri, token);
        return token;
      });
    },
    /** 从映射表还原完整图片地址。 */
    restore(text) {
      return entries.size ? text.replace(tokens, (token) => entries.get(token) ?? token) : text;
    },
    /** 收集投影中的图片范围。 */
    ranges(text) {
      return Array.from(text.matchAll(tokens), match => ({
        start: match.index,
        end: match.index + match[0].length,
        sourceLength: entries.get(match[0])?.length ?? match[0].length,
      }));
    },
  };
}

/** 判断模型是否启用了图片投影，即使尚未遇到长图片地址也可能为真。 */
export function hasBase64Projection(model) {
  return projections.has(model);
}

/** 撤销或删除图片后令牌仍可能留在历史栈中，不能仅看当前正文是否含图。 */
export function hasBase64Tokens(model) {
  return Boolean(projections.get(model)?.projection.hasImages);
}

/** 供折叠和分词使用，返回与 Monaco 偏移一致的短文本。版本不符时直接读模型。 */
export function compactModelValue(model) {
  const cached = sourceCache.get(model);
  return cached && cached.version === model.getVersionId() ? cached.compact : model.getValue();
}

// Monaco 按偏移倒序报告变更，所有位置都相对于变更前的同一份文本。
// 多个版本合并或换行符切换时直接从模型恢复；图片投影则始终以紧凑文本计算偏移。
/** 将模型编辑同步到原文。 */
function applyChanges(previous, event) {
  let end = previous.length;
  const parts = [];
  for (const { rangeOffset, rangeLength, text } of event.changes) {
    if (rangeOffset < 0 || rangeOffset + rangeLength > end) return null;
    if (event.changes.length === 1) {
      return previous.slice(0, rangeOffset) + text + previous.slice(rangeOffset + rangeLength);
    }
    parts.push(previous.slice(rangeOffset + rangeLength, end), text);
    end = rangeOffset;
  }
  return previous.slice(0, end) + parts.reverse().join('');
}

/**
 * 返回用于保存、预览和撤销的完整原文。只有紧邻前一版本的变更事件可用于增量更新。
 * 若事件范围重叠、模型版本跳变或拼接长度不符，则以当前模型为准重建缓存。
 *
 * @param {import('monaco-editor').editor.ITextModel | null} model 当前文档模型。
 * @param {import('monaco-editor').editor.IModelContentChangedEvent} [event] 当前版本的内容变更。
 * @returns {string} 已还原图片数据的文本。
 */
export function sourceModelValue(model, event) {
  if (!model) return '';
  const version = model.getVersionId?.();
  if (version == null) return model.getValue();
  const cached = sourceCache.get(model);
  if (cached?.version === version) return cached.value;
  let compact;
  if (cached && cached.version + 1 === version && event?.versionId === version &&
      !event.isFlush && !event.isEolChange && event.changes.length) {
    compact = applyChanges(cached.compact, event);
    if (compact?.length !== model.getValueLength()) compact = null;
  }
  compact ??= model.getValue();
  const value = restoreBase64ModelText(model, compact);
  sourceCache.set(model, { version, compact, value });
  return value;
}

/** 按 Monaco 选区读取文本，复制或替换时展开选区内完整的图片令牌。 */
export function sourceModelRange(model, range) {
  return restoreBase64ModelText(model, model.getValueInRange(range));
}

// 插件使用完整原文的 UTF-16 偏移，Monaco 使用短令牌。只在插件或查找请求偏移时建立索引，
// 同一版本内的多处读写共享它，普通输入不需要额外扫描全文。
/** 建立投影与原文的偏移索引。 */
function offsetIndex(model) {
  const state = projections.get(model);
  if (!state?.projection.hasImages) return [];
  const version = model.getVersionId();
  if (state.offsets?.version === version) return state.offsets.spans;
  let delta = 0;
  const spans = state.projection.ranges(compactModelValue(model)).map(({ start, end, sourceLength }) => {
    const sourceStart = start + delta;
    delta += sourceLength - (end - start);
    return { compact: { start, end }, source: { start: sourceStart, end: end + delta } };
  });
  state.offsets = { version, spans };
  return spans;
}

/** 查找框从选区取初值时忽略包含令牌的文本，朗读结果时保留行内容并用图片提示替换令牌。 */
export function base64SearchText(model, text, describe = false) {
  const projection = projections.get(model)?.projection;
  if (!projection?.includesToken(text)) return text;
  return describe ? projection.describe(text) : '';
}

/** 超量替换按 LF 搜索，CRLF 文档须按规范化后的文本定位令牌，不能直接套用模型偏移。 */
export function base64SearchRanges(model, text) {
  if (model.getEOL() === '\n') return offsetIndex(model).map(({ compact }) => compact);
  return projections.get(model)?.projection.ranges(text) ?? [];
}

// 排除与令牌相交的匹配，包括跨行匹配和令牌内部的零宽正则。边界外仍可插入文字。
/** 查找匹配的图片标记。 */
function matchedToken(model, spans, match) {
  const start = model.getOffsetAt(match.range.getStartPosition());
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (spans[mid].compact.end <= start) low = mid + 1;
    else high = mid;
  }
  const token = spans[low]?.compact;
  if (token && token.start < model.getOffsetAt(match.range.getEndPosition())) return token;
}

// 正则断言可能在匹配区域以外捕获令牌。不要用这些捕获组生成新的正文。
/** 读取替换表达式中的标记捕获。 */
function capturedToken(model, match) {
  return match.matches?.length > 1 && match.matches.some(text => base64SearchText(model, text) !== text);
}

// 查找、替换一处和选择所有匹配项走不同的模型方法。只拦截已压缩的令牌，
// 使用户显式展开图片后仍可搜索原文。模型销毁后这些闭包随模型一起释放。
/** 避免普通搜索改写图片占位串。 */
function protectSearch(model) {
  const find = model.findMatches;
  if (!find) return;
  /** 过滤落入图片占位区的命中。 */
  model.findMatches = (...args) => {
    const matches = find.apply(model, args);
    if (!matches.length) return matches;
    const spans = offsetIndex(model);
    if (!spans.length) return matches;
    /** 判断结果是否在可见正文内。 */
    const visible = (match) => !matchedToken(model, spans, match) && !capturedToken(model, match);
    const result = matches.filter(visible);
    // 隐藏的匹配不能挤占 Monaco 的结果名额，否则达到上限时会漏掉正文末尾的匹配。
    const limit = args[6] ?? 999; // TextModel.findMatches 的默认返回上限。
    if (matches.length < limit || result.length >= limit) return result;
    args[6] = limit + spans.reduce((n, { compact }) => n + compact.end - compact.start, 0);
    return find.apply(model, args).filter(visible).slice(0, limit);
  };
  for (const [method, boundary] of [['findNextMatch', 'end'], ['findPreviousMatch', 'start']]) {
    const search = model[method];
    /** 包装模型查询以排除占位内容。 */
    model[method] = (...args) => {
      let match = search.apply(model, args);
      if (!match) return null;
      const spans = offsetIndex(model);
      if (!spans.length) return match;
      // 原生查找会绕回起点。每次跳过完整令牌，最多绕行一圈。
      for (let step = 0; match; step++) {
        const token = matchedToken(model, spans, match);
        if (!token) return capturedToken(model, match) ? null : match;
        if (step === spans.length) return null;
        args[1] = model.getPositionAt(token[boundary]);
        match = search.apply(model, args);
      }
      return null;
    };
  }
}

/** 在两套偏移之间转换。落入令牌内部时返回指定边界，令牌外的普通文字按累计长度差平移。 */
function translate(spans, offset, from, to, edge) {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (spans[mid][from].start < offset) low = mid + 1;
    else high = mid;
  }
  const span = spans[low - 1];
  if (!span) return offset;
  if (offset < span[from].end) return span[to][edge];
  return span[to].end + offset - span[from].end;
}

/** 将模型行列号换算为原文中从零开始的 UTF-16 偏移。令牌内部的位置归到图片起点。 */
export function sourceModelOffset(model, position) {
  return translate(offsetIndex(model), model.getOffsetAt(position), 'compact', 'source', 'start');
}

/**
 * 将插件的原文偏移转换为模型位置。仅在端点进入隐藏区域时调用 reveal 展开该处，
 * 整段选图或选中图后的文字无需改动模型。若令牌内部无法定位则抛出 RangeError，
 * 避免把精确选区悄然挪到图片边界。
 */
export function sourceModelPosition(model, offset, reveal) {
  const spans = offsetIndex(model);
  const compact = translate(spans, offset, 'source', 'compact', 'start');
  if (translate(spans, compact, 'compact', 'source', 'start') === offset) {
    const position = model.getPositionAt(compact);
    reveal(position, false);
    return position;
  }
  // 令牌起点本身可以放置光标。向内探一个字符找到要展开的图片，再按新版本换算。
  if (!reveal(model.getPositionAt(compact + 1), true)) throw new RangeError('Image selection unavailable');
  return model.getPositionAt(translate(offsetIndex(model), offset, 'source', 'compact', 'start'));
}

/**
 * 插件传入的是已校验、按原文偏移升序排列的不重叠修改。只改图片内部时，
 * 保留未选中的前后缀，并把落入同一令牌的多处修改合并，交给 Monaco 一次撤销。
 */
export function compactModelEdits(model, edits) {
  const spans = offsetIndex(model);
  if (!spans.length) return edits;
  const source = sourceModelValue(model);
  const groups = [];
  for (const edit of edits) {
    const from = translate(spans, edit.from, 'source', 'compact', 'start');
    let group = groups.at(-1);
    if (!group || from >= group.to) {
      group = { from, cursor: translate(spans, from, 'compact', 'source', 'start'), parts: [] };
      groups.push(group);
    }
    group.parts.push(source.slice(group.cursor, edit.from), edit.text);
    group.cursor = edit.to;
    group.to = translate(spans, edit.to, 'source', 'compact', 'end');
  }
  return groups.map(({ from, to, parts, cursor }) => {
    const end = translate(spans, to, 'compact', 'source', 'end');
    parts.push(source.slice(cursor, end));
    return { from, to, text: parts.join('') };
  });
}

/**
 * 根据原文创建模型。启用投影后，全文替换和增量编辑都先压缩长图片地址，
 * 落在令牌内部的编辑边界向外扩展至完整令牌。显式展开时临时允许写入原始数据。
 * 模型的 getValue 仍返回紧凑文本，保存、预览、跨模型传递内容时应读 sourceModelValue。
 */
export function createBase64Model(monaco, value, language, uri, enabled = language === 'markdown') {
  const projection = enabled ? createBase64Projection() : null;
  const compact = projection?.compact(value) ?? value;
  const model = monaco.editor.createModel(compact, language, uri);
  // BOM 与换行规范化可能改变初始内容，不能把原文直接当作规范化后的文本。
  if (model.getValueLength?.() === compact.length && !compact.includes('\r')) {
    sourceCache.set(model, { version: model.getVersionId(), compact, value });
  }
  if (!projection) return model;
  const readRange = model.getValueInRange.bind(model);
  const write = model.setValue.bind(model);
  const push = model.pushEditOperations.bind(model);
  const apply = model.applyEdits.bind(model);
  let revealing = false;
  /** 调整编辑范围以保护内嵌图片。 */
  const edits = (operations) => {
    if (revealing) return operations;
    // 图片令牌不跨行。只需检查操作两端的行，区间内部的令牌会被完整替换。
    const lines = new Map();
    /** 检查编辑端点是否触及图片。 */
    const boundary = (line, column, edge) => {
      if (!projection.hasImages) return column;
      if (!lines.has(line)) lines.set(line, projection.ranges(model.getLineContent(line)));
      const token = lines.get(line).find(({ start, end }) => start < column - 1 && column - 1 < end);
      return token ? token[edge] + 1 : column;
    };
    return operations.map((edit) => {
      const { startLineNumber, startColumn, endLineNumber, endColumn } = model.validateRange?.(edit.range) ?? edit.range;
      const start = boundary(startLineNumber, startColumn, 'start');
      const end = boundary(endLineNumber, endColumn, 'end');
      const text = edit.text == null ? edit.text : projection.compact(edit.text);
      if (start === startColumn && end === endColumn && text === edit.text) return edit;
      return {
        ...edit,
        range: new monaco.Range(startLineNumber, start, endLineNumber, end),
        text,
      };
    });
  };
  /** 整体替换模型时重新生成投影。 */
  model.setValue = (text) => write(projection.compact(text));
  /** 在撤销栈中记录投影后的操作。 */
  model.pushEditOperations = (selections, operations, cursor, ...rest) =>
    push(selections, edits(operations), cursor, ...rest);
  /** 应用与原文保持同步的编辑。 */
  model.applyEdits = (operations, ...rest) => apply(edits(operations), ...rest);
  projections.set(model, {
    projection,
    /** 替换指定范围并维护图片映射。 */
    replace(range, open) {
      const text = readRange(range);
      revealing = true;
      try {
        model.pushStackElement();
        push(null, [{ range, text: open ? projection.restore(text) : projection.compact(text) }], () => null);
        model.pushStackElement();
      } finally {
        revealing = false;
      }
    },
  });
  protectSearch(model);
  return model;
}

/** 还原来自指定模型的文本片段。没有投影或无法识别的令牌均保持原样。 */
export function restoreBase64ModelText(model, text) {
  return projections.get(model)?.projection.restore(text) ?? text;
}

/** 全文扫描时由偏移换算位置；增量扫描时 text 仅包含第 lineNumber 行。 */
export function projectedBase64Ranges(model, text, lineNumber) {
  const projection = projections.get(model)?.projection;
  if (!projection) return [];
  return [...text.matchAll(imagePattern)].map((match) => {
    const from = lineNumber ? { lineNumber, column: match.index + 1 } : model.getPositionAt(match.index);
    return {
      line: from.lineNumber,
      start: from.column,
      end: from.column + match[0].length,
      token: projection.isToken(match[0]),
    };
  });
}

/**
 * 在指定范围内切换图片原文与短令牌。用独立的原生撤销步骤隔开前后的编辑，
 * 保持还原后的文档内容不变。未启用投影的模型无需改写。
 */
export function toggleBase64Projection(model, range, open) {
  projections.get(model)?.replace(range, open);
}
