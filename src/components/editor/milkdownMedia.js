import { $prose, $view } from '@milkdown/kit/utils';
import { imageSchema } from '@milkdown/kit/preset/commonmark';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import i18n from '@/i18n';

/** 从文档位置查找图片或链接。连续文本即使样式不同，只要链接标记相同就合并为一个编辑范围。 */
export function mediaAt(view, position, kind) {
  const { doc } = view.state;
  const pos = Math.max(0, Math.min(position, doc.content.size));
  const node = doc.nodeAt(pos);
  if (kind !== 'link' && node?.type.name === 'image') {
    return {
      kind: 'image',
      from: pos,
      to: pos + node.nodeSize,
      node,
      address: node.attrs.src,
      text: node.attrs.alt,
    };
  }
  if (kind === 'image') return null;
  const $pos = doc.resolve(pos);
  const children = [];
  $pos.parent.forEach((child, offset) => {
    const mark = child.marks.find((m) => m.type.name === 'link');
    children.push({
      child,
      mark,
      from: $pos.start() + offset,
      to: $pos.start() + offset + child.nodeSize,
    });
  });
  let index = children.findIndex((entry) => entry.mark && entry.from <= pos && entry.to > pos);
  if (index < 0) index = children.findIndex((entry) => entry.mark && entry.to === pos);
  if (index < 0) return null;
  const mark = children[index].mark;
  let first = index;
  let last = index;
  while (first > 0 && children[first - 1].mark?.eq(mark)) first--;
  while (last + 1 < children.length && children[last + 1].mark?.eq(mark)) last++;
  const from = children[first].from;
  const to = children[last].to;
  return {
    kind: 'link',
    from,
    to,
    mark,
    address: mark.attrs.href,
    text: doc.textBetween(from, to),
  };
}

