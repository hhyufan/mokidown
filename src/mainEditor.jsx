import React from 'react';
import ReactDOM from 'react-dom/client';
import ThemeProvider from '@components/ui/ThemeProvider';
import { announceMainWindowReady, waitForVisibleAssets } from '@utils/startupHandover';
import { installTooltipHygiene } from '@utils/tooltipHygiene';
import { installWebThemeBridge } from '@utils/webThemeBridge';
import './i18n';
import '@styles/index.scss';
import NativeTitleTooltips from '@components/ui/NativeTitleTooltips';
import RuntimeLogHost from '@components/overlays/RuntimeLogDialog';
import RuntimeErrorBoundary from '@components/overlays/RuntimeErrorBoundary';
import { installRuntimeLogging } from '@/services/runtimeLogs';
import { installTauriEventCleanupGuard } from '@utils/tauriEventCleanup';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import useUpdateStore from '@store/useUpdateStore';
import { preloadMonacoEditor } from '@utils/monacoRuntimeBoot';
import { prepareReaderDragPreview } from '@/services/readerWindows';
import '@styles/prism-theme.scss';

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
  const onStartupReady = (background) => {
    if (complete) return;
    complete = true;
    const frame = waitForVisibleAssets(background);
    announceMainWindowReady(frame);
    void frame.then(() => {
      // 欢迎页先完成首屏绘制，空闲时再为首次打开文件预热编辑器。
      const idle = window.requestIdleCallback ?? ((callback) => setTimeout(callback, 50));
      idle(() => {
        void useUpdateStore.getState().check({ startup: true });
        void prepareReaderDragPreview().catch((error) =>
          console.warn('[reader] Could not prepare drag preview:', error),
        );
        if (!useEditorStore.getState().activeTabId) {
          void preloadMonacoEditor().catch(() => {});
        }
      }, { timeout: 1000 });
    });
  };
  ReactDOM.createRoot(document.getElementById('root')).render(
    <Root>
      <ThemeProvider>
        <NativeTitleTooltips />
        <RuntimeLogHost />
        <RuntimeErrorBoundary root onFailure={() => onStartupReady()}>
          <App
            skipCliArgs={new URLSearchParams(location.search).has('editor')}
            onStartupReady={onStartupReady}
          />
        </RuntimeErrorBoundary>
      </ThemeProvider>
    </Root>,
  );
}
