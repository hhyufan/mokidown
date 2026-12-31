import { getFileName } from '@utils/pathUtils';

/** 保留区分两个同名文件所需的最短父目录，长路径仍可通过悬浮提示查看。 */
function distinguishParents(original, modified) {
  if (original.name !== modified.name || !original.path || !modified.path) return;
  const left = original.path.replaceAll('\\', '/').split('/').slice(0, -1);
  const right = modified.path.replaceAll('\\', '/').split('/').slice(0, -1);
  const depth = Math.max(left.length, right.length);
  for (let i = 1; i <= depth; i++) {
    if (left.at(-i) === right.at(-i)) continue;
    original.parent = left.slice(-i).join('/') + '/';
    modified.parent = right.slice(-i).join('/') + '/';
    break;
  }
}

/** 以快照路径和 Git 变更类型识别关系。手动选取的两份文件即使同名同内容也不推定为改名。 */
export function comparisonFiles(diff, tab) {
  const external = diff?.external;
  const oldPath = external ? external.originalPath : diff?.originalPath || tab?.path;
  const newPath = external ? external.modifiedPath : tab?.path;
  const original = {
    path: oldPath,
    name: external?.originalName || diff?.originalName || (external || diff?.originalPath ? getFileName(oldPath) : tab?.name),
  };
  if (diff?.originalName && tab?.name !== diff.originalName) {
    original.path = diff.originalName;
  }
  const modified = {
    path: newPath,
    name: external ? external.modifiedName || getFileName(newPath) : tab?.name,
  };
  distinguishParents(original, modified);
  const changed = oldPath && newPath && oldPath.replaceAll('\\', '/') !== newPath.replaceAll('\\', '/');
  const renamed = external ? external.changeCode === 'R' : Boolean(diff?.originalPath);
  if (changed && external?.changeCode === 'C') modified.relation = 'workspaceDiff.status.copied';
  else if ((changed && renamed) || (diff?.originalName && original.name !== modified.name)) {
    modified.relation = original.name === modified.name ? 'history.moved' : 'workspaceDiff.status.renamed';
  } else if (changed && external?.gitReference) {
    // 跨分支历史可能涉及多次移动、删除或复用旧路径，只陈述两个版本的实际路径差异。
    modified.relation = 'history.pathChanged';
  }
  return { original, modified };
}
