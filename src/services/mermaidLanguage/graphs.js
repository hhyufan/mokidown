// A trailing blank at EOF can be consumed as a class statement separator. An
// unfinished composite state or requirement can put the probe back at top level.
// Complete the input for the parser only, preserving every authored offset.
export function graphCompletionSource(source, header) {
  if (/^classDiagram$/i.test(header)) return /[ \t]$/.test(source) ? source + '\n' : source;
  if (!/^(?:stateDiagram(?:-v2)?|requirementDiagram)$/i.test(header)) return source;
  let depth = 0;
  for (const line of source.split('\n')) {
    const text = line.split('%%', 1)[0].trim();
    if (text.startsWith('}')) depth = Math.max(0, depth - 1);
    else if (text.endsWith('{') && /^(?:state|\w*requirement|designConstraint|element|accDescr)\b/i.test(text)) depth++;
  }
  return source + '\n}'.repeat(depth);
}

const styleValues = {
  fill: ['none', 'transparent', '#fff', '#e0f2fe'],
  stroke: ['none', '#333', '#0284c7'],
  'stroke-width': ['1px', '2px', '3px'],
  'stroke-dasharray': ['none', '5 5', '3 2'],
  color: ['#333', '#fff'],
  'font-size': ['12px', '14px', '16px'],
  'font-weight': ['normal', 'bold'],
  'font-style': ['normal', 'italic'],
  opacity: ['0', '0.5', '1'],
};

// In ER diagrams the "{" of a crow's foot (||--o{) never opens a member list.
function inMembers(source, lineStart, isClass) {
  const lines = source.slice(0, lineStart).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].split('%%', 1)[0].trim();
    if (line.startsWith('}')) return false;
    if (!line.endsWith('{')) continue;
    return isClass ? /^class\s+/i.test(line) : /^(?:[^\s{}|.]+|"[^"]+")\s*(?:\[[^\]]+\]\s*)?\{$/.test(line);
  }
  return false;
}

const styled = /^(?:graph|flowchart(?:-elk)?|swimlane|agentflow|classDiagram|stateDiagram(?:-v2)?|erDiagram|requirementDiagram|block|usecase)(?:-beta)?$/i;
const classTypes = ['String', 'int', 'boolean', 'float', 'double', 'Date', 'List', 'void'];
const attributeTypes = ['int', 'string', 'boolean', 'float', 'decimal', 'date', 'datetime', 'uuid', 'varchar'];

