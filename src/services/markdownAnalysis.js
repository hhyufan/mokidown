import { hasBuffer, subscribe } from '@utils/editorBuffer';
import { findParagraphEdit, patchParagraph } from './markdownParagraphEdit';
import useConfigStore from '@store/useConfigStore';

/**
 * 预览、大纲和源码折叠共用一个后台线程。相同文档版本共享结构分析和预览结果。
 * 每篇文档只保留最新排队版本，已淘汰的请求返回 null，调用者应核对文档版本。
 * 完成后按最近使用顺序保留分析结果。预算仅作用于可重新生成的缓存，不淘汰正在
 * 解析或排队的任务，避免多文档同时打开时在主线程同步补算。
 *
 * @param {() => Worker} createWorker 首次请求时创建线程。
 * @param {number} idleMs 空闲多久后释放线程，单位为毫秒。
 * @param {number} maxChars 缓存原文的总 UTF-16 长度上限，不包括正在处理的文档。
 */
export function createMarkdownAnalysisClient(createWorker, idleMs = 30000, maxChars = 4_000_000) {
  const cache = new Map();
  const pending = new Map();
  let worker = null;
  let active = null;
  let sequence = 0;
  let idleTimer;

  // 不带信号的调用沿用同一个 Promise。可取消的视图单独订阅，离开时立即释放回调，
  // 无需等待同一任务的其他视图，也不把已经卸载的视图留在缓存里。
  /** 等待匹配版本的分析结果。 */
  function waitFor(entry, signal) {
    if (entry.result) {
      entry.promise ??= Promise.resolve(entry.result);
      return entry.promise;
    }
    if (!signal && entry.promise) return entry.promise;
    const promise = new Promise((resolve, reject) => {
      const reader = { resolve, reject, signal };
      if (signal) {
        /** 移除当前读取请求。 */
        reader.cancel = () => {
          entry.readers.delete(reader);
          // 只撤掉仍在排队的这个版本。已发送的任务可以完成并缓存，避免反复重启线程。
          if (!entry.readers.size && pending.get(entry.documentId) === entry) {
            pending.delete(entry.documentId);
          }
          resolve(null);
        };
        signal.addEventListener('abort', reader.cancel, { once: true });
      }
      entry.readers.add(reader);
    });
    if (!signal) entry.promise = promise;
    return promise;
  }

  /** 结算等待中的分析任务。 */
  function settle(entry, result = null, error) {
    if (!entry) return;
    for (const reader of entry.readers) {
      reader.signal?.removeEventListener('abort', reader.cancel);
      if (error) reader.reject(error);
      else reader.resolve(result);
    }
    entry.readers.clear();
  }

  /** 关闭后台分析会话。 */
  function stop() {
    clearTimeout(idleTimer);
    if (!worker) return;
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    worker = null;
  }

  /** 将线程故障传播给请求方。 */
  function fail(error) {
    stop();
    settle(active, null, error);
    active = null;
    for (const entry of pending.values()) settle(entry, null, error);
    pending.clear();
  }

  /** 保留后续可复用的分析结果。 */
  function remember(entry) {
    cache.delete(entry.documentId);
    if (entry.content.length > maxChars) return;
    cache.set(entry.documentId, entry);
    // 缓存最多四项，每次求和即可，无需在删除、替换、出错时维护额外计数。
    let total = 0;
    for (const item of cache.values()) total += item.content.length;
    for (const [key, item] of cache) {
      if (cache.size <= 4 && total <= maxChars) break;
      cache.delete(key);
      total -= item.content.length;
    }
  }

  /** 完成当前版本分析。 */
  function finish({ data }) {
    if (!active || data?.id !== active.id) return;
    const finished = active;
    const queued = pending.get(finished.documentId);
    // 只有解析器确认结构变化时才补发全文。若已有更新版本，不为旧结果额外往返。
    if (finished.edit && !data.paragraph && (!queued || queued.content === finished.content)) {
      finished.edit = null;
      try {
        sendFull(finished);
      } catch (error) {
        fail(error);
      }
      return;
    }
    active = null;
    if (queued && queued.content !== finished.content) {
      settle(finished);
    } else {
      if (data.paragraph && finished.edit) {
        const { result, index } = finished.edit;
        finished.result = {
          ...result,
          footnotes: finished.content,
          preview: patchParagraph(result.preview, index, data.paragraph),
        };
      } else {
        // 只调整制表宽度时沿用同版本的语法分析。合并后解除旧引用。
        finished.result = { footnotes: finished.content, ...finished.base?.result, ...data.result };
      }
      finished.edit = null;
      finished.base = null;
      remember(finished);
      settle(finished, finished.result);
    }
    if (pending.size) run();
    else idleTimer = setTimeout(stop, idleMs);
  }

  /** 向线程发送完整文档快照。 */
  function sendFull({ id, content, tabSize, base, withCursor }) {
    worker.postMessage({
      id,
      content,
      tabSize,
      indentOnly: !!base,
      ...(withCursor && { withCursor }),
    });
  }

  /** 启动一次分析计算。 */
  function run() {
    if (active || !pending.size) return;
    clearTimeout(idleTimer);
    const [documentId, entry] = pending.entries().next().value;
    pending.delete(documentId);
    // 真正开始计算时再替换缓存，取消排队版本后仍能立即切回上一版。
    const last = cache.get(documentId);
    cache.delete(documentId);
    active = entry;
    try {
      if (!worker) {
        worker = createWorker();
        worker.onmessage = finish;
        /** 处理分析线程异常。 */
        worker.onerror = (event) =>
          fail(new Error(event.message || 'Markdown analysis worker failed'));
        /** 处理线程消息解析失败。 */
        worker.onmessageerror = () => fail(new Error('Invalid Markdown analysis response'));
      }
      entry.tabSize ??= useConfigStore.getState().tabSize;
      // 只有同标签、同缩进设置的上一次完整结果可复用，跨标签和过期回复不会参与合并。
      const edit =
        !entry.base && last && last.tabSize === entry.tabSize
          ? findParagraphEdit(last.content, entry.content, last.result.preview)
          : null;
      if (edit) {
        entry.edit = { result: last.result, index: edit.index };
        worker.postMessage({ id: entry.id, edit, text: entry.content.slice(edit.from, edit.to) });
      } else sendFull(entry);
    } catch (error) {
      fail(error);
    }
  }

  return {
    /**
     * 同一标签只提交最新版本。预览和大纲无需指定制表宽度，可复用任意宽度的结果。
     * 由它们先发起的分析使用当前设置，源码编辑器则以模型实际采用的宽度为准。
     * @param {string} documentId 标签标识。
     * @param {string} content 当前完整原文。
     * @param {number} [tabSize] 缩进折叠使用的制表宽度。
     * @param {AbortSignal} [signal] 仅取消本次等待。最后一名使用者离开时跳过尚未发送的版本。
     * @param {boolean} [withCursor] 活动富文本视图需要行列。长文可直接用已有轻量预览计划。
     * @returns {Promise<object|null>} 取消或版本被取代时返回 null，线程出错时拒绝。
     */
    analyze(documentId, content, tabSize, signal, withCursor = false) {
      if (signal?.aborted) return Promise.resolve(null);
      /** 判断缓存结果是否适用于当前请求。 */
      const matches = (entry) =>
        entry?.content === content && (tabSize == null || entry.tabSize === tabSize);
      /** 已有行计划的版本直接复用，不为长文额外复制坐标数组。 */
      const hasPositions = (entry) =>
        !withCursor || entry?.withCursor || entry?.result?.preview || entry?.result?.cursorSpans;
      const queued = pending.get(documentId);
      // 预览先排队时尚未选定宽度，允许随后到达的源码折叠请求补上模型设置。
      if (queued?.content === content) {
        queued.tabSize ??= tabSize;
        if (withCursor && !hasPositions(queued.base)) {
          queued.base = null;
          queued.withCursor = true;
        }
      }
      if (matches(queued)) return waitFor(queued, signal);
      settle(queued);
      pending.delete(documentId);
      const previous = active?.documentId === documentId ? active : cache.get(documentId);
      if (matches(previous) && hasPositions(previous)) {
        if (previous !== active) remember(previous);
        return waitFor(previous, signal);
      }
      const entry = {
        id: ++sequence,
        documentId,
        content,
        tabSize,
        readers: new Set(),
        withCursor,
        base: previous?.content === content && hasPositions(previous) ? previous : null,
      };
      const promise = waitFor(entry, signal);
      pending.set(documentId, entry);
      run();
      return promise;
    },

    /** 标签关闭或更名时丢弃其结果。中断阻塞其他文档的长任务，立刻处理下一篇。 */
    release(documentId) {
      cache.delete(documentId);
      settle(pending.get(documentId));
      pending.delete(documentId);
      if (active?.documentId !== documentId) return;
      settle(active);
      active = null;
      stop();
      run();
    },

    /** 热更新和测试结束时完整释放线程，并让所有等待者收到终止通知。 */
    dispose() {
      fail(new Error('Markdown analysis client disposed'));
      cache.clear();
    },
  };
}

export const markdownAnalysis = createMarkdownAnalysisClient(
  () =>
    new Worker(new URL('../workers/markdownAnalysis.worker.js', import.meta.url), {
      type: 'module',
    }),
);

// 缓冲区通知按标签合并。若同一轮内已经重新创建，版本匹配由 analyze 处理。
const unsubscribe = subscribe((ids) => {
  for (const id of ids) if (!hasBuffer(id)) markdownAnalysis.release(id);
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribe();
    markdownAnalysis.dispose();
  });
}
