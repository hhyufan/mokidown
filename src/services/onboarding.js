/** 本机的入门记录不参与工作区和账号设置同步。 */
const key = 'mokidown:onboarding';
const setupKey = 'mokidown:initial-setup';
const existingProfile = [
  'mokidown-theme',
  'mokidown-config',
  'mokidown-editor',
  'mokidown-files',
  'mokidown-session',
];

/** 主题初始化也会保存默认值，因此必须在初始化之前判断本机是否用过编辑器。 */
export function isFirstEditorLaunch() {
  if (window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label !== 'main') return false;
  try {
    if (localStorage.getItem(key)) return false;
    // 首次配置中途关窗时，主题等默认值已经写入，不能因此把这次启动当成升级。
    const setup = localStorage.getItem(setupKey);
    if (setup) return setup === 'pending';
    return existingProfile.every((name) => localStorage.getItem(name) === null);
  } catch {
    return false;
  }
}

/** 初始化配置与导览独立记录。确认启动后，即使在导览中关闭应用也不用再选偏好。 */
export function rememberSetup(finished) {
  try {
    localStorage.setItem(setupKey, finished ? 'finished' : 'pending');
  } catch {
    // 本机存储不可写时，不阻止用户进入工作区。
  }
}

/** 只保存导览状态。中途退出重看时保留原先的完成记录。 */
export function rememberOnboarding(completed) {
  try {
    if (completed || !localStorage.getItem(key)) {
      localStorage.setItem(key, completed ? 'completed' : 'skipped');
    }
  } catch {
    // 存储不可用时仍然允许退出。
  }
}