export function completeGraphs(source, offset, header) {
  if (!styled.test(header)) return [];
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  const line = source.slice(lineStart, offset).trimStart();
  const suffix = source.slice(offset);
  const items = [];
  function offer(prefix, labels, kind, insert = label => label) {
    const from = offset - prefix.length;
    const to = offset + (suffix.match(/^[\w-]+/)?.[0].length ?? 0);
    for (const label of labels) {
      if (!label.toLowerCase().startsWith(prefix.toLowerCase())) continue;
      items.push({ label, kind, insertText: insert(label), from, to });
    }
  }

  const style = line.match(/^(?:style|classDef|linkStyle)\s+\S+\s+(.*)$/i);
  if (style) {
    const declaration = style[1].slice(style[1].lastIndexOf(',') + 1).trimStart();
    const value = declaration.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (value && Object.hasOwn(styleValues, value[1])) {
      offer(value[2], styleValues[value[1]], 'value');
    } else if (/^[\w-]*$/.test(declaration)) {
      offer(declaration, Object.keys(styleValues), 'property',
        name => /^\s*:/.test(suffix.replace(/^[\w-]+/, '')) ? name : name + ':');
    }
  } else if (/^block(?:-beta)?$/i.test(header) && /^columns\s+\d*$/i.test(line)) {
    offer(line.trim().split(/\s+/)[1] ?? '', ['1', '2', '3', '4'], 'value');
  } else if (/^erDiagram$/i.test(header)) {
    const attribute = line.replace(/^[^\s{}|.]+\s*\{\s*/, '');
    if (/^\w*$/.test(attribute) && (line !== attribute || inMembers(source, lineStart, false))) {
      offer(attribute, attributeTypes, 'type');
    }
  } else if (/^classDiagram$/i.test(header)) {
    const member = line.replace(/^(?:class\s+[^{]+\{|[\p{L}\p{N}_$-]+\s*:(?!:))\s*/iu, '');
    if (member === line && !inMembers(source, lineStart, true)) return [];
    if (/^[+#~-]?\s*\w*$/.test(member)) offer(member.replace(/^[+#~-]\s*/, ''), classTypes, 'type');
    if (!member || member.startsWith('<')) {
      offer(member, ['<<interface>>', '<<abstract>>', '<<service>>', '<<enumeration>>'], 'type',
        name => /^\w*>>/.test(suffix) ? name.slice(0, -2) : name);
    }
    if (!member) {
      offer('', ['+', '-', '#', '~'], 'operator');
      offer('', ['+String name'], 'snippet', () => '+${1:String} ${2:name}');
      offer('', ['+run()'], 'snippet', () => '+${1:run}()');
    }
  }
  return items;
}

// The service returns members as one token, even for "name(type arg) ReturnType".
function highlightMember(text, start, out) {
  const parts = [...text.matchAll(/<<[^<>]+>>|[\p{L}\p{N}_]+(?:~[^~\n]+~)?(?:\[\])?|[+#~$*():,-]/gu)];
  for (const [i, part] of parts.entries()) {
    const word = part[0];
    const from = start + part.index;
    const next = parts[i + 1]?.[0];
    const previous = parts[i - 1]?.[0];
    let kind = 'variable';
    if (/^[+#~$*-]$/.test(word)) kind = 'operator';
    else if (/^[():,]$/.test(word)) kind = 'punctuation';
    else if (next === '(') kind = 'function';
    else if (word.startsWith('<<') || previous === ')' || (previous === ':' && i > 1)
      || (next && /^[\p{L}\p{N}_]/u.test(next))) kind = 'type';
    out.push({ from, to: from + word.length, kind });
  }
}

// Mermaid splits @{} metadata at double quotes, but not at keys or commas.
// Walk the whole field list so punctuation inside a label stays literal.
function highlightMetadata(text, start, out) {
  const fields = /"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|[,:{}]|[^\s,:"'{}]+/g;
  for (const part of text.matchAll(fields)) {
    const word = part[0];
    const from = start + part.index;
    let kind = 'value';
    if (/^[,:{}]$/.test(word)) kind = 'punctuation';
    else if (/^\s*:/.test(text.slice(part.index + word.length))) kind = 'property';
    else if (/^['"]/.test(word)) kind = 'string';
    else if (/^-?\d+(?:\.\d+)?$/.test(word)) kind = 'number';
    out.push({ from, to: from + word.length, kind });
  }
}

export function highlightGraphs(source, header, spans) {
  const isClass = /^classDiagram$/i.test(header);
  const isEr = /^erDiagram$/i.test(header);
  if (!isClass && !isEr && !/^(?:graph|flowchart(?:-elk)?|swimlane|agentflow|sequenceDiagram)(?:-beta)?$/i.test(header)) {
    return [];
  }
  const out = [];
  let classDeclaration = false;
  let inBody = false;
  let attributeType = true;
  for (let i = 0; i < spans.length; i++) {
    const { from, to, kind } = spans[i];
    const text = source.slice(from, to);
    if (kind === 'macro' && text === '@{') {
      while (spans[i + 1]?.kind === 'macro' && !source.startsWith('%%', spans[i + 1].from)) i++;
      highlightMetadata(source.slice(to, spans[i].to), to, out);
    } else if (isClass || isEr) {
      if (kind === 'keyword') classDeclaration = text === 'class';
      if (kind === 'operator' && (text === '{' || text === '}')) {
        inBody = text === '{' && (isEr || classDeclaration);
        attributeType = true;
      } else if (inBody && kind === 'variable') {
        if (isClass) highlightMember(text, from, out);
        else {
          if (attributeType) out.push({ from, to, kind: 'type' });
          attributeType = !attributeType;
        }
      } else if (isClass && kind === 'string' && text.startsWith(':') && spans[i - 1]?.kind === 'class') {
        // A standalone "Class : member" is distinct from "A --> Class : label".
        const line = source.lastIndexOf('\n', from - 1) + 1;
        if (!source.slice(line, spans[i - 1].from).trim()) highlightMember(text, from, out);
      }
    }
  }
  return out;
}
