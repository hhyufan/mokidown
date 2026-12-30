import { useEffect, useMemo, useState } from 'react';
import { markdownAnalysis } from '@/services/markdownAnalysis';
import { extractItems } from '@utils/markdownOutline';
import { shouldAnalyzeInWorker } from '@utils/markdownSize';

const EMPTY_ITEMS = [];
/** 向分析服务提交最新的 Markdown 文本。 */
function analyze(content, type) {
  return type === 'outline' ? extractItems(content) : content;
}

/**
 * 为预览和大纲订阅同一份文档分析结果。后台计算期间保留同一文档的上一版，
 * 切换标签后立即清空旧视图，避免显示其他文档的内容。
 * @param {string} documentId 文档的标签 ID。
 * @param {string} content 当前缓冲区的完整快照。
 * @param {'outline'|'footnotes'} type 请求的大纲条目或预览原文。
 */
export function useMarkdownAnalysis(documentId, content, type) {
  const large = useMemo(() => shouldAnalyzeInWorker(content), [content]);
  const [snapshot, setSnapshot] = useState(null);
  const inline = useMemo(() => (large ? null : analyze(content, type)), [content, large, type]);
  useEffect(() => {
    if (!large) {
      // 从长文切到短文也要释放旧结果。否则上一次的原文、折叠和偏移表会一直被引用。
      setSnapshot(null);
      return undefined;
    }
    const consumer = new AbortController();
    markdownAnalysis
      .analyze(documentId, content, undefined, consumer.signal)
      .then((result) => {
        // 其他视图可能已经提交新版本。当前视图仍需要这份正文时就地补算。
        if (!consumer.signal.aborted)
          setSnapshot({
            documentId,
            content,
            result: result?.[type] ?? analyze(content, type),
            preview: type === 'footnotes' ? result?.preview : undefined,
          });
      })
      .catch((error) => {
        if (consumer.signal.aborted) return;
        console.warn('[Markdown] Background analysis unavailable:', error);
        setSnapshot({ documentId, content, result: analyze(content, type) });
      });
    return () => consumer.abort();
  }, [documentId, content, large, type]);
  const currentDocument = snapshot && snapshot.documentId === documentId;
  return {
    value: large
      ? currentDocument
        ? snapshot.result
        : type === 'outline'
          ? EMPTY_ITEMS
          : ''
      : inline,
    pending: large && (!currentDocument || snapshot.content !== content),
    ...(large && currentDocument && snapshot.preview ? { preview: snapshot.preview } : {}),
  };
}
