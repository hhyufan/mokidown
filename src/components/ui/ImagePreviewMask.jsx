/** @file 缩略图悬停提示与编辑器内图片的独立遮罩。 */

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { EyeOutlined } from './icons';
import { Bounds } from './Primitives';

/**
 * 渲染纯视觉提示，触发预览与无障碍名称由外层图片负责。
 * @param {Object} props 遮罩内容。
 * @param {import('react').ReactNode} [props.children] 默认显示眼睛图标与本地化预览文字。
 */
export function PreviewMask({ children }) {
  const { t } = useTranslation();
  return (
    <span className="moki-ui-image-mask" aria-hidden="true">
      {children ?? (
        <span className="moki-ui-image-mask-info">
          <EyeOutlined />
          <span>{t('editor.mode.preview')}</span>
        </span>
      )}
    </span>
  );
}

/**
 * 为 Markdown 正文图片显示悬停遮罩，只覆盖图片、窗格与视口的交集。
 * 用允许指针穿透的独立浮层绘制遮罩，保留原始节点、光标偏移、拖选和换行。
 * 触摸、拖选、公式、图表以及已有遮罩的图片都会跳过。
 * @param {Object} props 编辑器状态。
 * @param {import('react').RefObject<HTMLElement>} props.rootRef 负责接收指针事件的正文容器。
 * @param {boolean} [props.disabled] 暂停监听并隐藏已有遮罩。
 * @param {boolean} [props.ready=true] 编辑器节点就绪后再绑定监听。
 */
export function ImageHoverMask({ rootRef, disabled, ready = true }) {
  const [rect, setRect] = useState(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || disabled || !ready) return undefined;
    let active;
    /** 隐藏图片悬停蒙版。 */
    const hide = () => {
      if (active) setRect(null);
      active = null;
    };
    /** 根据指针事件的目标计算可见矩形，图片未加载或已在显示时跳过测量。 */
    const show = (event) => {
      const target = event.target;
      if (
        event.buttons ||
        event.pointerType === 'touch' ||
        target.tagName !== 'IMG' ||
        !target.currentSrc ||
        target.closest('.moki-ui-image, .ProseMirror-separator, .katex, .md-preview__mermaid')
      ) {
        hide();
        return;
      }
      if (active === target || !target.naturalWidth) return;
      const image = target.getBoundingClientRect();
      const pane = (root.closest('.md-preview') || root).getBoundingClientRect();
      const left = Math.max(image.left, pane.left, 0);
      const top = Math.max(image.top, pane.top, 0);
      const width = Math.min(image.right, pane.right, window.innerWidth) - left;
      const height = Math.min(image.bottom, pane.bottom, window.innerHeight) - top;
      active = target;
      setRect(width > 0 && height > 0 ? { left, top, width, height } : null);
    };
    root.addEventListener('pointerover', show);
    root.addEventListener('pointermove', show);
    root.addEventListener('pointerout', hide);
    window.addEventListener('resize', hide);
    document.addEventListener('scroll', hide, true);
    return () => {
      hide();
      root.removeEventListener('pointerover', show);
      root.removeEventListener('pointermove', show);
      root.removeEventListener('pointerout', hide);
      window.removeEventListener('resize', hide);
      document.removeEventListener('scroll', hide, true);
    };
  }, [rootRef, disabled, ready]);
  if (!rect || disabled || !ready) return null;
  return createPortal(
    <Bounds as="span" rect={rect} className="moki-ui-image-overlay" aria-hidden="true">
      <PreviewMask />
    </Bounds>,
    document.body,
  );
}
