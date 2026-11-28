import React from 'react';
import ReactDOM from 'react-dom/client';
import { StyleProvider } from '@ant-design/cssinjs';
import ThemedConfigProvider from '@/antd/ThemedConfigProvider';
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
import '@styles/antd-overrides.scss';

installTauriEventCleanupGuard();
installWebThemeBridge();
const stopRuntimeLogging = installRuntimeLogging();
if (import.meta.hot) import.meta.hot.dispose(stopRuntimeLogging);
installTooltipHygiene();
useThemeStore.getState().initTheme();

const Root = import.meta.env.DEV ? React.StrictMode : React.Fragment;
const appModule = import('./App');
const workspace = import('@/services/editorSession').then(({ restoreEditorSession }) =>
  restoreEditorSession(),
);

export async function mountEditor() {
  const [{ default: App }] = await Promise.all([appModule, workspace]);
  let complete = false;
  const onStartupReady = (background) => {
    if (complete) return;
    complete = true;
    const frame = waitForVisibleAssets(background);
    announceMainWindowReady(frame);
    void frame.then(() => {
      // On the welcome screen, warm the first editor after the initial paint.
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
      <StyleProvider hashPriority="high">
        <ThemedConfigProvider>
          <NativeTitleTooltips />
          <RuntimeLogHost />
          <RuntimeErrorBoundary root onFailure={() => onStartupReady()}>
            <App
              skipCliArgs={new URLSearchParams(location.search).has('editor')}
              onStartupReady={onStartupReady}
            />
          </RuntimeErrorBoundary>
        </ThemedConfigProvider>
      </StyleProvider>
    </Root>,
  );
}
