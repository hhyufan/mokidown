import ImageCopyIcon from '@components/ui/ImageCopyIcon';
import { ImageHoverMask } from '@components/ui/ImagePreviewMask';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Image, Input, Tooltip } from '@components/ui';
import {
  CheckOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  EditOutlined,
  LinkOutlined,
  ExportOutlined,
  PictureOutlined,
} from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { closeHistory } from '@milkdown/kit/prose/history';
import { useMarkdownImage } from '@hooks/useMarkdownImage';
import { matchesHotkey } from '@hooks/useHotkeys';
import { isImeComposing } from '@utils/keyboard';
import { selectedRange } from '@utils/markdownSelection';
import { isImageAddress } from '@utils/imageFileTypes';
import { useOpenImageTab } from '@hooks/useOpenImageTab';
import { useEditorContextMenu } from '@hooks/useEditorContextMenu';
import EditorContextMenu from './EditorContextMenu';
import { deferMilkdownLayout } from './milkdownPointer';
import { copyMarkdownImage } from './milkdownImageClipboard';
import MarkdownImageActions from './MarkdownImageActions';
import {
  mediaAt,
  imageDescription,
  validMediaAddress,
  applyMediaEdit,
  mediaEditorKey,
} from './milkdownMedia';
import './milkdown-media.scss';

