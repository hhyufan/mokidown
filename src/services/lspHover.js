/**
 * 每个文档会话独立等待启动信号。鼠标离开、修改正文或关闭服务时立即移除定时器和订阅。
 * 不依赖当前编辑光标，鼠标可以在其他行请求文档。
 */
export function createHoverStartup() {
  const waiting = new Set();
  const indexing = new Set();
  let idleTimer;
  let openedAt;
  let indexed = false;
  /** 唤醒已经具备条件的请求，或在编辑器解绑时释放全部等待。 */
  function wake(kind) {
    for (const pending of waiting) {
      if (!kind || pending.kind === kind) pending.finish();
    }
  }
  /** 限制等待窗口，正常运行后不为没有文档的符号增加额外请求。 */
  function wait(kind, ms, token) {
    if (token?.isCancellationRequested) return Promise.resolve();
    return new Promise((resolve) => {
      /** 取消、超时和服务端信号只允许其中一次完成等待。 */
      function finish() {
        if (!waiting.delete(pending)) return;
        clearTimeout(timer);
        pending.cancellation?.dispose();
        resolve();
      }
      const pending = { kind, finish };
      waiting.add(pending);
      const timer = setTimeout(finish, ms);
      pending.cancellation = token?.onCancellationRequested?.(finish);
      if (!waiting.has(pending)) pending.cancellation?.dispose();
    });
  }
  return {
    /** 从 didOpen 开始计时，安装和启动进程的耗时不算入等待窗口。 */
    opened() {
      openedAt = Date.now();
    },
    /** 前几秒允许服务晚于 initialized 注册 hover 能力。 */
    async capability(token) {
      const remaining = openedAt + 4000 - Date.now();
      if (remaining > 0) await wait('capability', remaining, token);
    },
    /** 动态注册到达时继续原请求。 */
    registered() {
      wake('capability');
    },
    /** 首次文档诊断意味着服务已开始处理本文件的语义。 */
    ready() {
      indexed = true;
      wake('index');
    },
    /** 大型项目可能在 initialize 后才开始扫描。跟踪并行的进度令牌，全部完成时唤醒等待者。 */
    progress({ token, value } = {}) {
      if (token == null || Date.now() - openedAt >= 45000) return;
      if (value?.kind === 'begin' && indexing.size < 64) {
        clearTimeout(idleTimer);
        indexing.add(token);
      }
      if (value?.kind === 'end' && indexing.delete(token) && !indexing.size && waiting.size) {
        // 依赖解析、扫描源码与建立索引可分阶段上报，避免在阶段交接的同一帧重试。
        idleTimer = setTimeout(() => wake('workspace'), 200);
      }
    },
    /** 只为仍停在原处的空结果再等一轮。遗漏进度终止事件也不会永久延迟后续悬停。 */
    async workspace(token) {
      const remaining = openedAt + 45000 - Date.now();
      if (!indexing.size || !(remaining > 0) || token?.isCancellationRequested) return false;
      await wait('workspace', Math.min(remaining, 15000), token);
      return !token?.isCancellationRequested;
    },
    /** 只在冷启动期间为没有内容或暂时只有 any 的请求等一次诊断。 */
    cold() {
      return !indexed && Date.now() - openedAt < 10000;
    },
    /** 不发布诊断的语言服务也有时间上限。 */
    async index(token) {
      if (!indexed) await wait('index', 850, token);
    },
    /** 编辑或关闭会话时不再等待旧结果。 */
    cancel() {
      clearTimeout(idleTimer);
      wake();
    },
  };
}

/** 空数组或只有空白的 MarkupContent 也属于没有悬停信息。 */
export function hasHover(result) {
  return [result?.contents]
    .flat()
    .some((item) => Boolean((typeof item === 'string' ? item : item?.value)?.trim()));
}

/** 仅识别孤立的 any，不能用此规则丢弃显式类型或带有文档的结果。 */
export function bareAny(result) {
  const [item, ...rest] = [result?.contents].flat();
  const text = typeof item === 'string' ? item : item?.value;
  return !rest.length && /^(?:any|\x60{3}\w*\s+any\s*\x60{3})$/.test(text?.trim());
}

/** 词尾插入点可能已在 LSP 的半开区间之外，只在同一个词末尾退回一个完整字符。 */
export function lastWordPosition(position, word) {
  if (!word?.word || word.endColumn !== position.column || word.startColumn >= word.endColumn)
    return null;
  const last = word.word.charCodeAt(word.word.length - 1);
  const size = last >= 0xdc00 && last <= 0xdfff ? 2 : 1;
  return { lineNumber: position.lineNumber, column: position.column - size };
}
