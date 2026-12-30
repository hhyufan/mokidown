import { afterEach, expect, it, vi } from 'vitest';
import { clearBuffer, setBuffer } from './editorBuffer';
import { clearMarkdownUndo, recordMarkdownEdit } from './markdownUndo';
import { recentPreviewEditors, trimBackgroundModels } from './editorRetention';

const ids = Array.from({ length: 12 }, (_, i) => 'retained-' + i);
const tabs = ids.map((id) => ({ id }));
afterEach(() => {
  for (const id of ids) {
    clearBuffer(id);
    clearMarkdownUndo(id);
  }
});

it('按访问顺序回收干净预览，保留草稿、历史、缺少缓冲的文档和活动的大文件', () => {
  for (const id of ids.slice(1)) setBuffer(id, 'content');
  setBuffer(ids[9], 'a'.repeat(800000));
  setBuffer(ids[11], 'b'.repeat(800000));
  recordMarkdownEdit(ids[1], 'group', 'before', 'content');
  const open = tabs.map((tab, i) => ({ ...tab, modified: i === 2 }));
  const keep = recentPreviewEditors(new Set(ids), open, ids[11]);
  expect([...keep]).toEqual([0, 1, 2, 7, 8, 10, 11].map((i) => ids[i]));
  expect([...recentPreviewEditors(keep, open, ids[7])].at(-1)).toBe(ids[7]);
});

it('模型回收不触碰活动、共享、可撤销或可重做的模型', () => {
  const models = new Map(
    ids.map((id, i) => {
      setBuffer(id, i === 9 ? 'z'.repeat(3100000) : 'initial');
      return [
        id,
        {
          model: {
            id,
            /** 模拟模型是否仍挂载于编辑器。 */
            isAttachedToEditor: () => i === 1,
            /** 模拟后台模型是否保留可撤销操作。 */
            canUndo: () => i === 2,
            /** 模拟后台模型是否保留可重做操作。 */
            canRedo: () => i === 3,
          },
        },
      ];
    }),
  );
  const removed = vi.fn();
  trimBackgroundModels(models, tabs, ids[0], removed);
  expect(removed.mock.calls.map(([model]) => model.id)).toEqual([ids[4], ids[5], ids[9]]);
  expect([...models.keys()].at(-1)).toBe(ids[0]);
});
