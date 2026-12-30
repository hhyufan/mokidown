/** 取 Git 路径的最后一段作为显示名，兼容两种目录分隔符。 */
export const fileName = (path) => path.split(/[\\/]/).at(-1);

/** 将仓库内的相对路径拼到根目录下，Windows 盘符和网络共享路径统一使用反斜杠。 */
export function filePath(root, path) {
  const joined = `${root.replace(/[\\/]+$/, '')}/${path}`;
  return /^(?:[a-z]:|[\\/]{2})/i.test(root) ? joined.replaceAll('/', '\\') : joined;
}

/** 去除本地或远程分支的引用前缀，保留远程名与分支层级。 */
export const gitRefLabel = (ref) => ref.replace(/^refs\/(heads|remotes)\//, '');

/** 从 GitHub 的 HTTPS 或 SSH 远端地址构造文件提交历史链接。分支整体编码，文件路径逐段编码，无法识别时返回空串。 */
export function githubFileHistoryUrl(remote, branch, path) {
  if (!remote || !branch || !path) return '';
  const repo = remote
    .trim()
    .match(
      /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)\/?$/i,
    );
  if (!repo) return '';
  const [, owner, name] = repo;
  const repository = name.replace(/\.git$/i, '');
  const segments = path.split('/');
  if (
    [owner, repository, branch, ...segments].some((part) => !part || part === '.' || part === '..')
  )
    return '';
  return `https://github.com/${owner}/${repository}/commits/${encodeURIComponent(branch)}/${segments.map(encodeURIComponent).join('/')}`;
}
