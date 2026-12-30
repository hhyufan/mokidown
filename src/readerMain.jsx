import { layout } from '@components/ui/layout';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@utils/tauriInvoke';
import { announceMainWindowReady } from '@utils/startupHandover';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { useBackgroundImage } from '@hooks/useBackgroundImage';
import { useBackgroundSurfaces } from '@hooks/useBackgroundSurfaces';
import { useNotificationHeader } from '@hooks/useNotificationHeader';
import { getBackgroundTransparency } from '@utils/backgroundImage';
import { selectBackgroundTransparency } from '@utils/workspaceBackground';
import { buildReaderZoomUpdate } from '@/services/readerZoom';
import ReadOnlyMarkdown from '@components/editor/ReadOnlyMarkdown';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import WindowPinIcon from '@components/ui/WindowPinIcon';
import ReaderFooter from '@components/layout/footer/ReaderFooter';
import { createDragPreviewElement } from '@/services/dragPreviewElement';
import { expandReader } from '@/services/readerOpening';
import { subscribeReaderDocuments } from '@/services/readerDocumentSession';
import ThemeProvider from '@components/ui/ThemeProvider';
import RuntimeLogHost from '@components/overlays/RuntimeLogDialog';
import RuntimeErrorBoundary from '@components/overlays/RuntimeErrorBoundary';
import { installRuntimeLogging } from '@/services/runtimeLogs';
import { installTauriEventCleanupGuard } from '@utils/tauriEventCleanup';
import { readFileContent } from '@utils/tauriApi';
import useNotificationStore from '@store/useNotificationStore';
import TaskList from '@components/overlays/TaskList';
import './i18n';
import './assets/styles/index.scss';
import './reader.scss';

installTauriEventCleanupGuard();
const stopRuntimeLogging = installRuntimeLogging();
if (import.meta.hot) import.meta.hot.dispose(stopRuntimeLogging);

const ReaderSourceEditor = lazy(() => import('@components/editor/ReaderSourceEditor'));

/** 展示正在打开的阅读文件名。 */
function OpeningTitle({ preview }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    // 同一份快照保留图标、字重、边框占位和内边距，交接时不重新排版。
    const card = createDragPreviewElement(preview);
    // 快照包含计算后的逻辑定位；清除它们，避免覆盖 left/top。
    for (const property of Array.from(card.style)) {
      if (/^(inset($|-)|top$|right$|bottom$|left$|margin($|-))/.test(property))
        card.style.removeProperty(property);
    }
    Object.assign(card.style, {
      position: 'relative',
      left: '0',
      top: '0',
      margin: '0',
      transform: 'none',
      width: 'max-content',
      minWidth: 'max-content',
      maxWidth: 'none',
      overflow: 'visible',
      background: 'transparent',
      borderColor: 'transparent',
      boxShadow: 'none',
    });
    for (const label of card.querySelectorAll('span')) {
      Object.assign(label.style, {
        width: 'max-content',
        minWidth: 'max-content',
        maxWidth: 'none',
        overflow: 'visible',
        textOverflow: 'clip',
        flexShrink: '0',
      });
    }
    ref.current.replaceChildren(card);
  }, [preview]);
  return <span ref={ref} className="reader__title-snapshot" aria-label={preview.name} />;
}

/** 绘制阅读器的主题背景。 */
function ReaderBackground({ enabled, imageUrl, opacity }) {
  useBackgroundSurfaces({ enabled, imageUrl, opacity, workspaceSelector: '#root' });
  useLayoutEffect(() => {
    document.body.classList.toggle('moki-has-background', enabled);
    return () => document.body.classList.remove('moki-has-background');
  }, [enabled]);
  return null;
}

