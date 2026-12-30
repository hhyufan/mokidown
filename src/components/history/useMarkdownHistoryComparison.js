import { useEffect, useRef, useState } from 'react';
import { historySourceDiffOptions } from '../../utils/historyChanges';

const MAX_CACHED_COMPARISONS = 2;
const MAX_CACHED_SOURCE_LENGTH = 500_000;

/**
 * 为同一原稿串行比较修改稿。计算期间只保留最新请求，结果返回前可继续显示上次布局。
 * 生产环境优先使用 Worker，初始化失败、运行出错或超时时回退到主线程。
 */
export function useMarkdownHistoryComparison(
  original,
  modified,
  enabled,
  includeIdentical,
  attempt = 0,
) {
  const [result, setResult] = useState(null);
  const clientRef = useRef(null);
  const completed = useRef([]);
  const cached = enabled
    ? completed.current.find((entry) => entry.original === original && entry.modified === modified)
    : null;

  useEffect(() => {
    if (attempt > 0) setResult(null);
  }, [attempt]);

  useEffect(() => {
    if (!enabled) return undefined;
    let worker;
    let watchdog = 0;
    let fallback;
    let inlineCompare = null;
    let loadingInline = false;
    let active = null;
    let requested = null;
    let hasResult = false;
    let disposed = false;
    /** 发布仍有效的比对结果。 */
    const publish = (modified, data) => {
      const entry = {
        original,
        modified,
        identical: data.identical,
        layout: data.rows ? data : null,
      };
      if (entry.layout && original.length + modified.length <= MAX_CACHED_SOURCE_LENGTH) {
        completed.current = [
          entry,
          ...completed.current.filter(
            (item) => item.original !== original || item.modified !== modified,
          ),
        ].slice(0, MAX_CACHED_COMPARISONS);
      }
      setResult((previous) => {
        if (entry.layout || previous?.original !== original) return entry;
        return { ...entry, layout: previous.layout };
      });
    };
    /** 回传计算异常。 */
    const fail = (error) => {
      if (disposed) return;
      clearTimeout(watchdog);
      worker?.terminate();
      worker = null;
      inlineCompare = null;
      active = null;
      requested = null;
      setResult((previous) => ({
        original,
        layout: previous?.original === original ? previous.layout : null,
        error: String(error?.message || error),
        attempt,
      }));
    };
    /** 在主线程创建比较任务。 */
    const openInline = () => {
      if (loadingInline) return;
      loadingInline = true;
      import('./markdownHistoryComparison')
        .then(({ createMarkdownHistoryComparison }) => {
          if (disposed) return;
          inlineCompare = createMarkdownHistoryComparison(original);
          loadingInline = false;
          run();
        })
        .catch((error) => {
          loadingInline = false;
          fail(error);
        });
    };
    /** 创建独立的对比会话。 */
    const open = () => {
      if (import.meta.env.DEV || typeof Worker === 'undefined') {
        openInline();
        return;
      }
      try {
        worker = new Worker(new URL('../../workers/markdownHistory.worker.js', import.meta.url), {
          type: 'module',
        });
      } catch {
        openInline();
        return;
      }
      /** 线程不可用时改在页面计算。 */
      fallback = () => {
        clearTimeout(watchdog);
        if (!worker) return;
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
        worker = null;
        active = null;
        openInline();
      };
      /** 按请求标识分派线程结果。 */
      worker.onmessage = ({ data }) => {
        clearTimeout(watchdog);
        if (active && requested === active) {
          hasResult = true;
          publish(active.modified, data);
          requested = null;
        }
        active = null;
        run();
      };
      /** 线程失败后恢复备用计算。 */
      worker.onerror = (event) => {
        event.preventDefault();
        fallback();
      };
      worker.onmessageerror = fallback;
      worker.postMessage({ original });
      run();
    };
    /** 提交一轮文档比较。 */
    const run = () => {
      if (disposed || active || !requested) return;
      if (!worker && !inlineCompare) {
        open();
        return;
      }
      if (!worker) {
        try {
          active = requested;
          const data = inlineCompare(active.modified);
          hasResult = true;
          publish(active.modified, data);
          active = null;
          requested = null;
          run();
        } catch (error) {
          fail(error);
        }
        return;
      }
      try {
        active = requested;
        // 在源码对比共用的计算时限之外，给 Worker 启动和 Markdown 解析预留时间。
        watchdog = setTimeout(fallback, historySourceDiffOptions.maxComputationTime + 2500);
        worker.postMessage(active);
      } catch (error) {
        fail(error);
      }
    };
    /** 登记当前比较客户端。 */
    clientRef.current = (content, compareIdentical) => {
      const previous = completed.current.find(
        (entry) => entry.original === original && entry.modified === content,
      );
      if (previous) {
        requested = null;
        setResult(previous);
        return;
      }
      requested =
        content === original && !compareIdentical && !hasResult ? null : { modified: content };
      run();
    };
    return () => {
      disposed = true;
      clearTimeout(watchdog);
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
      }
      clientRef.current = null;
    };
  }, [attempt, enabled, original]);

  useEffect(() => {
    if (enabled) clientRef.current?.(modified, includeIdentical);
  }, [attempt, enabled, original, modified, includeIdentical]);

  const current = enabled && result?.original === original;
  return cached ?? (current && (!result.error || result.attempt === attempt) ? result : null);
}
