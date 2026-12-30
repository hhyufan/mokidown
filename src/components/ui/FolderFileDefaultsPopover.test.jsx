import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useFileStore from '@store/useFileStore';
import usePluginContributions from '@store/usePluginContributions';
import FolderFileDefaultsPopover from './FolderFileDefaultsPopover';

globalThis.React = React;
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
}));
vi.mock('@hooks/useFileManager', () => ({
  /** 根据测试目录返回建议的新文件名。 */
  getNextNewFileName: async (_directory, { stem, extension }) => {
    const nextStem = stem === 'Draft' ? 'Draft (2)' : stem || 'Untitled (2)';
    return { index: stem === nextStem ? 1 : 2, stem: nextStem, name: nextStem + extension };
  },
}));

const directory = '/notes';
/** 提供指定目录的文件默认值。 */
const getDefaults = () => useFileStore.getState().getFolderFileDefaults(directory);
/** 显示目录新建文件设置浮层。 */
const show = async (onCreate) => {
  render(
    <FolderFileDefaultsPopover directory={directory}>
      <button type="button" onClick={onCreate}>
        New file
      </button>
    </FolderFileDefaultsPopover>,
  );
  fireEvent.contextMenu(screen.getByRole('button', { name: 'New file' }));
  return screen.findByRole('combobox', { name: 'file.folderDefaultExtension' });
};

beforeEach(() => useFileStore.setState({ folderFileDefaults: {} }));
afterEach(cleanup);

it('leaves the filename empty with the new-file placeholder when only a suffix is configured', async () => {
  useFileStore.getState().setFolderFileDefaults(directory, { stem: '', extension: '.demo' });
  const extension = await show();
  const name = screen.getByPlaceholderText('sidebar.explorer.newFilePlaceholder');
  expect(name).toHaveValue('');
  expect(extension).toHaveValue('demo');
});

it('lets the user choose from the same presets and plugin extensions as the new-file field', async () => {
  const { fileIcons } = usePluginContributions.getState();
  usePluginContributions.setState({ fileIcons: [{ extensions: ['demo'] }] });
  try {
    const input = await show();
    fireEvent.mouseDown(input);
    await screen.findByText('json', { selector: '.moki-ui-select-item-option-content' });
    fireEvent.change(input, { target: { value: 'dem' } });
    expect(
      screen.queryByText('json', { selector: '.moki-ui-select-item-option-content' }),
    ).toBeNull();
    fireEvent.click(
      await screen.findByText('demo', { selector: '.moki-ui-select-item-option-content' }),
    );
    expect(input).toHaveValue('demo');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'file.folderDefaultName' }), {
      key: 'Enter',
    });
    expect(getDefaults().extension).toBe('.demo');
  } finally {
    usePluginContributions.setState({ fileIcons });
  }
});

it('validates the extension and puts the next sequence inside the selectable filename', async () => {
  const input = await show();
  const stem = screen.getByRole('textbox', { name: 'file.folderDefaultName' });
  fireEvent.change(input, { target: { value: '../txt' } });
  fireEvent.keyDown(stem, { key: 'Enter' });
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(getDefaults().extension).toBe('');

  fireEvent.change(stem, { target: { value: 'Draft' } });
  fireEvent.change(input, { target: { value: 'custom' } });
  fireEvent.keyDown(stem, { key: 'Enter' });
  expect(getDefaults()).toEqual({ stem: 'Draft', extension: '.custom' });

  fireEvent.contextMenu(screen.getByRole('button', { name: 'New file' }));
  expect(await screen.findByRole('combobox')).toHaveValue('custom');
  const name = screen.getByRole('textbox', { name: 'file.folderDefaultName' });
  await waitFor(() => {
    expect(name).toHaveValue('Draft (2)');
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, 'Draft (2)'.length]);
  });
  expect(getDefaults().stem).toBe('Draft');

  fireEvent.change(name, { target: { value: 'Meeting notes' } });
  fireEvent.keyDown(name, { key: 'Enter' });
  expect(getDefaults()).toEqual({ stem: 'Meeting notes', extension: '.custom' });
});

it('applies the edits before the same New file button reads the folder defaults', async () => {
  const create = vi.fn(() => getDefaults());
  const extension = await show(create);
  const name = screen.getByRole('textbox', { name: 'file.folderDefaultName' });
  fireEvent.change(name, { target: { value: 'Meeting notes' } });
  fireEvent.change(extension, { target: { value: 'txt' } });

  fireEvent.click(screen.getByRole('button', { name: 'New file' }));

  expect(create).toHaveReturnedWith({ stem: 'Meeting notes', extension: '.txt' });
});
