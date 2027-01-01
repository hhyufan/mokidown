import { markdownFoldAnchors } from './markdownSections';

/** 只在视图快照中保存定位用的数值摘要，避免把标题、代码及正文写进会话设置。 */
function fingerprint(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value;
}

/** 用首行及后两行区分同名章节、同语言代码块和同名列表项。 */
function foldKeys(lines, index) {
  const title = fingerprint(lines[index] ?? '');
  const sample = title + ':' + fingerprint(lines[index + 1] ?? '') + ':' + fingerprint(lines[index + 2] ?? '');
  return { title, sample };
}

/** 记录折叠首行在原文中是否唯一，防止删除一个重名章节后把折叠套在幸存者身上。 */
export function rememberMarkdownFolds(contribution, source) {
  const regions = contribution?.collapsedRegions;
  if (!regions?.length) return contribution?.markdown ? { ...contribution, markdown: undefined } : contribution;
  const lines = source.split(/\r\n?|\n/);
  const keys = regions.map(({ startLineNumber }) => foldKeys(lines, startLineNumber - 1));
  const titles = new Set(keys.map(({ title }) => title));
  const seen = new Set();
  const duplicates = new Set();
  for (let index = 0; index < lines.length; index++) {
    if (!titles.has(fingerprint(lines[index]))) continue;
    const { title, sample } = foldKeys(lines, index);
    for (const key of [title, sample]) {
      if (seen.has(key)) duplicates.add(key);
      seen.add(key);
    }
  }
  const anchors = keys.map(({ title, sample }) => ({
    title: duplicates.has(title) ? null : title,
    sample: duplicates.has(sample) ? null : sample,
  }));
  return { ...contribution, lineCount: lines.length, markdown: { source: fingerprint(source), anchors } };
}

/**
 * 只在正文整体更新后重建源码范围。新旧正文两边都唯一的标题可以换正文，
 * 同名章节和代码块必须连同开头内容一起命中。歧义或删除时宁可展开。
 */
export function relocateMarkdownFolds(contribution, source, anchors) {
  const metadata = contribution?.markdown;
  const regions = contribution?.collapsedRegions;
  if (!regions?.length || !metadata?.anchors || metadata.source === fingerprint(source)) return contribution;
  const lines = source.split(/\r\n?|\n/);
  const matches = new Map();
  for (const anchor of anchors ?? markdownFoldAnchors(source)) {
    if (!(anchor.end > anchor.start)) continue;
    const { title, sample } = foldKeys(lines, anchor.start - 1);
    const keys = anchor.kind === 'heading' ? [title, sample] : [sample];
    for (const key of keys) matches.set(key, matches.has(key) ? null : anchor);
  }
  const collapsedRegions = [];
  for (const [index, region] of regions.entries()) {
    const key = metadata.anchors[index];
    // 用户任意选中的手动折叠不具备结构语义，不能按同名语法块迁移。
    if (!key || region.source === 1 || region.isCollapsed === false) continue;
    const match = matches.get(key.sample) ?? matches.get(key.title);
    if (!match) continue;
    // Monaco 原始校验和包含旧范围的首尾内容，换文后沿用会误丢已验证的折叠。
    collapsedRegions.push({ startLineNumber: match.start, endLineNumber: match.end, isCollapsed: true });
  }
  collapsedRegions.sort((a, b) => a.startLineNumber - b.startLineNumber);
  return rememberMarkdownFolds({ ...contribution, markdown: undefined, collapsedRegions }, source);
}
