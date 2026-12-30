import { folders, iconUrls } from 'virtual:mokidown-material-icons';
import folderCsharpUrl from '../assets/file-icons/folder-csharp.svg?url';
import folderMvnUrl from '../assets/file-icons/folder-mvn.svg?url';
import folderMysqlUrl from '../assets/file-icons/mysql.svg?url';
import folderTomcatUrl from '../assets/file-icons/tomcat.svg?url';
import folderEnUrl from '../assets/file-icons/en.svg?url';
import folderZhUrl from '../assets/file-icons/zh.svg?url';
import folderUsersUrl from '../assets/file-icons/users.svg?url';
import folderUserUrl from '../assets/file-icons/user.svg?url';

const localOpenAssets = import.meta.glob('../assets/file-icons/*-open.svg', { eager: true, query: '?url', import: 'default' });
const localOpenUrls = Object.fromEntries(Object.entries(localOpenAssets).map(([path, url]) => [path.split('/').pop().replace('-open.svg', ''), url]));

// 将同义名指向同一对开合图标，避免在启动脚本中重复数千个完整图标名。
const folderIcons = new Map();
for (const [closed, open, names] of folders) {
  const pair = [closed, open];
  for (const name of names) folderIcons.set(name, pair);
}

/**
 * 上游有图标、但 folderNames 没登记目录名的情况（含跨库语义映射）。
 * 只补 folder-* 图标（保持文件夹形状），不使用文件/品牌图标充当目录图标。
 */
const FOLDER_ALIASES = {
  // React / Redux / NGRX / Vuex（上游有图标但未登记）
  react: 'folder-react-components',
  'react-components': 'folder-react-components',
  redux: 'folder-redux-actions',
  'redux-actions': 'folder-redux-actions',
  'redux-reducer': 'folder-redux-reducer',
  'redux-selector': 'folder-redux-selector',
  'redux-store': 'folder-redux-store',
  'redux-toolkit': 'folder-redux-toolkit',
  ngrx: 'folder-ngrx-store',
  'ngrx-actions': 'folder-ngrx-actions',
  'ngrx-effects': 'folder-ngrx-effects',
  'ngrx-entities': 'folder-ngrx-entities',
  'ngrx-reducer': 'folder-ngrx-reducer',
  'ngrx-selectors': 'folder-ngrx-selectors',
  'ngrx-state': 'folder-ngrx-state',
  'ngrx-store': 'folder-ngrx-store',
  state: 'folder-ngrx-state',
  vuex: 'folder-vuex-store',
  'vuex-store': 'folder-vuex-store',
  'vue-directives': 'folder-vue-directives',
  root: 'folder-root',
  // 常用目录的语义映射
  ssh: 'folder-console',
  charsets: 'folder-font',
  default: 'folder-config',
  appdata: 'folder-windows',
  local: 'folder-windows',
  roming: 'folder-windows',
  microsoft: 'folder-windows',
  network: 'folder-server',
  artifacts: 'folder-packages',
  sites: 'folder-public',
  installer: 'folder-download',
  jdk: 'folder-java',
  kotlinc: 'folder-kotlin',
  ndk: 'folder-android',
  share: 'folder-shared',
};

/**
 * 本地补充的文件夹图标（官方没有对应 folder-*，或需要换色/组合）。
 * 颜色与图形见 design/folder-icons/generate.mjs。
 */
const LOCAL_FOLDER_ICONS = {
  csharp: folderCsharpUrl,
  'c-sharp': folderCsharpUrl,
  cs: folderCsharpUrl,
  dotnet: folderCsharpUrl,
  mvn: folderMvnUrl,
  '.mvn': folderMvnUrl,
  maven: folderMvnUrl,
  mysql: folderMysqlUrl,
  tomcat: folderTomcatUrl,
  en: folderEnUrl,
  english: folderEnUrl,
  zh: folderZhUrl,
  users: folderUsersUrl,
  user: folderUserUrl,
};

/** 按路径末级目录名和展开状态查找图标，依次匹配主题、别名和本地资源，未匹配时返回 null。 */
export function getFolderIconUrl(folderName = '', isExpanded = false) {
  const name = String(folderName).replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop().toLowerCase();
  const icon = folderIcons.get(name)?.[isExpanded ? 1 : 0];
  if (icon) return iconUrls[icon] || null;

  const alias = Object.hasOwn(FOLDER_ALIASES, name) ? FOLDER_ALIASES[name] : null;
  if (alias) return iconUrls[isExpanded ? `${alias}-open` : alias] || iconUrls[alias] || null;

  const local = Object.hasOwn(LOCAL_FOLDER_ICONS, name) ? LOCAL_FOLDER_ICONS[name] : null;
  if (local) {
    const localNames = { csharp: 'folder-csharp', 'c-sharp': 'folder-csharp', cs: 'folder-csharp', dotnet: 'folder-csharp', mvn: 'folder-mvn', '.mvn': 'folder-mvn', maven: 'folder-mvn', english: 'en' };
    return isExpanded ? localOpenUrls[localNames[name] || name] || local : local;
  }

  return null;
}
