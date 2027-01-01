const opening = /^(---|\+\+\+)[ \t]*(?:\r\n?|\n)/;

/** 只识别文件开头有键值的 YAML 或 TOML，避免把分隔线之间的正文和 Setext 标题误作属性。 */
function readDocumentMetadata(source) {
  const first = opening.exec(source);
  if (!first) return null;
  const yaml = first[1] === '---';
  const closing = yaml ? /^---[ \t]*$/gm : /^\+\+\+[ \t]*$/gm;
  closing.lastIndex = first[0].length;
  const last = closing.exec(source);
  if (!last) return null;
  const value = source.slice(first[0].length, last.index).replace(/(?:\r\n?|\n)$/, '');
  const lines = value.split(/\r\n?|\n/);
  const firstField = lines.find((line) => !/^\s*(?:#|$)/.test(line));
  if (!firstField || !(yaml ? /^[^\s:#][^:]*:(?:\s|$)/ : /^(?:[^\s=][^=]*=|\[.+\]\s*$)/).test(firstField))
    return null;
  const offset = last.index + last[0].length;
  return {
    type: 'code',
    lang: yaml ? 'yaml' : 'toml',
    value: value.replace(/\r\n?/g, '\n'),
    data: { mokiFrontmatter: { open: first[0].replace(/[\r\n]/g, ''), close: last[0] } },
    position: {
      start: { line: 1, column: 1, offset: 0 },
      end: { line: lines.length + 2, column: last[0].length + 1, offset },
    },
  };
}

/** 让编辑、预览和大纲按同一规则读取文件头。用等长空白保留正文行列和偏移，属性内的标题和引用定义不会污染正文。 */
export default function remarkDocumentMetadata() {
  const parse = this.parser;
  /** 把属性作为带源分隔符的代码块交给现有高亮、编辑和折叠逻辑。 */
  this.parser = (source, file) => {
    const metadata = readDocumentMetadata(source);
    if (!metadata) return parse(source, file);
    const { offset } = metadata.position.end;
    const padding = source.slice(0, offset).replace(/[^\r\n]/g, ' ');
    const tree = parse(padding + source.slice(offset), file);
    tree.children.unshift(metadata);
    return tree;
  };
}
