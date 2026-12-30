import useEditorStore from '@store/useEditorStore';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import HtmlPreview from './HtmlPreview';

/** 订阅活动文件的编辑缓冲区，让 HTML 预览能反映尚未保存的更改。 */
export default function HtmlFilePreview({ className, onReady }) {
  const activeId = useEditorStore((state) => state.activeTabId);
  const tab = useEditorStore((state) => state.tabRenderList.find((tab) => tab.id === activeId));
  const fallback = useEditorStore.getState().tabs.find((tab) => tab.id === activeId)?.content || '';
  const source = useEditorBufferContent(activeId, fallback, 100);
  return <HtmlPreview source={source} filePath={tab?.path} title={tab?.name} className={className} onReady={onReady} />;
}