/** 渲染独立阅读窗口的文档、导航和窗口控制，管理文档切换期间的过渡与返回编辑器操作。 */
export function ReaderWindow({
  document: documentInfo,
  onNavigate,
  staged = false,
  onPrepared,
  backgroundManaged = false,
  sharedBackgroundUrl,
}) {
  const { t } = useTranslation();
  const headerRef = useNotificationHeader(!staged);
  const [content, setContent] = useState(documentInfo.content || '');
  const [metadata, setMetadata] = useState({
    encoding: documentInfo.encoding,
    lineEnding: documentInfo.lineEnding,
  });
  const [position, setPosition] = useState({ lineNumber: 1, column: 1 });
  const [loading, setLoading] = useState(documentInfo.content == null);
  const [error, setError] = useState('');
  const [returning, setReturning] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [opening, setOpening] = useState(Boolean(documentInfo.opening));
  const [covered, setCovered] = useState(Boolean(documentInfo.opening));
  const [prepared, setPrepared] = useState(null);
  const [activated, setActivated] = useState(!documentInfo.prerender);
  const [contentReady, setContentReady] = useState(false);
  const [layoutPrepared, setLayoutPrepared] = useState(false);
  const presented = useRef(false);
  /** 通知窗口阅读内容已可见。 */
  const markContentReady = useCallback(() => setContentReady(true), []);
  const rootRef = useRef(null);
  const activationRevision = useRef(0);
  const activationListening = useRef(Promise.resolve());
  const config = useConfigStore();
  const theme = useThemeStore((state) => state.theme);
  const dark = theme === 'dark';
  const isMarkdown = /\.(md|markdown|mdown|mdwn|mkd|mkdn|mdx)$/i.test(documentInfo.name);
  const native = Boolean(window.__TAURI_INTERNALS__);
  const { url: localBackgroundUrl } = useBackgroundImage({ enabled: !backgroundManaged });
  const backgroundUrl = backgroundManaged ? sharedBackgroundUrl : localBackgroundUrl;
  const hasBackground =
    (!opening || Boolean(prepared)) && Boolean(backgroundUrl);
  const fontSize = config.previewZoomSync ? config.fontSize : config.previewFontSize;
  const lineHeight = config.previewZoomSync ? config.lineHeight : config.previewLineHeight;

  useEffect(() => {
    if (!native || !documentInfo.prerender) return undefined;
    let cancelled = false;
    // 在初始化和就绪通知前注册，确保预热期间拖入的文档也能激活。
    const subscription = listen('reader:activate', async () => {
      activationRevision.current += 1;
      try {
        const geometry = await invoke('reader_ready');
        if (!cancelled) {
          setPrepared(geometry);
          setActivated(true);
        }
      } catch (failure) {
        if (!cancelled) {
          setError(String(failure));
          setOpening(false);
          setCovered(false);
        }
      }
    });
    activationListening.current = subscription;
    return () => {
      cancelled = true;
      void subscription.then((stop) => stop()).catch(() => {});
    };
  }, [native, documentInfo.prerender]);

  useEffect(() => {
    if (staged) return undefined;
    const reader = rootRef.current;
    if (!reader) return undefined;
    let wheelAccumulator = 0;
    let resetTimer = null;
    /** 处理阅读区滚轮缩放。 */
    const handleWheel = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();
      wheelAccumulator += event.deltaY;
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        wheelAccumulator = 0;
        resetTimer = null;
      }, 250);
      if (Math.abs(wheelAccumulator) < 24) return;
      const step = wheelAccumulator > 0 ? -1 : 1;
      wheelAccumulator = 0;
      const state = useConfigStore.getState();
      const update = buildReaderZoomUpdate(
        isMarkdown ? state : { ...state, previewZoomSync: true },
        step,
      );
      if (!isMarkdown && !state.previewZoomSync) {
        delete update.previewFontSize;
        delete update.previewLineHeight;
      }
      Object.entries(update).forEach(([key, value]) => state.setConfig(key, value));
    };
    reader.addEventListener('wheel', handleWheel, { capture: true, passive: false });
    return () => {
      if (resetTimer) clearTimeout(resetTimer);
      reader.removeEventListener('wheel', handleWheel, true);
    };
  }, [isMarkdown, staged]);

  useEffect(() => {
    let cancelled = false;
    let revision = 0;
    const subscriptions = [];
    /** 从源文件重载阅读内容。 */
    const reload = async () => {
      if (!documentInfo.path || documentInfo.modified) {
        setLoading(false);
        return;
      }
      const request = ++revision;
      try {
        const result = await readFileContent(documentInfo.path);
        if (cancelled || request !== revision) return;
        if (!result.success) throw new Error(result.message);
        setContent(result.content || '');
        setMetadata({ encoding: result.encoding, lineEnding: result.line_ending });
        setError('');
      } catch (failure) {
        if (!cancelled && request === revision) setError(failure.message || String(failure));
      } finally {
        if (!cancelled && request === revision) setLoading(false);
      }
    };
    if (documentInfo.content == null) void reload();
    if (native && documentInfo.path && !documentInfo.modified) {
      // 文件监听由进程共用，关闭某个显示器上的阅读窗口时仍需供其他窗口使用。
      subscriptions.push(
        listen('file-changed', (event) => {
          const path = typeof event.payload === 'string' ? event.payload : event.payload?.path;
          if (path === documentInfo.path) void reload();
        }),
      );
      void invoke('start_file_watching', { filePath: documentInfo.path }).catch(() => {});
      window.addEventListener('focus', reload);
    }
    return () => {
      cancelled = true;
      window.removeEventListener('focus', reload);
      subscriptions.forEach((subscription) => {
        void subscription.then((stop) => stop()).catch(() => {});
      });
    };
  }, [documentInfo, native]);

  useEffect(() => {
    if (!native || staged) {
      setOpening(false);
      setLayoutPrepared(true);
      return undefined;
    }
    const current = getCurrentWindow();
    void current.setTitle(`${documentInfo.name} - MokiDown`).catch(() => {});
    if (current.label === 'main') {
      setOpening(false);
      setLayoutPrepared(true);
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const revision = activationRevision.current;
    // 布局准备与文件读取并行；字体仍由正文就绪检查等待。
    void (async () => {
      await activationListening.current;
      signal.throwIfAborted();
      const geometry = await invoke('reader_ready');
      signal.throwIfAborted();
      if (activationRevision.current !== revision) return;
      setLayoutPrepared(true);
      if (geometry && documentInfo.opening) {
        // React 按最终视口尺寸挂载正文期间保持窗口隐藏。
        setPrepared(geometry);
        if (geometry.activated) setActivated(true);
        return;
      }
      if (!signal.aborted) {
        setOpening(false);
        setCovered(false);
      }
    })().catch(async (failure) => {
      if (signal.aborted) return;
      setOpening(false);
      setCovered(false);
      setError(String(failure));
      setLayoutPrepared(true);
    });
    return () => controller.abort();
  }, [native, documentInfo.name, documentInfo.opening, staged]);

  useEffect(() => {
    if (staged && layoutPrepared && !loading && (contentReady || error)) onPrepared?.();
  }, [staged, layoutPrepared, loading, contentReady, error, onPrepared]);

  useEffect(() => {
    if (staged) return undefined;
    if (
      !activated ||
      !layoutPrepared ||
      loading ||
      opening ||
      (!contentReady && !error) ||
      presented.current
    )
      return undefined;
    presented.current = true;
    window.__mokiRuntimeLogs?.ready();
    if (!native) return undefined;
    const current = getCurrentWindow();
    if (current.label === 'main') return announceMainWindowReady(Promise.resolve());
    // 正文与底栏已提交到 DOM，原生窗口此时才允许显示。
    void invoke('reader_present', { focus: true })
      .then(() => {
        if (documentInfo.opening)
          return invoke('close_drag_preview', { token: documentInfo.opening.preview.token });
        return undefined;
      })
      .catch((failure) => setError(String(failure)));
    return undefined;
  }, [
    activated,
    layoutPrepared,
    loading,
    opening,
    contentReady,
    error,
    native,
    documentInfo.opening,
    staged,
  ]);

  useEffect(() => {
    if (!activated || !prepared || loading || !covered || !contentReady) return undefined;
    const controller = new AbortController();
    // 直接显示已完成渲染的文档，避免整窗闪白。
    void expandReader(
      rootRef.current,
      documentInfo.opening.preview,
      prepared,
      controller.signal,
      hasBackground ? backgroundUrl : null,
    )
      .catch(async (failure) => {
        if (controller.signal.aborted) return;
        setError(String(failure));
        await invoke('reader_present', { focus: false }).catch(() => {});
        await invoke('close_drag_preview', { token: documentInfo.opening.preview.token }).catch(
          () => {},
        );
      })
      .then(() => {
        if (controller.signal.aborted) return;
        setOpening(false);
        setCovered(false);
        presented.current = true;
        if (native) void invoke('reader_present', { focus: true }).catch(() => {});
      });
    return () => controller.abort();
  }, [
    activated,
    prepared,
    loading,
    covered,
    isMarkdown,
    contentReady,
    hasBackground,
    backgroundUrl,
    native,
    documentInfo.opening,
  ]);

  useEffect(() => {
    if (!native || opening) return undefined;
    const current = getCurrentWindow();
    /** 刷新阅读窗口的当前状态。 */
    const refresh = () => {
      void current
        .isMaximized()
        .then(setMaximized)
        .catch(() => {});
    };
    refresh();
    const subscription = current.onResized(refresh);
    return () => {
      void subscription.then((stop) => stop()).catch(() => {});
    };
  }, [native, opening]);

  /** 创建阅读器工具项。 */
  const control = async (action) => {
    try {
      await action(getCurrentWindow());
    } catch (failure) {
      setError(failure.message || String(failure));
    }
  };
  /** 将阅读文件交回主编辑器。 */
  const returnToEditor = async () => {
    setReturning(true);
    try {
      if (native) await invoke('reader_return_to_editor');
      else location.assign(location.pathname);
    } catch (failure) {
      setReturning(false);
      setError(failure.message || String(failure));
    }
  };
  /** 构建阅读器操作按钮。 */
  const button = (label, onClick, icon, className = '', pressed) => (
    <button
      type="button"
      className={`reader__button ${className}`}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {icon}
    </button>
  );
  /** 生成阅读器矢量图形。 */
  const svg = (children) => (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );

  const preview = documentInfo.opening?.preview;
  return (
    <main
      ref={rootRef}
      aria-hidden={staged || undefined}
      className={`reader${staged ? ' reader--staged' : ''}${maximized ? ' reader--maximized' : ''}${hasBackground ? ' reader--background' : ''}${opening ? ' reader--opening' : ''}${covered ? ' reader--covered' : ''}${loading || (!contentReady && !error) ? ' reader--pending' : ''}`}
      {...layout.reader(hasBackground && backgroundUrl, (100 - getBackgroundTransparency(selectBackgroundTransparency(config), theme)) / 100, preview)}
    >
      {!backgroundManaged && !staged && (
        <ReaderBackground
          enabled={hasBackground}
          imageUrl={backgroundUrl}
          opacity={(100 - getBackgroundTransparency(selectBackgroundTransparency(config), theme)) / 100}
        />
      )}
      <header ref={headerRef} className="reader__header">
        <div
          className="reader__title"
          onMouseDown={(event) => {
            if (!native || event.button !== 0) return;
            event.preventDefault();
            void control((current) =>
              event.detail === 2
                ? maximized
                  ? current.unmaximize()
                  : current.maximize()
                : current.startDragging(),
            );
          }}
          onContextMenu={(event) => event.preventDefault()}
        >
          {preview ? (
            <OpeningTitle preview={preview} />
          ) : (
            <>
              <FileTypeIcon fileName={documentInfo.name} size={16} />
              <span className="reader__filename">{documentInfo.name}</span>
            </>
          )}
          <small>{t('reader.readOnly')}</small>
        </div>
        <button
          type="button"
          className="reader__home"
          aria-label={t('reader.returnToEditor')}
          disabled={returning}
          onClick={returnToEditor}
        >
          {svg(
            <>
              <path d="m9 10-5 5 5 5" />
              <path d="M4 15h10a6 6 0 0 0 0-12h-3" />
            </>,
          )}
        </button>
        {native && (
          <div className="reader__controls">
            {button(
              pinned ? t('topbar.unpin') : t('topbar.pin'),
              () =>
                control(async (current) => {
                  await current.setAlwaysOnTop(!pinned);
                  setPinned(!pinned);
                }),
              <WindowPinIcon pinned={pinned} />,
              pinned ? 'is-active' : '',
              pinned,
            )}
            {button(
              t('topbar.minimize'),
              () => control((current) => current.minimize()),
              svg(<path d="M5 12h14" />),
            )}
            {button(
              maximized ? t('topbar.unmaximize') : t('topbar.maximize'),
              () => control((current) => (maximized ? current.unmaximize() : current.maximize())),
              svg(<rect x="3" y="3" width="18" height="18" rx="2" />),
            )}
            {button(
              t('topbar.close'),
              () => control((current) => current.close()),
              svg(<path d="m6 6 12 12M18 6 6 18" />),
              'reader__button--close',
            )}
          </div>
        )}
      </header>
      {error && (
        <div className="reader__message" role="alert">
          {error}
        </div>
      )}
      {opening && !prepared ? (
        <div className="reader__opening-space" aria-hidden="true" />
      ) : loading ? null : isMarkdown ? (
        <ReadOnlyMarkdown
          content={content}
          documentPath={documentInfo.path}
          dark={dark}
          fontSize={fontSize || 14}
          lineHeight={lineHeight || 24}
          onReady={markContentReady}
        />
      ) : (
        <Suspense fallback={null}>
          <ReaderSourceEditor
            document={documentInfo}
            content={content}
            dark={dark}
            config={config}
            onReady={markContentReady}
            onPositionChange={setPosition}
          />
        </Suspense>
      )}
      <ReaderFooter
        document={{ ...documentInfo, ...metadata }}
        content={content}
        position={position}
        onOpenFile={onNavigate}
      />
    </main>
  );
}

