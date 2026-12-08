import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PluginUiBlocks from './PluginUiBlocks';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';

globalThis.React = React;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PluginUiBlocks', () => {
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
    bounds.getBoundingClientRect = () => ({ left: 174, top: 62, width: 720, height: 460 });
    const blocks = [{ type: 'imageGallery', items: [{
      id: 'one', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', caption: 'Example image',
    }] }];
    render(<PluginUiBlocks viewModel={{ blocks }} previewBoundsRef={{ current: bounds }} />);
    const host = document.querySelector('.editor-image-preview-host');
    expect(host).toHaveStyle({ left: '174px', top: '62px', width: '720px', height: '460px' });
    fireEvent.click(screen.getByRole('img', { name: 'Example image' }));
    await waitFor(() => expect(host.querySelector('.ant-image-preview-wrap')).toBeInTheDocument());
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
