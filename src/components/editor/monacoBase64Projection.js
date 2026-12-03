// Keep image bytes outside Monaco's text buffer, tokenizer and wrapping engine.
// Entries survive deletion so native undo can restore their compact tokens.
const projections = new WeakMap();
const imagePattern = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/gi;

export function createBase64Projection() {
  const entries = new Map();
  const images = new Map();
  const nonce = [...globalThis.crypto.getRandomValues(new Uint32Array(4))].map((value) => value.toString(16).padStart(8, '0')).join('');
  const prefix = `MokiBase64${nonce}X`;
  const tokens = new RegExp(`data:image/[\\w.+-]+;base64,${prefix}[0-9]+X`, 'g');
  return {
    compact(text) {
      return text.replace(imagePattern, (uri) => {
        if (uri.length < 256 || entries.has(uri)) return uri;
        const existing = images.get(uri);
        if (existing) return existing;
        const token = `${uri.slice(0, uri.indexOf(',') + 1)}${prefix}${entries.size}X`;
        entries.set(token, uri);
        images.set(uri, token);
        return token;
      });
    },
    restore(text) {
      return text.replace(tokens, (token) => entries.get(token) ?? token);
    },
    ranges(text) {
      return [...text.matchAll(tokens)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
    },
  };
}

export function hasBase64Projection(model) {
  return projections.has(model);
}

export function sourceModelValue(model) {
  return model ? projections.get(model)?.readSource() ?? model.getValue() : '';
}

export function sourceModelRange(model, range) {
  return restoreBase64ModelText(model, model.getValueInRange(range));
}

export function createBase64Model(monaco, value, language, uri, enabled = language === 'markdown') {
  if (!enabled) return monaco.editor.createModel(value, language, uri);
  const projection = createBase64Projection();
  const compact = projection.compact(value);
  const model = monaco.editor.createModel(compact, language, uri);
  const readRange = model.getValueInRange.bind(model);
  const read = (...args) => readRange(model.getFullModelRange(), ...args);
  let sourceVersion = read() === compact ? model.getVersionId() : -1;
  let sourceValue = sourceVersion === -1 ? '' : value;
  const write = model.setValue.bind(model);
  const push = model.pushEditOperations.bind(model);
  const apply = model.applyEdits.bind(model);
  let revealing = false;
  const edits = (operations) => {
    if (revealing) return operations;
    const tokens = projection.ranges(read());
    return operations.map((edit) => {
      let start = model.getOffsetAt({ lineNumber: edit.range.startLineNumber, column: edit.range.startColumn });
      let end = model.getOffsetAt({ lineNumber: edit.range.endLineNumber, column: edit.range.endColumn });
      // Treat compact image URIs as atomic: backspace/delete must never leave
      // half a token that could then be saved as broken image data.
      for (const token of tokens) {
        if (start < token.end && end > token.start) {
          start = Math.min(start, token.start);
          end = Math.max(end, token.end);
        }
      }
      const from = model.getPositionAt(start);
      const to = model.getPositionAt(end);
      return {
        ...edit,
        range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column),
        text: edit.text == null ? edit.text : projection.compact(edit.text),
      };
    });
  };
  model.setValue = (text) => write(projection.compact(text));
  model.pushEditOperations = (selections, operations, cursor, ...rest) =>
    push(selections, edits(operations), cursor, ...rest);
  model.applyEdits = (operations, ...rest) => apply(edits(operations), ...rest);
  projections.set(model, {
    projection,
    readSource() {
      const version = model.getVersionId();
      if (version !== sourceVersion) {
        sourceValue = projection.restore(read());
        sourceVersion = version;
      }
      return sourceValue;
    },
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
  return model;
}

export function restoreBase64ModelText(model, text) {
  return projections.get(model)?.projection.restore(text) ?? text;
}

export function projectedBase64Ranges(model, text) {
  if (!projections.has(model)) return [];
  return [...text.matchAll(imagePattern)].map((match) => {
    const from = model.getPositionAt(match.index);
    return { line: from.lineNumber, start: from.column, end: from.column + match[0].length };
  });
}

export function toggleBase64Projection(model, range, open) {
  projections.get(model)?.replace(range, open);
}
