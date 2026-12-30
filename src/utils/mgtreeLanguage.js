import { TREE_JUMP } from './mgtree';

/** 按缩进选择六级配色，单独标记行内代码和末尾跳转表达式，返回按字符起点递增的 Monaco 词元。 */
export function tokenizeTreeLine(line) {
  const indent = line.match(/^[\t ]*/)[0].replace(/\t/g, '  ').length;
  const base = `mgtree.level${Math.min(6, Math.floor(indent / 2) + 1)}`;
  const tokens = [{ startIndex: 0, scopes: base }];
  const codeRanges = [];
  for (const match of line.matchAll(/`[^`]*`/g)) {
    codeRanges.push([match.index, match.index + match[0].length]);
    tokens.push({ startIndex: match.index, scopes: 'mgtree.code' });
    tokens.push({ startIndex: match.index + match[0].length, scopes: base });
  }
  const jump = line.match(TREE_JUMP);
  if (jump && !codeRanges.some(([start, end]) => jump.index >= start && jump.index < end)) {
    tokens.push({ startIndex: jump.index, scopes: 'mgtree.jump' });
  }
  // Monaco 要求起点严格递增。同一位置优先保留行内代码或跳转标记。
  return [...new Map(tokens.map((token) => [token.startIndex, token])).values()]
    .filter((token) => token.startIndex < line.length || token.startIndex === 0)
    .sort((a, b) => a.startIndex - b.startIndex);
}

/** 生成浅色或深色主题所需的知识树层级、行内代码和跳转标记配色。 */
export function treeTokenRules(dark) {
  const colors = dark
    ? ['E9A4AC', 'E3C281', '83B7F5', 'DCA57C', 'B9A0E9', '77C5C1']
    : ['B34D63', '96691D', '326CBC', 'A36539', '7959AF', '287D7A'];
  return [
    ...colors.map((foreground, index) => ({ token: `mgtree.level${index + 1}`, foreground })),
    { token: 'mgtree.code', foreground: dark ? '91C99D' : '38794B' },
    { token: 'mgtree.jump', foreground: dark ? 'C4A4F4' : '8452BF', fontStyle: 'bold' },
  ];
}

/** 为尚未注册 mgtree 的 Monaco 实例安装逐行分词器、配对规则与按缩进折叠配置。 */
export function registerMgtreeLanguage(monaco) {
  if (monaco.languages.getLanguages().some(({ id }) => id === 'mgtree')) return;
  monaco.languages.register({ id: 'mgtree', extensions: ['.mgtree'], aliases: ['MgTree'] });
  const state = {
    /** 复制树形语言的分词状态供下一行使用。 */
    clone() {
      return this;
    },
    /** 比较两份分词状态以判断是否需要继续解析。 */
    equals(other) {
      return other === this;
    },
  };
  monaco.languages.setTokensProvider('mgtree', {
    /** 为树形文档第一行创建初始分词状态。 */
    getInitialState: () => state,
    /** 按树形文档语法返回当前行令牌和后继状态。 */
    tokenize: (line) => ({ tokens: tokenizeTreeLine(line), endState: state }),
  });
  monaco.languages.setLanguageConfiguration('mgtree', {
    brackets: [['[', ']']],
    autoClosingPairs: [{ open: '`', close: '`' }, { open: '[', close: ']' }],
    surroundingPairs: [{ open: '`', close: '`' }, { open: '[', close: ']' }],
    folding: { offSide: true },
  });
}
