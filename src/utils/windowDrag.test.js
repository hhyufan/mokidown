import { describe, expect, it } from 'vitest';
import { isWindowDragExcluded } from './windowDrag';

/** 创建带内层子节点的拖动命中目标。 */
function nestedTarget(className) {
  const panel = document.createElement('div');
  panel.className = className;
  const slider = document.createElement('div');
  panel.append(slider);
  return slider;
}

describe('window drag exclusions', () => {
  it.each([
    'moki-color-picker__panel',
    'moki-color-picker__popover',
    'note-mark-color-panel',
    'monaco-color-popover',
    'ft__color-panel',
    'moki-ui-image-preview-root',
    'moki-ui-image-preview-wrap',
    'editor-image-preview-host',
    'folder-file-defaults-popup',
  ])('does not start a window drag from .%s', (className) => {
    expect(isWindowDragExcluded(nestedTarget(className))).toBe(true);
  });

  it('leaves ordinary blank areas draggable', () => {
    expect(isWindowDragExcluded(document.createElement('div'))).toBe(false);
  });
});
