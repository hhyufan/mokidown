import WorkspaceLayout from './WorkspaceLayout';

// Register an Android compact shell here when its design is ready. It receives
// the same slots and actions, while App owns the editor session and dialogs.
const layouts = { standard: WorkspaceLayout, androidCompact: null };

export function selectWorkspaceLayout({ isAndroid, isMobileLayout }) {
  return (isAndroid && isMobileLayout && layouts.androidCompact) || layouts.standard;
}
