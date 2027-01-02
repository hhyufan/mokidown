import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PluginUiBlocks from './PluginUiBlocks';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';

globalThis.React = React;

vi.mock('react-i18next', () => ({
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
  initReactI18next: {
    type: '3rdParty',
    /** 为测试中的国际化初始化保留兼容入口。 */
    init: () => {},
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PluginUiBlocks', () => {
  it('展示声明的页头标签、分区徽章和语言，颜色无效时保留普通标签', () => {
    const blocks = [
      { type: 'header', title: '目录', tags: [
        { text: '本地', color: '#4582eb' }, { text: '草稿' }, null,
        { text: '归档', color: 'url(invalid)' }, { text: ' ' },
      ] },
      { type: 'section', title: '片段', badge: '2', children: [
        { type: 'codeBlock', language: 'C++', text: 'const int a = 1;', copyable: false },
        { type: 'codeBlock', text: 'abc' },
      ] },
    ];
    const { container } = render(<PluginUiBlocks viewModel={{ blocks }} />);
    expect(screen.getByText('本地')).toHaveClass('plugin-badge');
    expect(screen.getByText('本地').style.getPropertyValue('--plugin-badge-color')).toBe('#4582eb');
    expect(screen.getByText('草稿')).toHaveClass('moki-ui-tag');
    expect(screen.getByText('归档')).toHaveClass('moki-ui-tag');
    expect(screen.getByText('2').closest('.plugin-ui-view__section-head')).toBeTruthy();
    expect(container.querySelectorAll('.plugin-ui-view__code-language')).toHaveLength(1);
    expect(screen.getByText('C++').closest('pre').querySelector('code').textContent).toBe('const int a = 1;');
    expect(container.querySelectorAll('.plugin-ui-view__copy-btn')).toHaveLength(1);
    expect(container.innerHTML).not.toContain('url(invalid)');
  });

  it('未提供可选元数据时保留原有内容布局', () => {
    const blocks = [
      { type: 'header', title: '标题' },
      { type: 'section', title: '默认', children: [{ type: 'codeBlock', text: 'raw' }] },
    ];
    const { container } = render(<PluginUiBlocks viewModel={{ blocks }} />);
    expect(container.querySelector('header').childElementCount).toBe(1);
    expect(container.querySelector('.plugin-ui-view__section-head').childElementCount).toBe(1);
    expect(container.querySelector('pre').firstElementChild.tagName).toBe('CODE');
  });

  it('centers the empty state under a file heading and switches bundled artwork with the theme', () => {
    const { theme } = useThemeStore.getState();
    const { mokiDisplay } = useConfigStore.getState();
    const art = { light: 'data:image/webp;base64,bGlnaHQ=', dark: 'data:image/webp;base64,ZGFyaw==' };
    try {
      useThemeStore.setState({ theme: 'light' });
      useConfigStore.setState({ mokiDisplay: 'visible' });
      const { container, rerender } = render(<PluginUiBlocks viewModel={{ blocks: [
        { type: 'heading', text: 'Example' },
        { type: 'empty', title: 'Document hidden', description: 'Exceeds the rating limit.', art },
      ] }} />);
      expect(container.querySelector('.plugin-ui-view--empty')).toBeInTheDocument();
      expect(container.querySelector('.plugin-ui-view__empty--illustrated')).toBeInTheDocument();
      expect(screen.getByText('Document hidden')).toHaveClass('moki-status-empty__title');
      expect(screen.getByText('Exceeds the rating limit.')).toHaveClass('moki-status-empty__hint');
      expect(container.querySelector('.moki-status-empty__image')).toHaveAttribute('src', art.light);
      act(() => useThemeStore.setState({ theme: 'dark' }));
      expect(container.querySelector('.moki-status-empty__image')).toHaveAttribute('src', art.dark);
      rerender(<PluginUiBlocks viewModel={{ blocks: [{ type: 'empty', description: 'Paste a prompt to preview it.' }] }} />);
      expect(container.querySelector('.moki-sprite--status')).toBeInTheDocument();
      expect(container.querySelector('.moki-status-empty__image')).toBeNull();
      expect(container.querySelector('.plugin-ui-view__empty--illustrated')).toBeNull();
    } finally {
      act(() => useThemeStore.setState({ theme }));
      act(() => useConfigStore.setState({ mokiDisplay }));
    }
  });

  it('mounts the gallery lightbox inside the editor bounds', async () => {
    const bounds = document.createElement('div');
    /** 提供界面块定位所需的可见边界。 */
    bounds.getBoundingClientRect = () => ({ left: 174, top: 62, width: 720, height: 460 });
    const blocks = [{ type: 'imageGallery', items: [{
      id: 'one', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', caption: 'Example image',
    }] }];
    render(<PluginUiBlocks viewModel={{ blocks }} previewBoundsRef={{ current: bounds }} />);
    expect(document.querySelector('.editor-image-preview-host')).toBeNull();
    fireEvent.click(screen.getByRole('img', { name: 'Example image' }));
    const host = document.querySelector('.editor-image-preview-host');
    expect(host).toHaveStyle({ left: '174px', top: '62px', width: '720px', height: '460px' });
    await waitFor(() => expect(host.querySelector('.moki-ui-image-preview-wrap')).toBeInTheDocument());
    fireEvent.click(host.querySelector('.moki-ui-image-preview-close'));
    expect(document.querySelector('.editor-image-preview-host')).toBeNull();
  });

  it('keeps the filter selection controlled and sends the option value without its count', () => {
    const onAction = vi.fn();
    /** 构造展示基本组件的视图内容。 */
    const view = (selected) => (
      <PluginUiBlocks onAction={onAction} viewModel={{ blocks: [{
        type: 'filterBar', id: 'filter', selected,
        options: [
          { label: 'All', value: 'all' },
          { label: 'Unread', value: 'new', count: 0 },
          { label: 'Saved', value: 'saved', count: 4 },
          null,
        ],
      }] }} />
    );
    const { rerender } = render(view('all'));
    const all = screen.getByRole('radio', { name: 'All' });
    const unread = screen.getByRole('radio', { name: 'Unread (0)' });
    expect(screen.getByRole('radio', { name: 'Saved (4)' })).toBeInTheDocument();
    fireEvent.click(all);
    fireEvent.click(unread);
    expect(onAction.mock.calls).toEqual([[{ type: 'uiAction', actionId: 'filter', value: 'new' }]]);
    expect(all).toBeChecked();
    rerender(view('new'));
    expect(unread).toBeChecked();
  });

  it('commits caption edits once on Enter or blur and keeps the image identity and metadata', () => {
    const onAction = vi.fn();
    const meta = { album: 3 };
    /** 为交互用例创建可更新的视图内容。 */
    const view = (caption) => (
      <PluginUiBlocks onAction={onAction} viewModel={{ blocks: [{
        type: 'imageGallery', id: 'album', captionActionId: 'rename', captionPlaceholder: 'Caption',
        items: [{ id: 'one', src: 'https://example.test/a.jpg', caption, meta, tags: ['River'] }],
      }] }} />
    );
    const { rerender } = render(view('Morning'));
    const input = screen.getByPlaceholderText('Caption');
    expect(input).toHaveValue('Morning');
    expect(screen.queryByText('River')).toBeNull();
    fireEvent.blur(input);
    input.focus();
    fireEvent.change(input, { target: { value: 'Dawn' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyUp(input, { key: 'Enter' });
    expect(input).toHaveFocus();
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).not.toHaveFocus();
    const action = { type: 'uiAction', actionId: 'rename', itemId: 'one', meta };
    expect(onAction.mock.calls).toEqual([[{ ...action, value: 'Dawn' }]]);
    rerender(view('Sunrise'));
    const updated = screen.getByDisplayValue('Sunrise');
    fireEvent.change(updated, { target: { value: '' } });
    fireEvent.blur(updated);
    expect(onAction).toHaveBeenLastCalledWith({ ...action, value: '' });
  });

  it('exposes gallery tags only for requested actions and lets the plugin own the list', () => {
    const onAction = vi.fn();
    const item = {
      id: 'lake', src: 'https://example.test/b.jpg', caption: 'Lake', tags: ['Shore'], meta: { page: 1 },
    };
    /** 为状态变化构造插件视图数据。 */
    const view = (actions) => (
      <PluginUiBlocks onAction={onAction} viewModel={{ blocks: [{
        type: 'imageGallery', id: 'album', items: [item], ...actions,
      }] }} />
    );
    const { rerender } = render(view());
    expect(screen.getByText('Lake')).toHaveClass('plugin-ui-view__table-title');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText('Shore')).toBeNull();

    rerender(view({ tagAddActionId: 'add' }));
    expect(screen.getByText('Shore')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'media.remove Shore' })).toBeNull();
    const input = screen.getByRole('textbox', { name: 'pluginUi.addTag' });
    const add = screen.getByRole('button', { name: 'pluginUi.addTag' });
    fireEvent.change(input, { target: { value: '  ' } });
    expect(add).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyUp(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: '  Pier  ' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyUp(input, { key: 'Enter' });
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('');
    expect(screen.queryByText('Pier')).toBeNull();
    fireEvent.change(input, { target: { value: 'Blue sky' } });
    fireEvent.click(add);

    rerender(view({ tagRemoveActionId: 'remove' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'media.remove Shore' }));
    const action = { type: 'uiAction', itemId: item.id, meta: item.meta };
    expect(onAction.mock.calls).toEqual([
      [{ ...action, actionId: 'add', value: 'Pier' }],
      [{ ...action, actionId: 'add', value: 'Blue sky' }],
      [{ ...action, actionId: 'remove', value: 'Shore' }],
    ]);
  });

  it('keeps rating and delete actions available on an image placeholder without mounting the image', async () => {
    const onAction = vi.fn();
    const { container } = render(<PluginUiBlocks onAction={onAction} viewModel={{ blocks: [{
      type: 'imageGallery', id: 'images', ratingActionId: 'updateImageRating', deleteActionId: 'deleteImage',
      items: [{ id: 'hidden', src: '/masked.png', redactedLabel: '已过滤', rating: 'R-18',
        ratingOptions: [{ label: 'G', value: 'G' }], meta: { lineIndex: 2 } }],
    }] }} />);
    expect(screen.getByText('已过滤')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'rating-R-18' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'G' }));
    expect(onAction).toHaveBeenCalledWith({ type: 'uiAction', actionId: 'updateImageRating', itemId: 'hidden', meta: { lineIndex: 2 }, value: 'G' });
    fireEvent.click(screen.getByRole('button', { name: 'delete' }));
    expect(onAction).toHaveBeenCalledWith({ type: 'uiAction', actionId: 'deleteImage', itemId: 'hidden', meta: { lineIndex: 2 } });
  });
  it('renders a centered title badge and updates native preview typography in both zoom modes', () => {
    const { fontSize, lineHeight, previewZoomSync, previewFontSize, previewLineHeight } = useConfigStore.getState();
    try {
      useConfigStore.setState({ fontSize: 17, lineHeight: 29, previewZoomSync: true, previewFontSize: 21, previewLineHeight: 36 });
      const { container } = render(<PluginUiBlocks viewModel={{ blocks: [
        { type: 'heading', level: 1, text: 'Example', align: 'center', badge: { text: 'R-15', color: '#f59e0b' } },
      ] }} />);
      const title = screen.getByRole('heading', { name: 'Example R-15' });
      expect(title).toHaveClass('plugin-ui-view__heading--center');
      expect(title.lastElementChild.style.getPropertyValue('--plugin-badge-color')).toBe('#f59e0b');
      const preview = container.querySelector('.md-preview');
      expect(preview).toHaveStyle({ fontSize: '17px', lineHeight: '29px' });
      act(() => useConfigStore.setState({ previewZoomSync: false }));
      expect(preview).toHaveStyle({ fontSize: '21px', lineHeight: '36px' });
    } finally {
      act(() => useConfigStore.setState({ fontSize, lineHeight, previewZoomSync, previewFontSize, previewLineHeight }));
    }
  });
  it('renders native Markdown tables for images, thin-wash dye tokens, bottom-right legend, and dispatches preview actions', () => {
    const onAction = vi.fn();
    const viewModel = {
      blocks: [
        { type: 'heading', level: 1, text: 'Example Document' },
        {
          type: 'section',
          title: 'Details',
          children: [
            { type: 'inlineCodes', items: ['count: 28', 'layout: portrait'] },
            {
              type: 'codeBlock',
              title: 'Positive',
              text: 'shape: circle, size: 7',
              tokens: [
                { text: 'shape: circle', dye: '#f59e0b' },
                { text: ', ' },
                { text: 'size: 7', dye: '#8b5cf6' },
              ],
            },
          ],
        },
        {
          type: 'imageGallery',
          id: 'gallery',
          items: [
            {
              id: 'img-1',
              src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
              caption: 'sample.png',
              rating: 'G',
              ratingOptions: [
                { label: 'G', value: 'G' },
                { label: 'R-15', value: 'R-15' },
              ],
              meta: { lineIndex: 2 },
            },
          ],
          ratingActionId: 'updateImageRating',
          deleteActionId: 'deleteImage',
        },
        { type: 'textarea', id: 'updateNote', value: 'bottom quote note', rows: 1 },
      ],
      legend: [
        { color: '#f59e0b', label: 'Shape' },
        { color: '#8b5cf6', label: 'Size' },
      ],
    };

    const { container } = render(
      <PluginUiBlocks viewModel={viewModel} documentPath="/tmp/sample.demo" onAction={onAction} />,
    );

    expect(container.querySelector('.md-preview > h1')).toHaveTextContent('Example Document');
    expect(screen.getByText('count: 28').tagName).toBe('CODE');
    expect(screen.getByText('shape: circle')).toHaveClass('moki-text-color');
    expect(container.querySelector('.note-legend')).toBeInTheDocument();
    expect(screen.getByText('Shape')).toBeInTheDocument();

    expect(container.querySelector('.plugin-ui-view__table-grid')).toBeInTheDocument();
    expect(container.querySelector('table.plugin-ui-view__image-table th')).toHaveTextContent('sample.png');
    expect(screen.getByRole('button', { name: 'rating-G' })).toBeInTheDocument();

    const noteArea = screen.getByDisplayValue('bottom quote note');
    expect(noteArea.closest('blockquote')).toBeInTheDocument();
    fireEvent.change(noteArea, { target: { value: 'updated note' } });
    fireEvent.blur(noteArea);
    expect(onAction).toHaveBeenCalledWith({ type: 'uiAction', actionId: 'updateNote', value: 'updated note' });

    fireEvent.click(screen.getByRole('button', { name: 'delete' }));
    expect(onAction).toHaveBeenCalledWith({
      type: 'uiAction',
      actionId: 'deleteImage',
      itemId: 'img-1',
      meta: { lineIndex: 2 },
    });
  });

  it('sizes each card from its loaded image and clears the measurement when its source changes', () => {
    const images = [
      { id: 'wide', src: 'https://example.test/wide.png', caption: 'Wide' },
      { id: 'tall', src: 'https://example.test/tall.png', caption: 'Tall' },
    ];
    /** 组合多种界面控件用于检查组件渲染。 */
    const gallery = (items) => <PluginUiBlocks viewModel={{ blocks: [{ type: 'imageGallery', items }] }} />;
    const { rerender } = render(gallery(images));

    const wide = screen.getByRole('img', { name: 'Wide' });
    const tall = screen.getByRole('img', { name: 'Tall' });
    Object.defineProperties(wide, { naturalWidth: { value: 1200 }, naturalHeight: { value: 600 } });
    Object.defineProperties(tall, { naturalWidth: { value: 600 }, naturalHeight: { value: 1200 } });
    fireEvent.load(wide);
    fireEvent.load(tall);

    expect(wide.closest('table').style.getPropertyValue('--gallery-image-ratio')).toBe('2');
    expect(tall.closest('table').style.getPropertyValue('--gallery-image-ratio')).toBe('0.5');
    expect(tall.closest('table').style.getPropertyValue('--gallery-natural-width')).toBe('600px');

    rerender(gallery([{ ...images[0], src: 'https://example.test/replacement.png' }, images[1]]));
    expect(wide.closest('table').style.getPropertyValue('--gallery-image-ratio')).toBe('');
    expect(tall.closest('table').style.getPropertyValue('--gallery-image-ratio')).toBe('0.5');
  });

  it('renders tagList pills for plugin metadata tags', () => {
    const { container } = render(
      <PluginUiBlocks
        viewModel={{
          blocks: [
            { type: 'tagList', items: [{ label: 'Orchard' }, { label: 'River' }, { label: 'Field' }] },
          ],
        }}
      />,
    );
    expect(container.querySelector('.plugin-ui-view__tag-list')).toBeInTheDocument();
    expect(screen.getByText('#Orchard')).toBeInTheDocument();
    expect(screen.getByText('#River')).toBeInTheDocument();
    expect(screen.getByText('#Field')).toBeInTheDocument();
  });
});

