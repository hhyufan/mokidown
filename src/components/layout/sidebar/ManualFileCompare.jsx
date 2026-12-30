import { useRef, useState } from 'react';
import { Button, Popover, Tooltip } from '@components/ui';
import { SwapOutlined } from '@components/ui/icons';
import ManualCompareIcon from '@components/ui/ManualCompareIcon';
import FolderOpenIcon from '@components/ui/FolderOpenIcon';
import { useTranslation } from 'react-i18next';
import { open } from '@tauri-apps/plugin-dialog';
import { isAndroidRuntime } from '@utils/platform';
import { isImageAddress } from '@utils/imageFileTypes';
import { readFileContent } from '@utils/tauriApi';
import { decodeTextBytes, MAX_TEXT_BYTES } from '@utils/textFilePolicy';
import { isMarkdownPath, prepareComparisonRenderer } from '@utils/editorRendererBoot';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import './workspace-changes.scss';

/** 读取候选对比文件。 */
async function readSelection(selection) {
  if (selection.file) {
    if (selection.file.size > MAX_TEXT_BYTES) throw new Error('comparisonTooLarge');
    return decodeTextBytes(new Uint8Array(await selection.file.arrayBuffer())).content;
  }
  const result = await readFileContent(selection.path);
  if (!result.success) throw new Error(result.blockedReason || result.message);
  return result.content ?? '';
}

/** 并行读取手动选择的左右文件，在发起操作的标签页打开对比。读取期间若已切换标签页，则忽略结果。 */
export default function ManualFileCompare() {
  const { t } = useTranslation();
  const [panelOpen, setPanelOpen] = useState(false);
  const [files, setFiles] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputs = useRef({});
  const desktop = Boolean(window.__TAURI_INTERNALS__) && !isAndroidRuntime();
  const title = t('workspaceDiff.manual');

  /** 切换当前待选侧。 */
  const select = (side, file) => {
    setError('');
    setFiles((previous) => ({ ...previous, [side]: file }));
  };
  /** 展示文件选择失败信息。 */
  const reportError = (failure) => {
    const code = failure?.kind ?? failure?.message ?? String(failure);
    setError(t(`workspaceDiff.errors.${code}`, { defaultValue: code }));
  };
  /** 打开文件选择器。 */
  const pick = async (side) => {
    try {
      const path = await open({ multiple: false });
      if (typeof path === 'string') select(side, { path, name: path.split(/[\\/]/).at(-1) });
    } catch (failure) {
      reportError(failure);
    }
  };
  /** 用已选文件创建对比标签。 */
  const compare = async () => {
    const { left, right } = files;
    const images = [left, right].map((side) => isImageAddress(side.name));
    if (images[0] !== images[1]) return reportError(new Error('mixedImages'));
    if (!images[0]) prepareComparisonRenderer([left.path, right.path].every(isMarkdownPath));
    const tabId = useEditorStore.getState().activeTabId;
    setError('');
    setBusy(true);
    try {
      const [original, modified] = images[0] ? ['', ''] : await Promise.all([readSelection(left), readSelection(right)]);
      if (useEditorStore.getState().activeTabId !== tabId) return;
      useHistoryStore.getState().openFileComparison(
        tabId,
        original,
        {
          modified,
          pickedFiles: !!left.file,
          imageComparison: images[0] ? { left, right } : undefined,
          originalPath: left.path,
          modifiedPath: right.path,
          originalName: left.name,
          modifiedName: right.name,
        },
        title,
      );
      setPanelOpen(false);
    } catch (failure) {
      reportError(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      classNames={{ root: 'workspace-compare-popup' }}
      open={panelOpen}
      onOpenChange={setPanelOpen}
      title={title}
      content={
        <div className="workspace-compare-picker">
          {['left', 'right'].map((side) => (
            <div className="workspace-compare-picker__row" key={side}>
              <Tooltip title={files[side]?.path} placement="top">
                <div className="workspace-compare-picker__file">
                  <FileTypeIcon fileName={files[side]?.name || 'untitled.txt'} size={16} />
                  <div>
                    {files[side] ? (
                      <span>{files[side].name}</span>
                    ) : (
                      <small>{t(`workspaceDiff.${side}`)}</small>
                    )}
                  </div>
                </div>
              </Tooltip>
              <Tooltip title={t('workspaceDiff.selectFile')}>
                <Button
                  type="text"
                  size="small"
                  icon={<FolderOpenIcon />}
                  disabled={busy}
                  onClick={() => {
                    if (desktop) void pick(side);
                    else inputs.current[side]?.click();
                  }}
                  aria-label={`${t('workspaceDiff.selectFile')} · ${t(`workspaceDiff.${side}`)}`}
                />
              </Tooltip>
              {!desktop && (
                <input
                  hidden
                  ref={(input) => {
                    inputs.current[side] = input;
                  }}
                  type="file"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) select(side, { path: file.name, name: file.name, file });
                    event.target.value = '';
                  }}
                />
              )}
            </div>
          ))}

          {error && (
            <div className="workspace-changes__error" role="alert">
              {error}
            </div>
          )}
          <div className="workspace-compare-picker__actions">
            <Tooltip title={t('workspaceDiff.swapSides')}>
              <span>
                <Button
                  type="text"
                  size="small"
                  icon={<SwapOutlined />}
                  aria-label={t('workspaceDiff.swapSides')}
                  disabled={busy || (!files.left && !files.right)}
                  onClick={() => setFiles(({ left, right }) => ({ left: right, right: left }))}
                />
              </span>
            </Tooltip>
            <Tooltip title={t('workspaceDiff.compare')}>
              <span>
                <Button
                  type="primary"
                  size="small"
                  icon={<ManualCompareIcon />}
                  aria-label={t('workspaceDiff.compare')}
                  loading={busy}
                  disabled={!files.left || !files.right}
                  onClick={() => void compare()}
                />
              </span>
            </Tooltip>
          </div>
        </div>
      }
    >
      <Tooltip title={title} placement="bottom">
        <button type="button" className="stb" aria-label={title} aria-expanded={panelOpen}>
          <ManualCompareIcon />
        </button>
      </Tooltip>
    </Popover>
  );
}