/** 协调阅读窗口中当前文档与待打开文档，共享主题和壁纸。用导航版本区分请求，避免迟到的读取结果覆盖新文档。 */
export function ReaderHost({ document: initialDocument }) {
  const { t } = useTranslation();
  const config = useConfigStore();
  const theme = useThemeStore((state) => state.theme);
  const { url: backgroundUrl } = useBackgroundImage();
  const [session, setSession] = useState({ document: initialDocument, version: 0 });
  const [pending, setPending] = useState(null);
  const version = useRef(0);
  const navigation = useRef(0);
  const transparent = Boolean(initialDocument.opening);
  useLayoutEffect(() => {
    if (!transparent) return undefined;
    document.documentElement.classList.add('reader-transparent-host');
    return () => document.documentElement.classList.remove('reader-transparent-host');
  }, [transparent]);
  useEffect(() => {
    // WebView 的模块与日志界面已挂载；预热正文仍由独立 ready/present 门禁控制。
    window.__mokiRuntimeLogs?.ready();
    return () => {
      navigation.current += 1;
    };
  }, []);
  /** 打开目标笔记位置。 */
  const navigate = useCallback(
    async (file) => {
      const revision = ++navigation.current;
      const result = await readFileContent(file.path);
      if (revision !== navigation.current) return;
      if (!result.success) {
        useNotificationStore
          .getState()
          .notify(
            result.blockedReason ? 'warning' : 'error',
            t('notification.error'),
            result.message,
          );
        return;
      }
      const document = {
        id: file.path,
        path: file.path,
        name: file.name,
        content: result.content || '',
        encoding: result.encoding,
        lineEnding: result.line_ending,
      };
      await invoke('reader_replace_document', { document });
      if (revision === navigation.current) setPending({ document, version: ++version.current });
    },
    [t],
  );
  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return undefined;
    const controller = new AbortController();
    void subscribeReaderDocuments(
      (document) =>
        setSession((previous) => {
          const old = previous.document;
          if (
            old.id === document.id &&
            old.path === document.path &&
            old.content === document.content &&
            old.prerender === document.prerender &&
            old.opening?.preview.token === document.opening?.preview.token
          )
            return previous;
          // 仅重置文档相关的副作用和就绪状态，保留当前 WebView。
          navigation.current += 1;
          setPending(null);
          return { document, version: ++version.current };
        }),
      controller.signal,
    ).catch(console.error);
    return () => controller.abort();
  }, []);
  return (
    <>
      <ReaderBackground
        enabled={Boolean(backgroundUrl)}
        imageUrl={backgroundUrl}
        opacity={(100 - getBackgroundTransparency(selectBackgroundTransparency(config), theme)) / 100}
      />
      {[session, pending].filter(Boolean).map((item) => (
        <ReaderWindow
          key={item.version}
          document={item.document}
          onNavigate={navigate}
          backgroundManaged
          sharedBackgroundUrl={backgroundUrl}
          staged={item !== session}
          onPrepared={() => {
            setSession(item);
            setPending(null);
          }}
        />
      ))}
    </>
  );
}

/** 阅读窗口的顶层视图，由启动模块负责创建根节点，热更新时保留阅读状态。 */
export function ReaderApp({ document }) {
  return (
    <ThemeProvider>
      <RuntimeLogHost />
      <TaskList />
      <RuntimeErrorBoundary root>
        <ReaderHost document={document} />
      </RuntimeErrorBoundary>
    </ThemeProvider>
  );
}