it('shares Markdown, KaTeX, Prism and live plugin style overrides with the document preview', async () => {
  const { setPluginStyle, clearPluginStyles } = await import('../../services/pluginStyles');
  const onAction = vi.fn();
  const source = [
    '# 标题',
    '',
    '[查看](item.note) **加粗** $x^2$',
    '',
    '- [x] 跟踪',
    '',
    '| a | b |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '~~~js',
    'const i=1',
    '~~~',
    '',
    '<span data-moki-color="#ef4444" style="position:fixed">标记</span>',
    '',
    '正文[^id]',
    '',
    '[^id]: 脚注',
  ].join('\n');
  const { container } = render(
    <>
      <div className="md-preview">
        <h1>普通文档</h1>
      </div>
      <PluginUiBlocks
        viewModel={{ blocks: [{ type: 'markdown', text: source, linkActionId: 'open' }] }}
        onAction={onAction}
      />
    </>,
  );
  const heading = await screen.findByText('标题', {}, { timeout: 5000 });
  expect(container.querySelector('.katex')).toBeTruthy();
  expect(container.querySelector('table')).toBeTruthy();
  await waitFor(() =>
    expect(container.querySelector('code .token.keyword')).toHaveTextContent('const'),
  );
  expect(container.querySelector('[data-footnote-ref]')).toBeTruthy();
  expect(screen.getByText('标记').style.position).toBe('');
  fireEvent.click(screen.getByText('查看'));
  expect(onAction).toHaveBeenCalledWith({ type: 'uiAction', actionId: 'open', value: 'item.note' });
  try {
    setPluginStyle('theme', 'test', 'markdown', 'h1 { color: rgb(1, 2, 3); }');
    for (const node of [heading, screen.getByText('普通文档')])
      expect(getComputedStyle(node).color).toBe('rgb(1, 2, 3)');
  } finally {
    clearPluginStyles('theme');
  }
  expect(getComputedStyle(heading).color).not.toBe('rgb(1, 2, 3)');
});

it('uses the preview grammar for plain code and preserves explicit dye tokens on updates', async () => {
  const { container, rerender } = render(
    <PluginUiBlocks
      viewModel={{ blocks: [{ type: 'codeBlock', language: 'ts', text: 'const n = 4' }] }}
    />,
  );
  await waitFor(() =>
    expect(container.querySelector('code .token.keyword')).toHaveTextContent('const'),
  );
  rerender(
    <PluginUiBlocks
      viewModel={{
        blocks: [
          {
            type: 'codeBlock',
            language: 'ts',
            text: 'const n = 4',
            tokens: [{ text: 'const n = 4', dye: 'amber' }],
          },
        ],
      }}
    />,
  );
  expect(container.querySelector('.token.keyword')).toBeNull();
  expect(container.querySelector('code .moki-text-color')).toHaveTextContent('const n = 4');
});
