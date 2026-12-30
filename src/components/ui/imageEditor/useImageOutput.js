import { useEffect, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useEditorStore from '@store/useEditorStore';
import useNotificationStore from '@store/useNotificationStore';
import { imageSession, rememberImageSession } from '@/services/imageTabSessions';
import { canvasToPngBlob, copyImageCanvas, saveImageBlob } from '@utils/imageExport';
import { hasImageOrientationChange } from '../imageTransform';
import { renderDocument } from './paint';
import { overwriteImage } from './file';

/** 生成图片副本文件名。 */
function copyName(name) {
  const title = (name || 'image')
    .split(/[\\/]/)
    .at(-1)
    .replace(/\.[a-z\d]{1,6}$/i, '')
    .replace(/[<>:"|?*\p{Cc}]/gu, '-')
    .trim()
    .slice(0, 96);
  return (title || 'image') + '-edited.png';
}

/** 文件标签可在切换后继续撤销，关闭确认框也能保存非活动标签。 */
export function useImageOutput({ source, session, drawing, name, file, transform }) {
  const { t } = useTranslation();
  const { history, original, settings, tool, text, crop } = drawing;
  const target = file ?? session.original;
  const canOverwrite = !!target?.type;
  const [saved, setSaved] = useState(
    () =>
      file?.saved ??
      (canOverwrite && hasImageOrientationChange(session.transform) ? null : original),
  );
  const [busy, setBusy] = useState(!!file?.writing);
  const [message, setMessage] = useState('');
  const pending = !!(text?.value.trim() || crop);
  const dirty = pending || saved !== history.present;

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(''), 3000);
    return () => clearTimeout(id);
  }, [message]);

  /** 向用户反馈导出状态。 */
  function report(message, error = false) {
    if (file && !file.active)
      useNotificationStore.getState().notify(error ? 'error' : 'success', message);
    else setMessage(message);
  }

  /** 合成编辑结果并按选项输出。 */
  async function output(action) {
    if ((file ? file.writing : busy) || drawing.drag.current) return false;
    const overwrite = action === 'overwrite' && canOverwrite;
    if (overwrite && !dirty) return true;
    const value = drawing.finishDraft();
    const canvas = document.createElement('canvas');
    setBusy(true);
    if (file) file.writing = true;
    try {
      renderDocument(canvas, source, session.transform, value);
      if (action === 'copy') {
        await copyImageCanvas(canvas);
        report(t('media.imageCopied'));
      } else if (overwrite) {
        if (!(await overwriteImage(target, canvas))) {
          report(t('imageEditor.changed'), true);
          return false;
        }
        report(t('imageEditor.overwritten'));
      } else {
        const png = await canvasToPngBlob(canvas);
        const result = await saveImageBlob(png, copyName(name));
        if (!result.saved) return false;
        report(t('imageEditor.saved'));
      }
      // 有原文件的标签只有成功写回后才清除修改标记。
      if (!file) {
        if (overwrite || !canOverwrite) setSaved(value);
      } else if (overwrite || (!file.type && action !== 'copy')) {
        if (imageSession(file.id) !== file) return true;
        file.saved = value;
        if (file.active) file.active.setSaved(value);
        if (!file.active && pending && file.draft.history === history) {
          // 后台标签无法接收 React 的 finishDraft 更新，下一次打开以落盘结果为准。
          if (overwrite) file.blob = file.baseline;
          file.draft = null;
          file.saved = undefined;
        }
        if (
          !file.draft ||
          (file.draft.history.present === value && !file.draft.text && !file.draft.crop)
        ) {
          file.dirty = false;
          useEditorStore.getState().markTabDirty(file.id, false);
        }
      }
      return true;
    } catch {
      report(t(action === 'copy' ? 'media.imageCopyFailed' : 'imageEditor.saveFailed'), true);
      return false;
    } finally {
      canvas.width = canvas.height = 0;
      if (file) {
        file.writing = false;
        file.active?.setBusy(false);
      } else setBusy(false);
    }
  }

  useLayoutEffect(() => {
    if (!file) return;
    file.active = { setSaved, setBusy };
    rememberImageSession(file);
    return () => {
      file.active = null;
      // 没有需要保存的修改时不让后台标签长期持有解码后的图片和 DOM。
      if (!file.dirty) file.save = null;
    };
  }, [file]);

  useLayoutEffect(() => {
    if (!file) return;
    file.draft = { history, settings, tool, text, crop, transform };
    file.saved = saved;
    file.dirty = dirty;
    /** 注册文件标签的保存入口。 */
    file.save = (asCopy) => output(asCopy ? 'save' : 'overwrite');
    useEditorStore.getState().markTabDirty(file.id, dirty);
  });
  return { dirty, output, busy, message, canOverwrite };
}
