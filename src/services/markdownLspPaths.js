// 编辑器和 Node 下的 Marksman 验证脚本共用这组路径转换，界面文案由调用方提供。
// Marksman 使用相对工作区根目录的路径，编辑器按当前文档寻址。分段编码以保留目录分隔符。
/** 编码语言服务中的文档路径。 */
const encodePath = (value) => value.split('/').map(encodeURIComponent).join('/');
/** 将文档地址还原为本地路径。 */
const decodePath = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};
/** 判断当前位置是否处于代码范围。 */
function insideCode(text) {
  let opened = 0;
  for (const match of text.matchAll(/(?<!\\)`+/g)) {
    if (!opened) opened = match[0].length;
    else if (opened === match[0].length) opened = 0;
  }
  return Boolean(opened);
}

/**
 * 识别光标所在的 Markdown 相对链接或图片地址，排除代码、协议地址、根路径、锚点和查询串。
 * @param {object} model 提供文档全文的 Monaco 模型。
 * @param {object} position 从 1 起算的 Monaco 光标位置。
 * @returns {object|null} 目录、已输入的部分及从 0 起算的 LSP 替换区间，区间也覆盖光标后的路径尾部。
 */
export function markdownLinkContext(model, position) {
  const lines = model.getValue().split(/\r?\n/);
  const line = lines[position.lineNumber - 1] || '';
  const cursor = position.column - 1;
  const match = line.slice(0, cursor).match(/!?\[[^\]\n]*\]\(\s*(<?)([^)>\n]*)$/);
  if (!match) return null;
  if (insideCode(line.slice(0, match.index))) return null;
  const prefix = match[2];
  if (/^(?:[a-z][\w+.-]*:|\/|#)/i.test(prefix) || /[?#]/.test(prefix)) return null;
  let fence = null;
  for (const previous of lines.slice(0, position.lineNumber - 1)) {
    const marker = previous.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (!marker) continue;
    if (!fence) fence = marker[1];
    else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
  }
  if (fence) return null;
  const lastSlash = prefix.lastIndexOf('/');
  const directory =
    prefix === '.'
      ? './'
      : prefix === '..'
        ? '../'
        : lastSlash >= 0
          ? prefix.slice(0, lastSlash + 1)
          : './';
  const partial = prefix === '.' || prefix === '..' ? '' : prefix.slice(lastSlash + 1);
  const tail = line.slice(cursor).match(match[1] ? /^[^>\n]*/ : /^[^\s)\n]*/)?.[0] || '';
  return {
    prefix,
    directory,
    partial,
    range: {
      start: { line: position.lineNumber - 1, character: cursor - prefix.length },
      end: { line: position.lineNumber - 1, character: cursor + tail.length },
    },
  };
}

/**
 * 把以单个斜杠开头的工作区路径改写为当前文档的相对地址，保留查询串和片段。
 * @param {string} value 语言服务器给出的地址。非根路径或跨主机地址原样返回。
 * @param {{rootUri: string, uri: string}} document 工作区根和当前文档的 URI。
 * @returns {string} 可写入 Markdown 的路径。URI 或百分号编码无效时会抛出异常。
 */
export function relativeMarkdownPath(value, document) {
  if (!value.startsWith('/') || value.startsWith('//')) return value;
  const root = new URL(document.rootUri);
  root.pathname = root.pathname.replace(/\/?$/, '/');
  const target = new URL(value.slice(1), root);
  const current = new URL(document.uri);
  if (target.host !== current.host) return value;
  const from = decodeURIComponent(current.pathname).split('/').slice(0, -1);
  const to = decodeURIComponent(target.pathname).split('/');
  const windows =
    /^\/[a-z]:\//i.test(decodeURIComponent(current.pathname)) || Boolean(current.host);
  let common = 0;
  while (
    common < from.length &&
    common < to.length &&
    (windows
      ? from[common].toLowerCase() === to[common].toLowerCase()
      : from[common] === to[common])
  )
    common++;
  const relative = [
    ...from.slice(common).map(() => '..'),
    ...to.slice(common).map(encodeURIComponent),
  ].join('/');
  return `${relative.startsWith('../') ? '' : './'}${relative}${target.search}${target.hash}`;
}

/**
 * 将语言服务器的路径候选限制在光标指定的目录中，重算显示文本、筛选词和替换区间。
 * @param {object[]} items LSP 补全项。
 * @param {object} document 当前文档及工作区的 URI 信息。
 * @param {object|null} context markdownLinkContext 的结果，缺失时直接返回原列表。
 */
export function normalizeMarkdownPathItems(items, document, context) {
  if (!context) return items;
  return items.flatMap((item) => {
    const original = item.textEdit?.newText ?? item.insertText;
    if (typeof original !== 'string') return [item];
    let path;
    try {
      path = relativeMarkdownPath(original, document);
    } catch {
      return [];
    }
    // 点路径只列出指定目录的直接子项，避免工作区搜索结果越过当前目录。
    const decoded = decodePath(path),
      directory = decodePath(context.directory);
    if (!decoded.startsWith(directory)) return [];
    const remaining = decoded.slice(directory.length);
    if (
      remaining.includes('/') ||
      !remaining.toLowerCase().startsWith(decodePath(context.partial).toLowerCase())
    )
      return [];
    return [
      {
        ...item,
        label: decodeURIComponent(path),
        filterText: context.prefix.includes('%') ? path : decodePath(path),
        textEdit: { range: context.range, newText: path },
      },
    ];
  });
}

/** 把文件 URI 解码为本地路径。保留共享路径的主机名，移除 Windows 盘符前的斜杠。 */
export function fileUriPath(value) {
  const uri = new URL(value);
  const path = decodeURIComponent(uri.pathname);
  if (uri.hostname) return `//${uri.hostname}${path}`;
  return path.replace(/^\/([a-z]:\/)/i, '$1');
}

/**
 * 用实际目录补充 Markdown 链接候选，目录项携带继续触发补全的命令。
 * @param {object|null} context 光标处的相对路径和替换范围。
 * @param {{uri: string}} document 当前文档，用于解析相对目录。
 * @param {Function} readDirectory 接收本地目录路径，返回含 name 和 is_dir 的条目。
 * @param {string} [commandTitle] 选中目录后继续补全的命令标题，非界面调用可省略。
 * @returns {Promise<object[]>} 没有路径上下文或读取失败时返回空列表。
 */
export async function markdownDirectoryItems(context, document, readDirectory, commandTitle = '') {
  if (!context) return [];
  try {
    const folder = new URL(context.directory, document.uri);
    const entries = await readDirectory(fileUriPath(folder.href));
    const parent = context.directory === './' ? '../' : `${context.directory}../`;
    const items = (Array.isArray(entries) ? entries : []).filter(
      (entry) =>
        entry.name &&
        entry.name !== '.' &&
        entry.name !== '..' &&
        (entry.name.toLowerCase().startsWith(decodePath(context.partial).toLowerCase()) ||
          encodeURIComponent(entry.name).toLowerCase().startsWith(context.partial.toLowerCase())),
    );
    /** 构造 Markdown 路径补全项。 */
    const completion = (path, name, folder) => ({
      label: `${context.directory}${name}${folder ? '/' : ''}`,
      kind: folder ? 19 : 17,
      filterText: context.prefix.includes('%') ? path : decodePath(path),
      sortText: `${folder ? '0' : '1'}${name}`,
      textEdit: { range: context.range, newText: path },
      ...(folder
        ? { mokiCommand: { id: 'editor.action.triggerSuggest', title: commandTitle } }
        : {}),
    });
    return [
      ...(!context.partial ? [{ ...completion(parent, '..', true), label: parent }] : []),
      ...items.map((entry) =>
        completion(
          `${context.directory}${encodePath(entry.name)}${entry.is_dir ? '/' : ''}`,
          entry.name,
          entry.is_dir,
        ),
      ),
    ];
  } catch {
    return [];
  }
}

/**
 * 收集 Markdown 正文中的相对文件和图片链接，跳过围栏、行内代码、目录及外部协议。
 * @param {string} source 包含 Markdown 的原文。
 * @param {string} uri 用于解析相对地址的文档 URI。
 * @returns {object[]} Monaco 链接列表，范围按 1 起算且只覆盖目标地址，不含标题和括号。
 */
export function markdownDocumentLinks(source, uri) {
  const links = [];
  const lines = source.split(/\r?\n/);
  let fence = null;
  for (let index = 0; index < lines.length; index++) {
    const marker = lines[index].match(/^\s{0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    for (const match of lines[index].matchAll(
      /!?\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^\n]*?["'])?\s*\)/g,
    )) {
      const path = match[1] || match[2];
      if (path === '.' || path === '..' || path.endsWith('/')) continue;
      if (/^(?:[a-z][\w+.-]*:|\/|#)/i.test(path)) continue;
      // 标签和地址可以相同，搜索起点必须越过 ](，否则会把链接标在标签上。
      const column = match.index + match[0].indexOf(path, match[0].indexOf('](') + 2);
      if (insideCode(lines[index].slice(0, match.index))) continue;
      try {
        links.push({
          range: {
            startLineNumber: index + 1,
            startColumn: column + 1,
            endLineNumber: index + 1,
            endColumn: column + path.length + 1,
          },
          url: new URL(path, uri).href,
        });
      } catch {
        // 单条地址无效时继续收集后续链接。
      }
    }
  }
  return links;
}

/**
 * 按 Marksman 诊断范围关联原文中的链接，不把诊断文案当作文件路径。
 * 只交给原生端核验本地 Markdown 文件，是否在工作区内及是否可读由会话端判定。
 */
export function missingMarkdownTargets(diagnostics, source, uri) {
  const lines = new Map();
  for (const { code, range, source: owner } of diagnostics) {
    if (String(code) !== '2' || (owner && owner.toLowerCase() !== 'marksman')) continue;
    if (!range || range.start.line !== range.end.line) continue;
    const line = range.start.line + 1;
    if (!lines.has(line)) lines.set(line, []);
    lines.get(line).push(range);
  }
  if (!lines.size) return [];
  const targets = new Set();
  for (const { range, url } of markdownDocumentLinks(source(), uri)) {
    const matches = lines.get(range.startLineNumber);
    if (
      !matches?.some(
        ({ start, end }) =>
          start.character <= range.startColumn - 1 && end.character >= range.endColumn - 1,
      )
    )
      continue;
    const target = new URL(url);
    if (target.protocol !== 'file:' || target.host || !/\.(?:md|markdown)$/i.test(target.pathname))
      continue;
    target.hash = '';
    target.search = '';
    if (target.href !== uri) targets.add(target.href);
  }
  return [...targets];
}
