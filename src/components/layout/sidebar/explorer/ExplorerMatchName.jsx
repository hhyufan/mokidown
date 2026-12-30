import { textSearchRange } from '@utils/searchMatching';

/** 仅突出名称中命中的字符范围，未匹配时直接返回原名称。 */
export default function ExplorerMatchName({ name, search }) {
  const match = search.open ? textSearchRange(name, search.query.trim(), search.caseSensitive) : null;
  if (!match) return name;
  return <>{name.slice(0, match.start)}<mark className="explorer-match">{name.slice(match.start, match.start + match.length)}</mark>{name.slice(match.start + match.length)}</>;
}
