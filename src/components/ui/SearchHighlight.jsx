import { textSearchRange } from '@utils/searchMatching';

/**
 * 按文件列表的匹配规则标出首次命中的文本，忽略大小写并保留原始字形。
 * @param {Object} props 文本和查询条件。
 * @param {string} props.text 原始文本。
 * @param {string} [props.query] 搜索词，匹配前去除首尾空白。
 * @returns {JSX.Element|string} 含 mark 元素的文本，搜索词为空或未命中时返回原文。
 */
export default function SearchHighlight({ text, query }) {
  const value = String(text ?? '');
  const range = textSearchRange(value, String(query || '').trim());
  if (!range) return value;
  return (
    <>
      {value.slice(0, range.start)}
      <mark className="search-highlight">
        {value.slice(range.start, range.start + range.length)}
      </mark>
      {value.slice(range.start + range.length)}
    </>
  );
}
