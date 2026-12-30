import { resolveMarkdownAssetPath } from './markdownAssets';

const ALIASES = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  cs: 'csharp',
  'c#': 'csharp',
  'c++': 'cpp',
  sh: 'bash',
  shell: 'bash',
  yml: 'yaml',
  md: 'markdown',
  rb: 'ruby',
  rs: 'rust',
};
/** 将代码块语言转为小写，并将已知别名归一为知识树跳转使用的语言名。 */
export const normalizeCodeLanguage = (language = '') =>
  ALIASES[language.toLowerCase()] || language.toLowerCase();

/**
 * 按源码顺序提取反引号和波浪线围栏，记录从 1 开始的起始行号及块内原文。
 * 围栏内类似起始标记的文本不另开代码块，未闭合的末块保留到文档结束。
 */
export function markdownFences(source = '') {
  const blocks = [];
  let open = null;
  source.split(/\r?\n/).forEach((line, index) => {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (open) {
      if (
        match &&
        match[1][0] === open.marker[0] &&
        match[1].length >= open.marker.length &&
        !match[2].trim()
      ) {
        blocks.push({ ...open, source: open.lines.join('\n') });
        open = null;
      } else open.lines.push(line);
    } else if (match && !(match[1][0] === '`' && match[2].includes('`'))) {
      open = {
        marker: match[1],
        language: match[2].trim().split(/\s/)[0].toLowerCase(),
        line: index + 1,
        lines: [],
      };
    }
  });
  if (open) blocks.push({ ...open, source: open.lines.join('\n') });
  return blocks;
}

/**
 * 只提取知识树围栏。普通长文和只含其他语言的代码示例跳过逐行拆分。
 * 候选命中后仍解析全部围栏，避免把嵌套在示例内部的树当成实际内容。
 */
export function knowledgeTreeFences(source = '') {
  if (!source.includes('```') && !source.includes('~~~')) return [];
  if (!/(?:`{3}|~{3})[^\S\n]*(?:mg)?tree(?=\s|$)/i.test(source)) return [];
  return markdownFences(source).filter(
    ({ language }) => language === 'tree' || language === 'mgtree',
  );
}

/** 解析单独出现的 @tree(路径) 引用，去掉成对引号并补齐 .mgtree 后缀，无匹配时返回 null。 */
export function treeReference(source) {
  const match = source.trim().match(/^@tree\((.+)\)$/);
  if (!match) return null;
  const path = match[1].trim().replace(/^(['"])(.*)\1$/, '$2');
  return /\.mgtree$/i.test(path) ? path : `${path}.mgtree`;
}

/** 根据文档名与一级标题，在文档同目录和 trees 子目录生成去重的伴随树路径，跳过 Android 内容地址。 */
export function companionTreePaths(documentPath, source) {
  if (!documentPath || documentPath.startsWith('content://')) return [];
  const base = documentPath
    .split(/[\\/]/)
    .pop()
    .replace(/\.(md|markdown|mdx)$/i, '');
  // 标题只能用作文件名，不能让标题中的路径分隔符改变查找目录。
  const heading = source
    .match(/^#\s+(.+?)\s*#*\s*$/m)?.[1]
    ?.replace(/[*`_]/g, '')
    .trim();
  const names = [base, heading].filter((name) => name && !/[\\/:*?"<>|]/.test(name));
  return [
    ...new Set(
      names
        .flatMap((name) => [`${name}.mgtree`, `trees/${name}.mgtree`])
        .map((path) => resolveMarkdownAssetPath(path, documentPath)),
    ),
  ];
}

/** 在预览容器中按归一化语言查找第 index 个代码块，每种语言从 1 开始计数，未命中返回 null。 */
export function findCodeBlock(container, language, index) {
  if (!container || !Number.isSafeInteger(index) || index < 1) return null;
  const normalized = normalizeCodeLanguage(language);
  return (
    [...container.querySelectorAll('pre[data-code-language]')].filter(
      (pre) => pre.dataset.codeLanguage === normalized,
    )[index - 1] || null
  );
}
