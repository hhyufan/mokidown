// Fill the free-form slots for which Mermaid's language service offers no syntax.
// Keep references and keyword choices with the parser, including inside incomplete calls.
const snippet = (label, insertText) => ({ label, insertText, kind: 'snippet' });
const quoted = (name, end = '') => snippet(name, '"${1:' + name + '}"' + end);

function c4(before, closing, doc, from) {
  if (!before) return [snippet('direction', 'direction ${1:LR}')];
  if (/^direction\s+$/.test(before)) {
    return ['TB', 'BT', 'LR', 'RL'].map((label) => ({ label, kind: 'value' }));
  }
  // Count only separators the parser recognized as operators. Labels can
  // contain commas and parentheses, even while the call is still incomplete.
  const tokens = doc.semanticTokens();
  const start = from - before.length;
  const i = tokens.findLastIndex((token) => token.range.start <= start);
  if (tokens[i]?.type !== 'keyword' || tokens[i].range.start !== start) return [];
  const macro = doc.text.slice(start, tokens[i].range.end);
  if (!before.startsWith(macro + '(')) return [];
  if (/Boundary|Node/.test(macro) && /\)\s*$/.test(before)) {
    return [snippet('block', '{\n  Container(${1:api}, "${2:API}")\n}')];
  }
  let slot = 0;
  for (let j = i + 1; j < tokens.length && tokens[j].range.start < from; j++) {
    if (tokens[j].type !== 'operator') continue;
    const char = doc.text[tokens[j].range.start];
    if (char === ')') return [];
    if (char === ',') slot++;
  }
  if (!/[(,]\s*$/.test(before)) return [];
  const end = closing === ')' ? '' : ')';
  if (macro === 'UpdateLayoutConfig') {
    if (!slot) return [snippet('shapes, boundaries', '${1:3}, ${2:2}' + end)];
    return slot === 1 ? [snippet('boundaries', '${1:2}' + end)] : [];
  }
  if (macro === 'UpdateElementStyle' && slot === 1)
    return [snippet('bgColor', '"${1:#4080ff}"' + end)];
  if (macro === 'UpdateRelStyle' && slot === 2)
    return [snippet('textColor', '"${1:#404040}"' + end)];
  if (/^(?:BiRel|Rel(?:_\w+|Index)?)$/.test(macro)) {
    if (macro === 'RelIndex' && !slot) return [snippet('index', '${1:1}, ')];
    const label = macro === 'RelIndex' ? 3 : 2;
    if (slot === label) return [snippet('label', '"${1:Uses}"' + end)];
    return slot === label + 1 ? [quoted('technology', end)] : [];
  }
  if (macro.startsWith('Update')) return [];
  if (!slot) return [snippet('alias', '${1:id}, "${2:Label}"' + end)];
  if (slot === 1) return [snippet('label', '"${1:Label}"' + end)];
  const technology = /^(?:Container|Component)/.test(macro) && !macro.endsWith('Boundary');
  if (technology && slot === 2) return [quoted('technology', end)];
  if (/Boundary|Node/.test(macro))
    return slot === 2 && !macro.endsWith('_Boundary') ? [quoted('type', end)] : [];
  return slot === (technology ? 3 : 2) ? [quoted('description', end)] : [];
}

