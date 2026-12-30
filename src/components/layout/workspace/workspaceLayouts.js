import WorkspaceLayout from './WorkspaceLayout';

// 紧凑布局与标准布局共用插槽和操作入口，会话及对话框仍由 App 管理。
const layouts = { standard: WorkspaceLayout, androidCompact: null };

/** 仅当 Android 处于移动布局且已注册紧凑视图时选用该视图，其余情况使用标准布局。 */
export function selectWorkspaceLayout({ isAndroid, isMobileLayout }) {
  return (isAndroid && isMobileLayout && layouts.androidCompact) || layouts.standard;
}