/** 从图片地址解码文件名并去掉扩展名。内嵌图片或没有可用名称时使用备用描述。 */
export function imageDescription(address, fallback) {
  if (/^(data|blob|content):/i.test(address)) return fallback;
  let name = address.split(/[?#]/)[0].split(/[\\/]/).pop() || '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // 文件名含无效转义时保留原始文字。
  }
  return (
    name
      .replace(/\.[a-z\d]{2,5}$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim() || fallback
  );
}

/** 按图片和链接各自允许的协议检查地址，兼容 Windows 盘符、相对路径和文档锚点。 */
export function validMediaAddress(address, kind) {
  const value = address.trim();
  if (!value || [...value].some((character) => character.charCodeAt(0) < 32)) return false;
  if (/^[a-z]:[\\/]/i.test(value)) return true;
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value)?.[1]?.toLowerCase();
  if (!scheme) return true; // 相对路径或文档锚点。
  return kind === 'image'
    ? ['http', 'https', 'file', 'blob', 'asset', 'tauri', 'content'].includes(scheme) ||
        /^data:image\//i.test(value)
    : ['http', 'https', 'file', 'mailto', 'tel', 'sms'].includes(scheme);
}

/** 一次事务更新媒体。点击其他控件触发的延迟提交保留新控件的焦点与滚动位置。 */
export function applyMediaEdit(view, target, { address, text }, fallback, { preserveFocus = false } = {}) {
  const { schema } = view.state;
  const tr = view.state.tr;
  if (target.kind === 'image') {
    const attrs = {
      ...target.node?.attrs,
      src: address.trim(),
      alt: text.trim() || imageDescription(address, fallback),
    };
    if (target.node) tr.setNodeMarkup(target.from, null, attrs);
    else tr.replaceRangeWith(target.from, target.to, schema.nodes.image.create(attrs));
  } else {
    const href = address.trim();
    const label = text.trim() || href;
    const mark = schema.marks.link.create({ ...target.mark?.attrs, href });
    // 仅修改链接地址时保留标签内的粗体、斜体等样式。
    if (target.mark && label === view.state.doc.textBetween(target.from, target.to))
      tr.removeMark(target.from, target.to, schema.marks.link).addMark(
        target.from,
        target.to,
        mark,
      );
    else {
      const marks =
        (target.mark
          ? view.state.doc.nodeAt(target.from)?.marks
          : view.state.selection.$from.marks()) || [];
      tr.replaceWith(
        target.from,
        target.to,
        schema.text(label, [...marks.filter((m) => m.type !== schema.marks.link), mark]),
      );
    }
    tr.removeStoredMark(schema.marks.link);
  }
  view.dispatch(preserveFocus ? tr : tr.scrollIntoView());
  if (!preserveFocus) view.focus();
}

export const milkdownMediaImageView = $view(imageSchema.node, () => (initialNode, view) => {
  let node = initialNode;
  const empty = !node.attrs.src;
  const dom = document.createElement(empty ? 'button' : 'img');
  dom.contentEditable = 'false';
  dom.addEventListener('dragstart', (event) => event.preventDefault());
  if (empty) {
    dom.type = 'button';
    dom.className = 'moki-image-empty';
    dom.dataset.mokiEmptyImage = 'true';
    dom.disabled = !view.editable;
    dom.textContent = `＋ ${i18n.t('media.imageAddress')}`;
    dom.setAttribute('aria-label', i18n.t('media.imageAddress'));
    dom.dataset.mokiTooltip = i18n.t('media.imageAddress');
  }
  /** 失败占位只作用于视图，不能把错误提示写进 Markdown 的图片说明。 */
  const updateLabel = () => {
    const failed = dom.hasAttribute('data-moki-image-error');
    dom.alt = node.attrs.alt || (failed ? i18n.t('media.imageLoadFailed') : '');
    dom.dataset.mokiTooltip = failed
      ? i18n.t(view.editable ? 'media.editSource' : 'media.imageLoadFailed')
      : node.attrs.title || '';
  };
  if (!empty) {
    dom.addEventListener('error', () => {
      if (!dom.complete || dom.naturalWidth) return;
      dom.setAttribute('data-moki-image-error', '');
      updateLabel();
    });
    dom.addEventListener('load', () => {
      if (!dom.hasAttribute('data-moki-image-error')) return;
      dom.removeAttribute('data-moki-image-error');
      updateLabel();
    });
    updateLabel();
    dom.setAttribute('src', node.attrs.src);
  }
  return {
    dom,
    /** 同步视图中的媒体内容。 */
    update(next) {
      if (next.type !== node.type || !next.attrs.src !== empty) return false;
      const sourceChanged = next.attrs.src !== node.attrs.src;
      node = next;
      if (sourceChanged) {
        delete dom.dataset.mokiOriginalSrc;
        delete dom.dataset.mokiResolvedSrc;
        dom.removeAttribute('data-moki-image-error');
        dom.setAttribute('src', node.attrs.src);
      }
      // 只修改替代文本时保留已解析的本地对象 URL。
      if (!empty) updateLabel();
      return true;
    },
    /** 忽略媒体元素内部变化。 */
    ignoreMutation: () => true,
  };
});

export const mediaEditorKey = new PluginKey('moki-inline-media-editor');
let mediaSurfaceId = 0;
export const milkdownMediaEditor = $prose(
  () =>
    new Plugin({
      key: mediaEditorKey,
      state: {
        /** 创建媒体装饰状态。 */
        init: () => null,
        /** 按事务调整媒体装饰。 */
        apply(tr, value) {
          const next = tr.getMeta(mediaEditorKey);
          if (next !== undefined)
            return next ? { ...next, key: `media-surface-${++mediaSurfaceId}` } : null;
          return value
            ? {
                ...value,
                position: tr.mapping.map(value.position),
              }
            : null;
        },
      },
      props: {
        /** 向文档提供媒体标记。 */
        decorations(state) {
          const value = mediaEditorKey.getState(state);
          if (!value) return null;
          const $position = state.doc.resolve(value.position);
          let depth = $position.depth;
          while (depth > 0 && !$position.node(depth).isTextblock) depth--;
          const position = depth ? $position.start(depth) : value.position;
          return DecorationSet.create(state.doc, [
            Decoration.widget(position, () => value.dom, {
              key: value.key,
              side: -1,
              marks: [],
              /** 隔离媒体控件的输入事件。 */
              stopEvent: () => true,
              ignoreSelection: true,
            }),
          ]);
        },
      },
    }),
);
