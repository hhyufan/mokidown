import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { sha256 } from '../../shared/plugin-package.mjs';
import useEditorStore from '@store/useEditorStore';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import {
  getPluginDocument,
  applyPluginEdits,
  registerPluginEditor,
  getPluginSelection,
  setPluginSelection,
} from './pluginEditor';
let stop;
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  useEditorStore.setState({
    tabs: [{ id: 'doc', name: 'a.md', content: 'hello' }],
    activeTabId: 'doc',
  });
});
afterEach(() => {
  stop?.();
  clearBuffer('doc');
  useEditorStore.setState({ tabs: [], activeTabId: null });
  vi.unstubAllGlobals();
});
it('异步校验期间切换选区或输入时，正文和偏移仍来自同一帧', async () => {
  let range = { from: 0, to: 2 };
  stop = registerPluginEditor(() => 'doc', vi.fn(), {
    /** 取出模拟编辑器当前选区供操作或断言使用。 */
    getSelection: () => range,
  });
  const selection = getPluginSelection('doc');
  setBuffer('doc', 'updated');
  range = { from: 2, to: 7 };
  expect(await selection).toMatchObject({
    from: 0,
    to: 2,
    text: 'he',
    checksum: await sha256('hello'),
  });
});

it('回传编辑器实际换行符对应的校验值，可以连续提交下一批修改', async () => {
  setBuffer('doc', 'ab\r\ncd');
  const doc = await getPluginDocument();
  stop = registerPluginEditor(
    () => 'doc',
    () => 'ab\r\nX\r\ncd',
  );
  const next = await applyPluginEdits({
    documentId: 'doc',
    expectedChecksum: doc.checksum,
    edits: [{ from: 4, to: 4, text: 'X\n' }],
  });
  expect(next.checksum).toBe(await sha256('ab\r\nX\r\ncd'));
});

it('保留批量修改的原始 UTF-16 偏移和同一插入点的提交顺序', async () => {
  const source = '😀' + 'x'.repeat(2000);
  setBuffer('doc', source);
  stop = registerPluginEditor(() => 'doc', vi.fn());
  const edits = Array.from({ length: 998 }, (_, i) => ({
    from: 2 + i * 2,
    to: 3 + i * 2,
    text: 'y',
  })).reverse();
  edits.push({ from: 0, to: 0, text: 'a' }, { from: 0, to: 0, text: 'b' });
  const next = await applyPluginEdits({
    documentId: 'doc',
    expectedChecksum: await sha256(source),
    edits,
  });
  expect(next.checksum).toBe(await sha256('ab😀' + 'yx'.repeat(998) + 'xxxx'));
});
it('reads the unsaved buffer and applies matching UTF-16 edits through the editor', async () => {
  setBuffer('doc', 'hello 😀');
  const doc = await getPluginDocument();
  expect(doc.content).toBe('hello 😀');
  const apply = vi.fn();
  stop = registerPluginEditor(() => 'doc', apply);
  await applyPluginEdits({
    documentId: 'doc',
    expectedChecksum: doc.checksum,
    edits: [{ from: 6, to: 8, text: 'world' }],
  });
  expect(apply).toHaveBeenCalledWith([{ from: 6, to: 8, text: 'world' }]);
});
it('rejects stale snapshots and overlapping ranges without invoking the editor', async () => {
  const doc = await getPluginDocument();
  const apply = vi.fn();
  stop = registerPluginEditor(() => 'doc', apply);
  setBuffer('doc', 'new content');
  await expect(
    applyPluginEdits({
      documentId: 'doc',
      expectedChecksum: doc.checksum,
      edits: [{ from: 0, to: 0, text: 'x' }],
    }),
  ).rejects.toThrow('DOCUMENT_CHANGED');
  const current = await getPluginDocument();
  await expect(
    applyPluginEdits({
      documentId: 'doc',
      expectedChecksum: current.checksum,
      edits: [
        { from: 0, to: 3, text: 'x' },
        { from: 2, to: 4, text: 'y' },
      ],
    }),
  ).rejects.toThrow('non-overlapping');
  expect(apply).not.toHaveBeenCalled();
});

it('reads a requested document and guards UTF-16 selection changes with its checksum', async () => {
  setBuffer('doc', 'hello 😀');
  useEditorStore.setState({
    activeTabId: 'other',
    tabs: [...useEditorStore.getState().tabs, { id: 'other', name: 'b.md', content: 'other' }],
  });
  const select = vi.fn();
  stop = registerPluginEditor(() => 'doc', vi.fn(), {
    /** 取出模拟编辑器当前选区供操作或断言使用。 */
    getSelection: () => ({ from: 6, to: 8 }),
    setSelection: select,
  });
  const snapshot = await getPluginDocument('doc');
  expect(snapshot.content).toBe('hello 😀');
  expect(await getPluginSelection('doc')).toMatchObject({
    documentId: 'doc',
    text: '😀',
    from: 6,
    to: 8,
    checksum: snapshot.checksum,
  });
  await setPluginSelection({
    documentId: 'doc',
    expectedChecksum: snapshot.checksum,
    from: 6,
    to: 8,
  });
  expect(select).toHaveBeenCalledWith({ from: 6, to: 8 });
  setBuffer('doc', 'changed');
  await expect(
    setPluginSelection({ documentId: 'doc', expectedChecksum: snapshot.checksum, from: 0 }),
  ).rejects.toThrow('DOCUMENT_CHANGED');
  expect(select).toHaveBeenCalledTimes(1);
});
