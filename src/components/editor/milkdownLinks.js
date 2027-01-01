import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { DOMSerializer } from '@milkdown/kit/prose/model';
import { $view } from '@milkdown/kit/utils';

/** 入树前把链接标题交给应用提示框，避免提示框与编辑器反复重建链接。复制时仍由原始 schema 输出标准 title。 */
function createLinkView(mark, view, inline) {
  const spec = mark.type.spec.toDOM(mark, inline);
  const { dom, contentDOM } = DOMSerializer.renderSpec(view.dom.ownerDocument, spec);
  if (dom.hasAttribute('title')) {
    dom.dataset.mokiTooltip = dom.getAttribute('title');
    dom.removeAttribute('title');
  }
  return {
    dom,
    contentDOM: contentDOM || dom,
    /** 悬浮提示的无障碍关联不参与正文解析，链接文字和地址的更新仍交给编辑器。 */
    ignoreMutation(record) {
      return record.target === dom && record.attributeName === 'aria-describedby';
    },
  };
}

export const milkdownLinkView = $view(linkSchema.mark, () => createLinkView);
