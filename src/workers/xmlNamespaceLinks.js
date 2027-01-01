import { parser } from '@lezer/xml';

/** 按链接在镜像文档中的位置判定属性，保留正文、注释及其他属性里的同名地址。 */
export function excludeXmlNamespaces(model, links) {
  const source = model.getValue();
  if (!source.includes('xmlns')) return links;
  const tree = parser.parse(source);
  return links.filter(({ range }) => {
    const offset = model.offsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
    const value = tree.resolveInner(offset, 1);
    if (value.name !== 'AttributeValue') return true;
    const attr = value.parent?.getChild('AttributeName');
    return !attr || !/^xmlns(?::|$)/.test(source.slice(attr.from, attr.to));
  });
}