/** 将链接编辑、图片菜单和预览绑定到当前文档。预览的拖动范围默认使用编辑器根节点。 */
const MilkdownMediaTools = forwardRef(function MilkdownMediaTools(
  { rootRef, previewBoundsRef = rootRef, documentPath, getView, ready, readOnly },
  ref,
) {
  const { t } = useTranslation();
  const openImageTab = useOpenImageTab();
  const { menu: imageMenu, openMenu: openImageMenu, closeMenu: closeImageMenu } =
    useEditorContextMenu(documentPath);
  const [surface, setSurface] = useState(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewEdit, setPreviewEdit] = useState(null);
  const previewSource = preview?.source;
  const resolvedPreview = useMarkdownImage(previewSource?.address, documentPath);
  const previewSrc = resolvedPreview?.src || previewSource?.rendered;
  const current = useRef(null);
  const inputRef = useRef(null);
  const pickerOpen = useRef(false);
  const applying = useRef(false);
  /** 跟随媒体选区更新工具栏。 */
  const update = useCallback((value) => {
    current.current = value;
    setSurface(value);
  }, []);
  /** 清除媒体编辑目标。 */
  const clear = useCallback((focus = false) => {
    const value = current.current;
    current.current = null;
    setSurface(null);
    setError('');
    if (!value || value.view.isDestroyed) return;
    value.view.dispatch(value.view.state.tr.setMeta(mediaEditorKey, null));
    if (focus) value.view.focus();
  }, []);
  /** 提交媒体属性修改。 */
  const commit = useCallback(
    (value = current.current, finish = false, preserveFocus = false) => {
      if (applying.current) return true;
      applying.current = true;
      try {
        if (!value) return true;
        if (!value.dirty && (!finish || value.node || value.mark)) {
          if (finish) clear(true);
          return true;
        }
        if (!validMediaAddress(value.address, value.kind)) {
          setError(t('media.invalidAddress'));
          return false;
        }
        const view = value.view;
        if (view.isDestroyed) return false;
        if (!view.state.doc.eq(value.doc) && preserveFocus) {
          // 同一次点击可能先勾选了任务或改了表格。仅当映射后的原媒体完全未变才提交。
          const position = mediaEditorKey.getState(view.state)?.position;
          const target = position != null && mediaAt(view, position, value.kind);
          if (target && (value.node?.eq(target.node) ||
              (value.mark?.eq(target.mark) && target.text === value.doc.textBetween(value.from, value.to)))) {
            value = { ...value, from: target.from, to: target.to, doc: view.state.doc };
          }
        }
        if (!view.state.doc.eq(value.doc)) {
          setError(t('media.changed'));
          return false;
        }
        view.dispatch(closeHistory(view.state.tr).setMeta(mediaEditorKey, null));
        applyMediaEdit(view, value, value, t('media.imageFallback'), { preserveFocus });
        view.dispatch(closeHistory(view.state.tr));
        if (finish) {
          clear(true);
          return true;
        }
        const target = mediaAt(view, value.from, value.kind);
        if (!target) {
          clear();
          return true;
        }
        const next = { ...value, ...target, doc: view.state.doc, dirty: false };
        view.dispatch(
          view.state.tr.setMeta(mediaEditorKey, {
            position: target.from,
            dom: value.dom,
          }),
        );
        update(next);
        setError('');
        return true;
      } finally {
        applying.current = false;
      }
    },
    [clear, t, update],
  );
  /** 为选中媒体展示操作区。 */
  const show = useCallback(
    (kind, target, focus = false, element) => {
      if (readOnly) return;
      const view = getView();
      if (!view) return;

      const previous = current.current;
      if (
        previous &&
        target &&
        previous.from === target.from &&
        previous.kind === kind &&
        previous.dom.isConnected
      ) {
        if (focus) inputRef.current?.focus();
        return;
      }
      const before = view.state.doc;
      if (previous && !commit(previous, false, true)) return;
      if (target && view.state.doc !== before) {
        // 保存上一项的文字会移动后续节点。只接受仍指向原图片或链接的最新位置。
        const delta = previous.to <= target.from ? view.state.doc.content.size - before.content.size : 0;
        const mapped = mediaAt(view, target.from + delta, kind);
        if (!mapped || (target.node ? !target.node.eq(mapped.node) :
            !target.mark?.eq(mapped.mark) || target.text !== mapped.text)) {
          setError(t('media.changed'));
          return;
        }
        target = mapped;
      }
      const selection = view.state.selection;
      const dom = document.createElement('span');
      dom.className = 'milkdown-media-inline';
      dom.contentEditable = 'false';
      const value = {
        ...(target || {
          kind,
          from: selection.from,
          to: selection.to,
          address: '',
          text: kind === 'link' ? view.state.doc.textBetween(selection.from, selection.to) : '',
        }),
        doc: view.state.doc,
        selection,
        view,
        dom,
        element,
        dirty: false,
        focus,
      };
      view.dispatch(
        view.state.tr.setMeta(mediaEditorKey, {
          position: value.from,
          dom,
        }),
      );
      update(value);
      setError('');
    },
    [readOnly, getView, commit, update, t],
  );
  useImperativeHandle(
    ref,
    () => ({
      /** 打开媒体编辑入口。 */
      open(kind) {
        const view = getView();
        if (view) show(kind, mediaAt(view, view.state.selection.from, kind), true);
      },
    }),
    [getView, show],
  );
  useEffect(() => {
    if (!surface?.focus) return undefined;
    const frame = requestAnimationFrame(() => {
      surface.dom.scrollIntoView({ block: 'nearest' });
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [surface?.dom, surface?.focus]);

  useEffect(() => {
    const root = rootRef.current;
    if (!ready || !root) return undefined;
    let gesture;
    const imageSelector = 'img[src]:not(.ProseMirror-separator)';
    /** 换算图片上的相对坐标。 */
    const imagePoint = (event, view) => {
      const target = event.target;
      const block = target.closest?.('p');
      const children = block && [...block.children].filter((element) =>
        !element.matches('.ProseMirror-separator, .ProseMirror-trailingBreak'));
      const image = target.closest?.(imageSelector) || (
        children?.length === 1 && !block.textContent.trim()
          ? children[0].matches(imageSelector) ? children[0] : children[0].querySelector(imageSelector)
          : null
      );
      if (!image || !view.dom.contains(image) || image.closest('.md-preview__html-block')) return;
      const media = mediaAt(view, view.posAtDOM(image, 0), 'image');
      if (!media) return;
      const box = image.getBoundingClientRect();
      const rtl = getComputedStyle(image).direction === 'rtl';
      const right = event.clientX >= (box.left + box.right) / 2;
      return { media, pos: right !== rtl ? media.to : media.from };
    };
    /** 启动指针交互。 */
    const begin = (event) => {
      gesture = null;
      if (event.button !== 0 || event.shiftKey || event.pointerType === 'touch') return;
      const view = getView();
      if (!view || !view.dom.contains(event.target)) return;
      const point = imagePoint(event, view);
      gesture = { view, point, doc: view.state.doc, x: event.clientX, y: event.clientY, dragged: false };
    };
    /** 按指针位移更新预览。 */
    const move = (event, release = false) => {
      if (!release && !(event.buttons & 1)) return;
      if (!gesture || gesture.view.isDestroyed || gesture.view.state.doc !== gesture.doc) return;
      const { view, point, doc, x, y } = gesture;
      if (!gesture.dragged && Math.hypot(event.clientX - x, event.clientY - y) < 4) return;
      gesture.dragged = true;
      if (readOnly || !point) return;
      const head = imagePoint(event, view)?.pos ??
        view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
      if (head == null) return;
      const from = Math.min(point.pos, head);
      const to = Math.max(point.pos, head);
      const selection = release && from === point.media.from && to === point.media.to
        ? NodeSelection.create(doc, from)
        : TextSelection.between(doc.resolve(point.pos), doc.resolve(head));
      if (release) event.stopPropagation();
      if (!selection.eq(view.state.selection)) {
        view.dispatch(view.state.tr.setSelection(selection).setMeta('pointer', true));
      }
    };
    /** 跟踪媒体上的指针移动。 */
    const movePointer = (event) => move(event);
    /** 提交移动结果并释放捕获。 */
    const releasePointer = (event) => move(event, true);
    /** 取消未完成的指针操作。 */
    const cancelPointer = () => { gesture = null; };
    /** 显示媒体专用菜单。 */
    const contextMenu = (event) => {
      if (event.target.closest?.('.milkdown-media-inline')) return;
      const element = event.target.closest?.('a, img[src], [data-moki-empty-image]');
      const view = getView();
      if (!view || !element || !view.dom.contains(element)) return;
      const image = element.matches('img[src]');
      const href = element.getAttribute('href');
      const address = image
        ? element.dataset.mokiOriginalSrc || element.getAttribute('src')
        : isImageAddress(href) ? href : null;
      if (address && (readOnly || element.closest('.md-preview__html-block'))) {
        event.stopImmediatePropagation();
        openImageMenu(event, [{
          key: 'open-image-tab',
          label: t('media.openImageTab'),
          /** 执行媒体菜单项。 */
          run: () => openImageTab(address, element.alt, documentPath),
        }], 'preview');
        return;
      }
      if (readOnly) return;
      if (!address && !(view.state.selection instanceof NodeSelection) &&
        selectedRange(root) && root.ownerDocument.getSelection().toString().trim()) return;
      try {
        const kind = element.matches('img, [data-moki-empty-image]') ? 'image' : 'link';
        const target = mediaAt(view, view.posAtDOM(element, 0), kind);
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          show(kind, target, true, element);
        }
      } catch {
        /* 指针移动期间，输入规则可能已替换目标 DOM 节点。 */
      }
    };
    /** 按点击目标触发媒体操作。 */
    const click = (event) => {
      const image = event.target.closest?.(`${imageSelector}, [data-moki-empty-image]`);
      const view = getView();
      if (!image || !view?.dom.contains(image)) return;
      if (event.detail && gesture?.dragged) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (!readOnly && image.matches('[data-moki-empty-image], [data-moki-image-error]')) {
        const target = mediaAt(view, view.posAtDOM(image, 0), 'image');
        if (target) {
          show('image', target, true, image);
          return;
        }
      }
      const address = image.dataset.mokiOriginalSrc || image.getAttribute('src');
      if (!address) return;
      if (!commit()) return;
      clear();
      setPreviewEdit(null);
      setPreview({
        source: {
          address,
          rendered: image.currentSrc || image.src,
        },
        alt: image.alt,
        target:
          !readOnly && !image.closest('.md-preview__html-block')
            ? mediaAt(view, view.posAtDOM(image, 0), 'image')
            : null,
        doc: view.state.doc,
        view,
      });
    };
    /** 响应媒体快捷键。 */
    const keydown = (event) => {
      if (event.target.closest?.('.milkdown-media-inline')) {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          commit(current.current, true);
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          clear(true);
        }
        return;
      }
      if (readOnly) return;
      if (!isImeComposing(event) && matchesHotkey(event, 'editMarkdownLink')) {
        const view = getView();
        if (!view) return;
        event.preventDefault();
        event.stopPropagation();
        show('link', mediaAt(view, view.state.selection.from, 'link'), true);
      }
      if (event.key === 'Escape') clear();
    };
    /** 点击外部时关闭浮层。 */
    const outside = (event) => {
      const value = current.current;
      if (!value || pickerOpen.current || value.dom.contains(event.target)) return;
      if (event.target.closest?.('a, img[src], [data-moki-empty-image]')) return;
      if (deferMilkdownLayout(value.view.dom, () => {
        if (current.current === value && !pickerOpen.current && commit(value, false, true)) clear();
      })) return;
      if (commit(value)) clear();
    };
    root.addEventListener('contextmenu', contextMenu, true);
    root.addEventListener('click', click, true);
    root.addEventListener('pointerdown', begin, true);
    root.addEventListener('keydown', keydown, true);
    window.addEventListener('pointermove', movePointer, true);
    window.addEventListener('pointercancel', cancelPointer, true);
    window.addEventListener('mouseup', releasePointer, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      root.removeEventListener('contextmenu', contextMenu, true);
      root.removeEventListener('click', click, true);
      root.removeEventListener('pointerdown', begin, true);
      root.removeEventListener('keydown', keydown, true);
      window.removeEventListener('pointermove', movePointer, true);
      window.removeEventListener('pointercancel', cancelPointer, true);
      window.removeEventListener('mouseup', releasePointer, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [ready, rootRef, getView, readOnly, show, clear, commit, openImageMenu, openImageTab, t, documentPath]);
  /** 更新媒体输入值。 */
  const change = (patch) => {
    update({ ...current.current, ...patch, dirty: true });
    setError('');
  };
  /** 从本地选择媒体文件。 */
  const chooseFile = async () => {
    const value = current.current;
    pickerOpen.current = true;
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const file = await open({
        multiple: false,
        filters: [
          {
            name: t('media.image'),
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'],
          },
        ],
      });
      if (file && current.current?.dom === value.dom)
        commit({ ...current.current, address: file, dirty: true });
    } catch {
      setError(t('media.fileError'));
    } finally {
      pickerOpen.current = false;
    }
  };
  /** 从正文移除当前媒体。 */
  const remove = () => {
    const value = current.current;
    if (!value) return;
    const { view } = value;
    if (!view.state.doc.eq(value.doc)) {
      clear();
      return;
    }
    if (value.node || value.mark) {
      const tr = closeHistory(view.state.tr).setMeta(mediaEditorKey, null);
      if (value.kind === 'image') tr.delete(value.from, value.to);
      else tr.removeMark(value.from, value.to, view.state.schema.marks.link);
      tr.setSelection(TextSelection.near(tr.doc.resolve(value.from)));
      view.dispatch(tr);
      view.dispatch(closeHistory(view.state.tr));
    }
    clear(true);
  };
  /** 保存图片预览的编辑结果。 */
  const savePreview = (edit = previewEdit) => {
    const value = preview;
    if (!value?.target || !edit) return;
    if (value.view.isDestroyed || !value.view.state.doc.eq(value.doc)) {
      setPreviewEdit({ ...edit, error: t('media.changed') });
      return;
    }
    const address = edit.field === 'address' ? edit.value : value.target.address;
    if (!validMediaAddress(address, 'image')) {
      setPreviewEdit({ ...edit, error: t('media.invalidAddress') });
      return;
    }
    value.view.dispatch(closeHistory(value.view.state.tr));
    applyMediaEdit(
      value.view,
      value.target,
      { address, text: edit.field === 'text' ? edit.value : value.target.text },
      t('media.imageFallback'),
    );
    value.view.dispatch(closeHistory(value.view.state.tr));
    const target = mediaAt(value.view, value.target.from, 'image');
    setPreview({
      ...value,
      target,
      doc: value.view.state.doc,
      alt: target?.text ?? value.alt,
      source: address === value.target.address ? value.source : { address },
    });
    setPreviewEdit(null);
  };
  /** 在预览中选择替换图片。 */
  const choosePreviewFile = async () => {
    pickerOpen.current = true;
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const file = await open({
        multiple: false,
        filters: [
          {
            name: t('media.image'),
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'],
          },
        ],
      });
      if (file) savePreview({ field: 'address', value: file });
    } catch {
      setPreviewEdit((edit) => (edit ? { ...edit, error: t('media.fileError') } : edit));
    } finally {
      pickerOpen.current = false;
    }
  };
  return (
    <>
      {surface &&
        createPortal(
          <form
            className="milkdown-media-tools milkdown-media-form"
            role="toolbar"
            aria-label={t(`media.${surface.kind}`)}
            onSubmit={(event) => {
              event.preventDefault();
              commit(current.current, true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                clear(true);
              }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                commit(current.current, true);
              }
            }}
            onBlur={(event) => {
              if (
                !event.currentTarget.contains(event.relatedTarget) &&
                !pickerOpen.current &&
                current.current?.dirty
              ) {
                const value = current.current;
                if (!deferMilkdownLayout(value.view.dom, () => {
                  if (current.current === value && !pickerOpen.current) commit(value, false, true);
                })) commit();
              }
            }}
          >
            <span className="milkdown-media-tools__icon">
              {surface.kind === 'image' ? <PictureOutlined /> : <LinkOutlined />}
            </span>
            <Input
              id="milkdown-media-text"
              size="small"
              variant="borderless"
              value={surface.text}
              aria-label={t(surface.kind === 'image' ? 'media.description' : 'media.linkText')}
              placeholder={
                surface.kind === 'image'
                  ? imageDescription(surface.address, t('media.autoDescription'))
                  : t('media.linkText')
              }
              onChange={(event) => change({ text: event.target.value })}
            />
            <Tooltip title={surface.address} mouseEnterDelay={0.3}>
              <Input
                ref={inputRef}
                id="milkdown-media-address"
                size="small"
                variant="borderless"
                value={surface.address}
                status={error ? 'error' : undefined}
                aria-label={t(
                  surface.kind === 'image' ? 'media.imageAddress' : 'media.linkAddress',
                )}
                placeholder={t('media.addressPlaceholder')}

                onChange={(event) => change({ address: event.target.value })}
              />
            </Tooltip>
            {surface.kind === 'image' && (
              <Tooltip title={t('media.chooseFile')}>
                <button
                  type="button"
                  aria-label={t('media.chooseFile')}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={chooseFile}
                >
                  <PictureOutlined />
                </button>
              </Tooltip>
            )}
            {surface.kind === 'image' && surface.address && (
              <Tooltip title={t('media.copyImage')}>
                <button
                  type="button"
                  aria-label={t('media.copyImage')}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => copyMarkdownImage(surface.address, documentPath)}
                >
                  <ImageCopyIcon />
                </button>
              </Tooltip>
            )}
            {surface.address && (surface.kind === 'image' || isImageAddress(surface.address)) && (
              <Tooltip title={t('media.openImageTab')}>
                <button type="button" aria-label={t('media.openImageTab')}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => openImageTab(surface.address, surface.text, documentPath)}>
                  <ExportOutlined />
                </button>
              </Tooltip>
            )}
            <Tooltip title={t(surface.kind === 'image' ? 'media.remove' : 'media.unlink')}>
              <button
                type="button"
                aria-label={t(surface.kind === 'image' ? 'media.remove' : 'media.unlink')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={remove}
              >
                {surface.kind === 'image' ? <DeleteOutlined /> : <DisconnectOutlined />}
              </button>
            </Tooltip>
            <button type="submit" hidden />
            {error && (
              <span className="milkdown-media-tools__error" role="alert">
                {error}
              </span>
            )}
          </form>,
          surface.dom,
        )}
      <EditorContextMenu menu={imageMenu} onClose={closeImageMenu} />
      <ImageHoverMask rootRef={rootRef} ready={ready} disabled={!!(preview || imageMenu || surface)} />
      {preview && (
        <Image
          previewOnly
          src={previewSrc}
          alt={preview.alt}
          preview={{
            visible: true,
            boundsRef: previewBoundsRef,
            original: readOnly ? undefined : resolvedPreview?.original,
            originalPending: !resolvedPreview && previewSource?.rendered?.startsWith('blob:'),
            /** 同步预览显示状态。 */
            onVisibleChange: (visible) => {
              if (!visible) {
                setPreview(null);
                setPreviewEdit(null);
              }
            },
            toolbarExtra: (
                <>
                  <MarkdownImageActions
                    address={preview.source.address}
                    documentPath={documentPath}
                    onOpenTab={async () => {
                      if (await openImageTab(preview.source.address, preview.alt, documentPath)) {
                        setPreview(null);
                        setPreviewEdit(null);
                      }
                    }}
                  />
                  {!readOnly && preview.target && (
                    <>
                      <Tooltip title={t('media.editDescription')}>
                        <button
                          type="button"
                          aria-label={t('media.editDescription')}
                          onClick={() =>
                            setPreviewEdit({ field: 'text', value: preview.target.text })
                          }
                        >
                          <EditOutlined />
                        </button>
                      </Tooltip>
                      <Tooltip title={t('media.editSource')}>
                        <button
                          type="button"
                          aria-label={t('media.editSource')}
                          onClick={() =>
                            setPreviewEdit({ field: 'address', value: preview.target.address })
                          }
                        >
                          <PictureOutlined />
                        </button>
                      </Tooltip>
                    </>
                  )}
                  {previewEdit && (
                    <div className="milkdown-media-preview-editor">
                      <Input
                        autoFocus
                        aria-label={t(
                          previewEdit.field === 'text' ? 'media.description' : 'media.imageAddress',
                        )}
                        value={previewEdit.value}
                        onChange={(event) =>
                          setPreviewEdit({ ...previewEdit, value: event.target.value, error: '' })
                        }
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            setPreviewEdit(null);
                          }
                          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            void savePreview();
                          }
                        }}
                      />
                      {previewEdit.field === 'address' && (
                        <Tooltip title={t('media.chooseFile')}>
                          <button
                            type="button"
                            aria-label={t('media.chooseFile')}
                            onClick={() => void choosePreviewFile()}
                          >
                            <PictureOutlined />
                          </button>
                        </Tooltip>
                      )}
                      <Tooltip title={t('media.save')}>
                        <button
                          type="button"
                          aria-label={t('media.save')}
                          onClick={() => void savePreview()}
                        >
                          <CheckOutlined />
                        </button>
                      </Tooltip>
                      {previewEdit.error && <span role="alert">{previewEdit.error}</span>}
                    </div>
                  )}
                </>
            ),
          }}
        />
      )}
    </>
  );
});

export default MilkdownMediaTools;
