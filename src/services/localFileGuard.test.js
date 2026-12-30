import { beforeEach, describe, expect, it } from 'vitest';
import {
  classifyFileVersions,
  clearDiskBaselines,
  metadataMatchesBaseline,
  moveDiskBaseline,
  normalizeFileMetadata,
  rememberDiskBaseline,
  withFileMove,
  withFileOperation,
} from './localFileGuard';

describe('localFileGuard', () => {
  beforeEach(() => clearDiskBaselines());

  it('移动只阻塞受影响的路径，失败后释放新旧路径及其子目录', async () => {
    const order = [];
    let finish;
    const waiting = new Promise((resolve) => {
      finish = resolve;
    });
    const moving = withFileMove(['C:/Inbox', 'D:/Archive'], async () => {
      await waiting;
      order.push('移动失败');
      throw new Error('目标已存在');
    });
    const prior = withFileOperation('c:\\inbox\\sample.md', () => order.push('原路径'));
    const next = withFileOperation('D:/ARCHIVE/new/sub.md', () => order.push('目标路径'));
    await withFileOperation('C:/Inbox-old/sample.md', () => order.push('其他目录'));
    expect(order).toEqual(['其他目录']);
    finish();
    await expect(moving).rejects.toThrow('目标已存在');
    await Promise.all([prior, next]);
    expect(order).toEqual(['其他目录', '移动失败', '原路径', '目标路径']);
  });

  it('连续移动父子目录时，后续操作不会越过尚未完成的第一次移动', async () => {
    const order = [];
    const all = [
      withFileOperation('/a/d/x.md', async () => {
        await Promise.resolve();
        order.push('写入');
      }),
      withFileMove(['/a/d', '/b/d'], () => order.push('移动目录')),
      withFileMove(['/b', '/c'], () => order.push('改名父目录')),
      withFileOperation('/c/d/x.md', () => order.push('重读')),
    ];
    await Promise.all(all);
    expect(order).toEqual(['写入', '移动目录', '改名父目录', '重读']);
  });

  it('normalizes precise desktop and legacy metadata', () => {
    expect(normalizeFileMetadata({ modified_ms: 1234, modified: 1, size: 8 })).toEqual({
      modifiedAt: 1234,
      size: 8,
    });
    expect(normalizeFileMetadata({ modified: 12, size: 3 })).toEqual({
      modifiedAt: 12000,
      size: 3,
    });
  });

  it('uses metadata only as the fast unchanged gate', () => {
    rememberDiskBaseline('C:\\note.md', 'base', { modified_ms: 10, size: 4 });
    expect(metadataMatchesBaseline('C:\\note.md', { modifiedAt: 10, size: 4 })).toBe(true);
    expect(metadataMatchesBaseline('C:\\note.md', { modifiedAt: 11, size: 4 })).toBe(false);
    moveDiskBaseline('C:\\note.md', 'C:\\renamed.md');
    expect(metadataMatchesBaseline('C:\\renamed.md', { modifiedAt: 10, size: 4 })).toBe(true);
  });

  it.each([
    ['base', 'editor change', 'base', 'unchanged'],
    ['base', 'same result', 'same result', 'converged'],
    ['base', 'base', 'external change', 'external-only'],
    ['base', 'editor change', 'external change', 'conflict'],
  ])('classifies base=%s editor=%s disk=%s as %s', (base, editor, disk, expected) => {
    expect(
      classifyFileVersions({
        baseContent: base,
        editorContent: editor,
        diskContent: disk,
      }),
    ).toBe(expected);
  });
});
