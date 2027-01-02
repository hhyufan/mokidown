import React from 'react';
import ReactDOM from 'react-dom/client';
import ThemeProvider from '@components/ui/ThemeProvider';
import { announceMainWindowReady, waitForVisibleAssets } from '@utils/startupHandover';
import { isWindowsTauri } from '@utils/platform';
import { installTooltipHygiene } from '@utils/tooltipHygiene';
import { installWebThemeBridge } from '@utils/webThemeBridge';
import './i18n';
import '@styles/index.scss';
import NativeTitleTooltips from '@components/ui/NativeTitleTooltips';
import RuntimeLogHost from '@components/overlays/RuntimeLogDialog';
import RuntimeErrorBoundary from '@components/overlays/RuntimeErrorBoundary';
import { installRuntimeLogging } from '@/services/runtimeLogs';
import { isFirstEditorLaunch } from '@/services/onboarding';
import { installTauriEventCleanupGuard } from '@utils/tauriEventCleanup';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import useUpdateStore from '@store/useUpdateStore';
import { preloadMonacoEditor } from '@utils/monacoRuntimeBoot';
import '@styles/prism-theme.scss';

const firstLaunch = isFirstEditorLaunch();
installTauriEventCleanupGuard();
installWebThemeBridge();
const stopRuntimeLogging = installRuntimeLogging();
if (import.meta.hot) import.meta.hot.dispose(stopRuntimeLogging);
installTooltipHygiene();
useThemeStore.getState().initTheme();

const Root = import.meta.env.DEV ? React.StrictMode : React.Fragment;
// 界面模块与会话恢复并行启动。两者都就绪后才挂载，避免首帧先显示空工作区。
const appModule = import('./App');
const workspace = Promise.all([
  import('@/services/editorSession'),
  import('@/services/settingsDocuments'),
]).then(async ([session, settings]) => {
  // 先让会话模块取出旧版标签快照，再应用本地设置。恢复开关和视图模式必须在
  // 首次读文档和选择渲染器之前生效，插件和图床仍由 App 在挂载后并行加载。
  try {
    await settings.loadSettingsDocument('localSettings');
  } catch (error) {
    console.warn('[startup] Could not read local settings:', error);
  }
  await session.restoreEditorSession();
});

/** 挂载主编辑器，在活动视图和首屏资源就绪后通知原生窗口完成启动交接。 */
export async function mountEditor() {
  const [{ default: App }] = await Promise.all([appModule, workspace]);
  let complete = false;
  /** 在工作区首次就绪时完成启动交接。 */
  const onStartupReady = (background) => {
    if (complete) return;
    complete = true;
    const frame = waitForVisibleAssets(background);
    const stopHandover = announceMainWindowReady(frame, useThemeStore.subscribe);
    if (import.meta.hot) import.meta.hot.dispose(stopHandover);
    void frame.then(() => {
      // 桌面端让打开动作触发渲染器预载，避免欢迎页空闲时创建额外的 WebView 和分词器。
      const idle = window.requestIdleCallback ?? ((callback) => setTimeout(callback, 50));
      idle(() => {
        void useUpdateStore.getState().check({ startup: true });
        if (!window.__TAURI_INTERNALS__ && !useEditorStore.getState().activeTabId) {
          void preloadMonacoEditor().catch(() => {});
        }
      }, { timeout: 1000 });
    });
  };
  const root = document.getElementById('root');
  // 提示 WebView2 独立合成工作区，在最大化或还原等待重排时尽可能复用上一帧。
  // 不给根节点加 transform，以免改变固定工具栏和弹窗的定位基准。
  if (isWindowsTauri()) root.style.willChange = 'opacity';
  ReactDOM.createRoot(root).render(
    <Root>
      <ThemeProvider>
        <NativeTitleTooltips />
        <RuntimeLogHost />
        <RuntimeErrorBoundary root onFailure={() => onStartupReady()}>
          <App
            firstLaunch={firstLaunch}
            skipCliArgs={new URLSearchParams(location.search).has('editor')}
            onStartupReady={onStartupReady}
          />
        </RuntimeErrorBoundary>
      </ThemeProvider>
    </Root>,
  );
}
