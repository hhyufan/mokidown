import * as React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TokenizationRegistry } from 'monaco-editor/esm/vs/editor/common/languages.js';
import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import useHistoryStore from '@store/useHistoryStore';
import usePluginContributions from '@store/usePluginContributions';
import useComparisonTypography from '@hooks/useComparisonTypography';
import { openExternal } from '@utils/tauriApi';
import EditorContent from './EditorContent';

globalThis.React = React;
vi.mock('react-i18next', () => ({
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
  // @/i18n 初始化时要用它。缺了它，只要有依赖链把 @/i18n 拉进来
  // （测试 → useEditorStore → untitledFileName → @/i18n）就会整体报错。
  initReactI18next: {
    type: '3rdParty',
    /** 为测试中的国际化初始化保留兼容入口。 */
    init: () => {},
  },
}));
vi.mock('@utils/tauriApi', () => ({ openExternal: vi.fn(async () => {}) }));
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({ triggerAutoSave: vi.fn() }),
}));
vi.mock('@hooks/useResponsiveLayout', () => ({
  /** 固定用例使用的布局条件，避免受测试窗口尺寸影响。 */
  useResponsiveLayout: () => ({ isMobileLayout: false }),
}));
vi.mock('@components/editor/LazyMonacoEditor', () => ({
  /** 模拟源码编辑器就绪并交付受控实例。 */
  default: React.forwardRef(({ className, onEditorReady }, _ref) => {
    React.useLayoutEffect(() => {
      if (!startupEditor) return;
      onEditorReady(startupEditor);
      return () => onEditorReady(null);
    }, [onEditorReady]);
    return <div data-testid="source" className={className}>source</div>;
  }),
}));
vi.mock('@components/editor/MarkdownPreview', () => ({
  /** 模拟文档预览首次渲染完成。 */
  default: React.forwardRef(({ className, onReady }, _ref) => {
    React.useLayoutEffect(() => {
      onReady?.();
    }, [onReady]);
    return (
      <div className={className}>
        <a href="https://example.com/doc">preview link</a>
        <a href="next.md">local link</a>
      </div>
    );
  }),
}));
vi.mock('@components/editor/MilkdownMarkdownEditor', () => ({
  /** 用轻量内容节点验证编辑区布局与挂载状态。 */
  default: React.forwardRef(({ className }, _ref) => (
    <div className={className}>
      <a href="https://example.com/doc">
        <span>editable link</span>
      </a>
    </div>
  )),
}));
vi.mock('@components/editor/FloatingToolbar', () => ({
  /** 在用例中省略 FloatingToolbar 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
vi.mock('@components/editor/FloatingRunButton', () => ({
  /** 在用例中省略 FloatingRunButton 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
vi.mock('@components/editor/PluginCustomEditorView', () => ({
  /** 挂载模拟的自定义文档预览并报告就绪。 */
  default: function CustomPreview({ className, onReady }) {
    React.useLayoutEffect(() => { onReady?.(); }, [onReady]);
    return <div className={className}>plugin preview</div>;
  },
}));
vi.mock('@components/history/HistoryDiffView', () => ({
  /** 按历史模式显示可识别的对比内容。 */
  default: function HistoryDiffViewMock() {
    const mode = useHistoryStore((state) => state.viewMode);
    const diff = useHistoryStore((state) => state.diff);
    const root = React.useRef(null);
    const { fontSize } = useComparisonTypography(root, diff, mode === 'preview');
    return (
      <div ref={root} data-comparison-zoom={mode}>
        <div style={{ fontSize }}>original pane</div>
        <div style={{ fontSize }}>modified pane</div>
      </div>
    );
  },
}));
vi.mock('@components/ui/Toast', () => ({
  /** 在用例中省略 Toast 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
let startupEditor;
beforeEach(() => {
  startupEditor = null;
  usePluginContributions.setState({ customEditors: [] });
  useHistoryStore.getState().clearDiff();
  useEditorStore.setState({
    tabs: [], tabRenderList: [], activeTabId: null, viewMode: 'edit', webSplitUrl: null,
  });
  useConfigStore.setState({
    fontSize: 14,
    lineHeight: 24,
    previewFontSize: 14,
    previewLineHeight: 24,
    previewZoomSync: true,
    openLinksInEditor: false,
  });
  vi.clearAllMocks();
});

it('zooms both diff panes without changing the main editor or preview typography', async () => {
  useConfigStore.setState({ fontSize: 22, previewFontSize: 24, previewZoomSync: false });
  render(<EditorContent />);
  open('test.md');
  act(() => useHistoryStore.getState().setDiff({ tabId: 'test.md', content: '# Before' }));
  const original = await screen.findByText('original pane');
  const modified = screen.getByText('modified pane');
  expect(original).toHaveStyle({ fontSize: '14px' });
  fireEvent.wheel(original, { ctrlKey: true, deltaY: -120 });
  expect(modified).toHaveStyle({ fontSize: '15px' });
  act(() => useHistoryStore.getState().toggleViewMode());
  expect(original).toHaveStyle({ fontSize: '14px' });
  fireEvent.wheel(modified, { ctrlKey: true, deltaY: -120 });
  expect(original).toHaveStyle({ fontSize: '15px' });
  expect(useConfigStore.getState()).toMatchObject({ fontSize: 22, previewFontSize: 24 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
/** 通过编辑器状态打开测试文件。 */
function open(name, mode = 'edit') {
  act(() =>
    useEditorStore.setState({
      activeTabId: name,
      tabs: [{ id: name, name }],
      tabRenderList: [{ id: name, name }],
      viewMode: mode,
    }),
  );
}

/** 挂载源码编辑器以观测首次打开流程。 */
function mountSource() {
  const model = {
    /** 返回模型的测试语言标识以选择对应编辑逻辑。 */
    getLanguageId: () => 'cpp',
    /** 模拟调用方检查文档模型是否已释放。 */
    isDisposed: () => false,
    tokenization: { forceTokenization: vi.fn() },
  };
  startupEditor = {
    /** 返回当前绑定的测试文档模型。 */
    getModel: () => model,
    /** 按名称提供用例需要的编辑器扩展。 */
    getContribution: () => null,
    /** 提供编辑器视口覆盖的文档区间。 */
    getVisibleRanges: () => [{ startLineNumber: 1, endLineNumber: 10 }],
    render: vi.fn(),
  };
  open('test.cpp');
  const ready = vi.fn();
  const view = render(<EditorContent onStartupReady={ready} />);
  return { ...view, ready, model };
}

it('首屏语法模块加载失败后仍可显示源码，只报告一次启动就绪', async () => {
  const failure = new Error('grammar unavailable');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(TokenizationRegistry, 'getOrCreate').mockRejectedValueOnce(failure);
  const { ready, rerender, model } = mountSource();
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  expect(warning).toHaveBeenCalledWith(expect.any(String), failure);
  expect(model.tokenization.forceTokenization).not.toHaveBeenCalled();
  expect(startupEditor.render).toHaveBeenCalledWith(true);
  await act(async () => rerender(<EditorContent onStartupReady={() => ready()} />));
  expect(ready).toHaveBeenCalledOnce();
});

it('启动期间切换文件，旧语法加载失败不能抢先交接，新模型仍可在折叠失败后完成着色', async () => {
  const requests = [];
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(TokenizationRegistry, 'getOrCreate').mockImplementation(() =>
    new Promise((resolve, reject) => { requests.push({ resolve, reject }); }),
  );
  const { ready, model } = mountSource();
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  const next = { ...model,
    /** 返回模型的测试语言标识以选择对应编辑逻辑。 */
    getLanguageId: () => 'rust', tokenization: { forceTokenization: vi.fn() } };
  const failure = new Error('folds unavailable');
  /** 返回启动时绑定的编辑器模型。 */
  startupEditor.getModel = () => next;
  /** 提供启动时可用的编辑器扩展。 */
  startupEditor.getContribution = () => ({
    /** 提供启动就绪判断所需的折叠模型。 */
    getFoldingModel: () => Promise.reject(failure),
  });
  open('next.rs');
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  await act(async () => requests[0].reject(new Error('old grammar unavailable')));
  expect(ready).not.toHaveBeenCalled();
  expect(startupEditor.render).not.toHaveBeenCalled();
  await act(async () => requests[1].resolve({}));
  expect(warning).toHaveBeenCalledWith(expect.any(String), failure);
  expect(model.tokenization.forceTokenization).not.toHaveBeenCalled();
  expect(next.tokenization.forceTokenization).toHaveBeenCalledWith(10);
  expect(startupEditor.render).toHaveBeenCalledOnce();
  expect(ready).toHaveBeenCalledOnce();
});

it('等待分词器时切换模型并卸载，迟到的结果不能绘制旧视口或报告启动就绪', async () => {
  let resolve;
  const load = vi.spyOn(TokenizationRegistry, 'getOrCreate').mockImplementation(() =>
    new Promise((done) => { resolve = done; }),
  );
  const { unmount, ready, model } = mountSource();
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  /** 模拟启动完成后编辑器能读取活动模型。 */
  startupEditor.getModel = () => null;
  unmount();
  await act(async () => resolve({}));
  expect(startupEditor.render).not.toHaveBeenCalled();
  expect(model.tokenization.forceTokenization).not.toHaveBeenCalled();
  expect(ready).not.toHaveBeenCalled();
});

it('keeps the character in the workspace header above the compact actions', () => {
  useConfigStore.setState({ mokiDisplay: 'welcome' });
  const { container } = render(<EditorContent />);
  expect(container.querySelector('.moki-welcome__header .moki-sprite')).toBeInTheDocument();
  const actions = container.querySelectorAll('.moki-welcome__columns > section:first-child button');
  expect(actions).toHaveLength(6);
  expect(actions[4]).toHaveTextContent('onboarding.title');
  expect(container.querySelector('.moki-welcome__visual .moki-ambient--animated')).toBeInTheDocument();
});
it('drops the character from the welcome page when the switch is off', () => {
  useConfigStore.setState({ mokiDisplay: 'hidden' });
  const { container } = render(<EditorContent />);
  expect(container.querySelector('.moki-sprite')).not.toBeInTheDocument();
  expect(container.querySelector('.moki-ambient')).not.toBeInTheDocument();
  expect(container.querySelector('.moki-welcome--plain')).toBeInTheDocument();
});
it('opens plugin documentation on demand in the same sandboxed frame', async () => {
  const { container } = render(<EditorContent />);
  expect(container.querySelector('iframe')).toBeNull();
  act(() => useEditorStore.getState().openPluginDocs('Plugin documentation'));
  const frame = await screen.findByTitle('Plugin documentation');
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads');
  expect(new URL(frame.src).pathname).toBe('/docs/plugins/index.html');
});

const splitStart = 'https://preview.example/a';
const splitPage = 'https://preview.example/b';

/** 模拟网页自行跳转或重定向后，通过预览桥上报新地址。 */
async function navigateInSplit(location = splitPage) {
  useEditorStore.getState().openWebSplit(splitStart);
  render(<EditorContent />);
  // 懒加载后等待消息监听器挂载，再发送地址回执。
  await act(async () => {
    await import('@components/editor/WebPageView');
  });
  const frame = screen.getByTitle(splitStart);
  fireEvent(
    window,
    new MessageEvent('message', {
      source: frame.contentWindow,
      origin: new URL(location).origin,
      data: { type: 'mokidown:preview-page', url: location, icons: [] },
    }),
  );
  expect(screen.getByTitle(location)).toBe(frame);
  expect(frame).toHaveAttribute('src', splitStart);
  return frame;
}

it('网页分屏发生跳转后，打开旧地址不收起当前页', async () => {
  const frame = await navigateInSplit();
  act(() => useEditorStore.getState().openWebTab(splitStart));
  expect(frame).toBeInTheDocument();
  expect(screen.getByTitle(splitStart)).not.toBe(frame);
});

it('网页分屏按跳转后的实际地址去重，移入标签时不再重复挂载', async () => {
  const frame = await navigateInSplit();
  act(() => useEditorStore.getState().openWebTab(splitPage));
  expect(screen.getAllByTitle(splitPage)).toHaveLength(1);
  expect(frame).not.toBeInTheDocument();
  expect(useEditorStore.getState().webSplitUrl).toBeNull();
});

it('分屏跳转到本机服务后，同端口的回环别名仍合并，不同端口可并排', async () => {
  const frame = await navigateInSplit('http://localhost:5173/one');
  act(() => useEditorStore.getState().openWebTab('http://127.0.0.1:5174/other'));
  expect(frame).toBeInTheDocument();
  act(() => useEditorStore.getState().openWebTab('http://127.0.0.1:5173/two'));
  expect(frame).not.toBeInTheDocument();
  expect(useEditorStore.getState().webSplitUrl).toBeNull();
});

it('重复打开分屏当前地址保留原页面，显式返回初始地址仍能导航', async () => {
  const frame = await navigateInSplit();
  act(() => useEditorStore.getState().openWebSplit(splitPage));
  expect(screen.getByTitle(splitPage)).toBe(frame);
  act(() => useEditorStore.getState().openWebSplit(splitStart));
  expect(frame).not.toBeInTheDocument();
  expect(screen.getByTitle(splitStart)).toHaveAttribute('src', splitStart);
});

it('刷新和分屏互转沿用实际地址，关闭后重开不受上一轮回执影响', async () => {
  const frame = await navigateInSplit();
  const previous = useEditorStore.getState().webSplitRevision;
  fireEvent.click(screen.getByLabelText('htmlPreview.refresh'));
  expect(frame).not.toBeInTheDocument();
  expect(screen.getByTitle(splitPage)).toHaveAttribute('src', splitPage);
  fireEvent.click(screen.getByLabelText('web.newTab'));
  expect(useEditorStore.getState().webSplitUrl).toBeNull();
  fireEvent.click(screen.getByLabelText('web.splitOpen'));
  expect(useEditorStore.getState().webSplitUrl).toBe(splitPage);
  fireEvent.click(screen.getByLabelText('web.closeSplit'));
  act(() => useEditorStore.getState().setWebSplitPage(previous, splitPage));
  expect(useEditorStore.getState().webSplitUrl).toBeNull();
  act(() => useEditorStore.getState().openWebSplit(splitStart));
  act(() => useEditorStore.getState().setWebSplitPage(previous, splitPage));
  expect(useEditorStore.getState().webSplitUrl).toBe(splitStart);
});

it('binds Ctrl+wheel after an empty workspace opens its first source file', async () => {
  render(<EditorContent />);
  open('first.js');
  const source = await screen.findByTestId('source');
  fireEvent.wheel(source, { ctrlKey: true, deltaY: -120 });
  expect(useConfigStore.getState().fontSize).toBe(15);
  fireEvent.wheel(source, { deltaY: -120 });
  expect(useConfigStore.getState().fontSize).toBe(15);
});
it('routes Ctrl+wheel zoom in both directions from a split plugin preview', async () => {
  usePluginContributions.getState().registerCustomEditor('test.plugin', { id: 'view', extensions: ['custom'], kind: 'ui' });
  useConfigStore.setState({ previewZoomSync: false });
  render(<EditorContent />);
  open('example.custom', 'split');
  const preview = await screen.findByText('plugin preview');
  fireEvent.wheel(preview, { ctrlKey: true, deltaY: -120 });
  expect(useConfigStore.getState()).toMatchObject({ fontSize: 14, previewFontSize: 15 });
  fireEvent.wheel(preview, { ctrlKey: true, deltaY: 120 });
  expect(useConfigStore.getState()).toMatchObject({ fontSize: 14, previewFontSize: 14 });
});
it('updates the visible synced font in WYSIWYG and opens nested Ctrl+click links', async () => {
  render(<EditorContent />);
  open('test.md', 'preview');
  const link = await screen.findByText('editable link');
  fireEvent.wheel(link, { ctrlKey: true, deltaY: -120 });
  expect(useConfigStore.getState()).toMatchObject({ fontSize: 15, previewFontSize: 15 });
  fireEvent.click(link, { ctrlKey: true });
  expect(openExternal).toHaveBeenCalledWith('https://example.com/doc');
});
it('routes Markdown web links to a tab when link takeover is enabled', async () => {
  useConfigStore.setState({ openLinksInEditor: true });
  render(<EditorContent />);
  open('test.md', 'preview');
  fireEvent.click(await screen.findByText('editable link'));
  expect(useEditorStore.getState().tabs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ builtin: 'web', url: 'https://example.com/doc' }),
    ]),
  );
  expect(openExternal).not.toHaveBeenCalled();
});
it('keeps split preview zoom independent and only intercepts external modifier clicks', async () => {
  useConfigStore.setState({ previewZoomSync: false });
  render(<EditorContent />);
  open('test.md', 'split');
  const link = await screen.findByText('preview link');
  fireEvent.wheel(link, { ctrlKey: true, deltaY: -120 });
  expect(useConfigStore.getState()).toMatchObject({ fontSize: 14, previewFontSize: 15 });
  fireEvent.click(link, { ctrlKey: true });
  expect(openExternal).toHaveBeenCalledOnce();
  const local = screen.getByText('local link');
  local.addEventListener('click', (event) => event.preventDefault());
  fireEvent.click(local, { ctrlKey: true });
  expect(openExternal).toHaveBeenCalledOnce();
});