function c4Beta(before) {
  if (/^style\s+\S+\s+.*\b(?:color|fill|stroke):\s*$/.test(before)) {
    return [snippet('color', '${1:#4080ff}')];
  }
  if (/(?:-->|<-->|<--|---)\s*\S+\s+:\s*$/.test(before)) return [quoted('description')];
  if (/(?:-->|<-->|<--|---)\s*\S+\s+$/.test(before)) return [snippet('label', ': "${1:Uses}"')];
  if (/^deploymentNode\s+.*\sinstances\s+$/.test(before)) return [snippet('instances', '"${1:2}"')];
  const element =
    /^(person|softwareSystem|container|component|group|deploymentNode|infrastructureNode)\s+\S+\s+((?:"[^"]*"\s+)*)$/.exec(
      before,
    );
  if (!element) return [];
  if (!element[2]) return [quoted('name')];
  const count = element[2].match(/"/g).length / 2;
  if (count === 1) return [quoted('description')];
  return count === 2 && !/^(?:person|softwareSystem)$/.test(element[1])
    ? [quoted('technology')]
    : [];
}

function eventModel(before, doc, indent) {
  if (/^(?:tf|rf|timeframe|resetframe)\s+$/.test(before)) {
    // Frame IDs are unique across both kinds of frame, with at most three digits.
    const frames = doc.symbols().filter((s) => s.kind === 'frame');
    const next = frames.reduce((max, s) => Math.max(max, Number(s.name)), 0) + 1;
    if (next > 999) return [];
    const id = String(next).padStart(frames.at(-1)?.name.length ?? 2, '0');
    return [{ label: id, insertText: id + ' ', kind: 'value' }];
  }
  if (
    /^(?:tf|rf|timeframe|resetframe)\s+\d{1,3}\s+(?:ui|pcr|processor|cmd|command|evt|event|rmo|readmodel)\s+$/.test(
      before,
    )
  ) {
    return [snippet('name', '${1:Name}')];
  }
  // A block's closing brace must start at column one.
  if (!indent && /^data\s+$/.test(before)) {
    return [snippet('payload', '${1:Payload} {\n  ${2:Text}\n}')];
  }
  if (!indent && /^(?:data\s+\w+|note\s+\d{1,3})\s+$/.test(before)) {
    return [snippet('block', '{\n  ${1:Text}\n}')];
  }
  return [];
}

function wardley(before, closing, doc, offset) {
  // The parser omits the folding range until a pipeline has its first child.
  const brace = doc
    .semanticTokens()
    .findLast(
      ({ type, range }) =>
        type === 'operator' && range.start < offset && /[{}]/.test(doc.text[range.start]),
    );
  const pipeline = brace && doc.text[brace.range.start] === '{';
  if (!before && !pipeline) {
    return doc
      .symbols()
      .filter((s) => s.kind === 'node')
      .map(({ name, nameRange }) => {
        const quote = doc.text[nameRange.start - 1];
        const insertText = /['"]/.test(quote) ? quote + name + quote : name;
        return { label: name, insertText, kind: 'variable' };
      });
  }
  if (/^(?:component|anchor)\s+$/.test(before)) {
    const values = pipeline ? '[${2:0.5}]' : '[${2:0.7}, ${3:0.5}]';
    return [snippet('name', '${1:Name} ' + values)];
  }
  if (/^note\s+$/.test(before)) return [snippet('text', '"${1:Note}" [${2:0.5}, ${3:0.5}]')];
  const open = /\[\s*$/.test(before);
  const text = before.replace(/\[\s*$/, '').trimEnd();
  const coords = (label, values) => [
    snippet(label, (open ? '' : '[') + values + (closing === ']' ? '' : ']')),
  ];
  if (text === 'size') return coords('width, height', '${1:900}, ${2:600}');
  if (/^component\s+.+\]\s+label$/.test(text)) return coords('x, y', '${1:12}, ${2:-8}');
  if (/^evolve\s+.+/.test(text) && !open && !/\s\d+(?:\.\d+)?$/.test(text)) {
    return [snippet('evolution', '${1:0.85}')];
  }
  if (
    /^(?:component|anchor|accelerator|deaccelerator|note|annotations)\b[^[]*\[\s*[\d.]+,\s*$/.test(
      before,
    ) &&
    !pipeline
  ) {
    return [snippet('evolution', closing === ']' ? '${1:0.5}' : '${1:0.5}]')];
  }
  if (/^(?:(?:component|anchor|accelerator|deaccelerator|note)\s+[^[]+|annotations)$/.test(text)) {
    if (pipeline) return coords('evolution', '${1:0.5}');
    return coords('visibility, evolution', '${1:0.7}, ${2:0.5}');
  }
  return [];
}

const ruleBodies = {
  railroad: '= terminal("${2:word}")',
  'railroad-ebnf': '= "${2:a}" | "${3:b}"',
  'railroad-abnf': '= "${2:a}" / "${3:b}"',
  'railroad-peg': '<- "${2:a}" / "${3:b}"',
};

function railroad(type, before, closing, doc, from) {
  if (!before) {
    const last = doc.text.slice(0, from).trimEnd();
    if (/(?:[=|,/(]|<-)$/.test(last)) return [];
    return [snippet('rule', '${1:expr} ' + ruleBodies[type] + ';')];
  }
  if (type === 'railroad') {
    const end = closing === ')' ? '' : ')';
    if (/\b(?:terminal|special)\(\s*$/.test(before)) return [snippet('text', '"${1:word}"' + end)];
    if (/\bnonterminal\(\s*$/.test(before)) {
      return doc
        .symbols()
        .filter((s) => s.kind === 'rule')
        .map(({ name }) => ({
          label: name,
          insertText: '"' + name + '"' + end,
          kind: 'variable',
        }));
    }
    return [];
  }
  const start =
    type === 'railroad-peg'
      ? /(?:<-|[/(!&])\s*$/
      : type === 'railroad-ebnf'
        ? /[=|,([{]\s*$/
        : /[=/([*]\s*$/;
  if (!start.test(before)) return [];
  const items = [snippet('literal', '"${1:word}"')];
  if (type === 'railroad-abnf') items.push(snippet('range', '%x${1:30}-${2:39}'));
  if (type === 'railroad-ebnf') items.push(snippet('repeat', '{ "${1:word}" }'));
  if (type === 'railroad-peg') items.push(snippet('choice', '("${1:a}" / "${2:b}")'));
  return items;
}

function outline(type, doc, from, indent) {
  if (type === 'treeView') {
    return [
      snippet('folder', '${1:src} icon(folder)\n  ${2:index.js}'),
      snippet('file', '${1:notes.md} icon(file)'),
    ];
  }
  if (type === 'ishikawa') {
    const effect = doc
      .semanticTokens()
      .some(({ type, range }) => type === 'string' && range.start < from);
    return effect
      ? [snippet('cause', '${1:Cause}'), snippet('cause with details', '${1:Cause}\n  ${2:Detail}')]
      : [snippet('effect', '${1:Effect}\n  ${2:Cause}\n    ${3:Detail}')];
  }
  const root = doc.symbols().find((s) => s.kind === 'node' && s.nameRange.start < from);
  if (!root) return [snippet('root', 'root((${1:Topic}))')];
  const depth = doc.lines().position(root.nameRange.start).column;
  const pad = indent <= depth ? ' '.repeat(depth + 2 - indent) : '';
  return [snippet('branch', pad + '${1:Branch}'), snippet('node', pad + '${1:id}[${2:Topic}]')];
}

const facets = new Set([
  'c4',
  'eventmodeling',
  'wardley',
  'railroad',
  'mindmap',
  'ishikawa',
  'treeView',
]);

export function completeSpecial(source, offset, header, doc) {
  const type = doc.facet?.id;
  if (!facets.has(type)) return [];
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  // While typing, an unfinished string can be split into several ordinary
  // tokens. Its punctuation must not start a new argument or alternative.
  if (
    doc
      .diagnostics()
      .some(
        ({ code, range }) =>
          range.start < offset &&
          (code === 'UNCLOSED_COMMENT' ||
            code === 'UNCLOSED_DATA' ||
            (code === 'UNCLOSED_STRING' && range.start >= lineStart)),
      )
  )
    return [];
  const line = source.slice(lineStart, offset);
  const prefix = line.match(/[\p{L}\d_]+$/u)?.[0] ?? '';
  const from = offset - prefix.length;
  const to = offset + (prefix ? source.slice(offset).match(/^[\p{L}\d_]*/u)[0].length : 0);
  const closing = source[to];
  if (closing && !/[\s)\];]/.test(closing)) return [];
  const before = line.slice(0, line.length - prefix.length).trimStart();
  const indent = line.length - line.trimStart().length;
  let items;
  if (type === 'c4') items = header === 'c4-beta' ? c4Beta(before) : c4(before, closing, doc, from);
  else if (type === 'eventmodeling') items = eventModel(before, doc, indent);
  else if (type === 'wardley') items = wardley(before, closing, doc, offset);
  else if (type === 'railroad')
    items = railroad(header.toLowerCase().replace(/-beta$/, ''), before, closing, doc, from);
  else if (!before) items = outline(type, doc, from, indent);
  else return [];
  return items
    .filter((item) => item.label.toLowerCase().startsWith(prefix.toLowerCase()))
    .map((item) => ({ from, to, insertText: item.label, ...item }));
}
