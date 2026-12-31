/* global __PRACTICE_WORKER__ */
// iframe 有独立的不透明源。宿主只传递一个端口，源码从未写入页面或 srcdoc。
/** 在隔离框架内等待父页面发送通信端口。 */
function bootstrap() {
  window.addEventListener(
    'message',
    /** 验证消息来源后建立示例通信。 */
    function connect(event) {
      if (event.source !== parent || !event.ports[0]) return;
      window.removeEventListener('message', connect);
      const port = event.ports[0];
      try {
        const url = URL.createObjectURL(new Blob([event.data.runner], { type: 'text/javascript' }));
        const worker = new Worker(url);
        URL.revokeObjectURL(url);
        worker.postMessage(event.data.options, [port]);
        window.addEventListener('pagehide', () => worker.terminate(), { once: true });
      } catch (error) {
        port.postMessage({ kind: 'error', value: error.message });
      }
    },
  );
}

let compiler;
/** 首次运行时才加载本站打包的编译器。网络失败后允许下一次运行重试。 */
function loadCompiler() {
  compiler ??= fetch(__PRACTICE_WORKER__, { signal: AbortSignal.timeout(30000) })
    .then((response) => {
      if (!response.ok) throw new Error('加载示例编译器失败 · ' + response.status);
      return response.text();
    })
    .catch((error) => {
      compiler = undefined;
      throw error;
    });
  return compiler;
}

/** 创建隔离框架并启动一次示例会话。 */
export function launch(options, receive) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = '隔离的练习环境';
  frame.sandbox = 'allow-scripts';
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; worker-src blob:; script-src 'unsafe-inline' 'unsafe-eval'; base-uri 'none'; form-action 'none'"><script>(${bootstrap.toString()})()</script>`;
  const { port1, port2 } = new MessageChannel();
  let last = Infinity,
    ready = false,
    count = 0;
  /** 停止轮询，关闭端口并移除框架。 */
  function stop() {
    clearInterval(watch);
    port1.close();
    frame.remove();
  }
  /** 将会话异常交给调用方处理。 */
  function fail(value) {
    stop();
    receive({ kind: 'error', value });
  }
  const watch = setInterval(() => {
    if (Date.now() - last > 4500 && !document.hidden) {
      fail(
        ready
          ? '执行超时，已停止练习。检查循环或递归。'
          : '启动超时。请检查入口或在官网浏览器页面中重试。',
      );
      return;
    }
    count = 0;
    if (ready) port1.postMessage({ type: 'ping' });
  }, 750);
  /** 转交当前示例的运行结果。 */
  port1.onmessage = ({ data }) => {
    if (++count > 200) return fail('输出过多，已停止练习。');
    if (data.kind === 'ready') ready = true;
    if (data.kind === 'pong') {
      last = Date.now();
      return;
    }
    if (data.kind === 'error' && !ready) stop();
    receive(data);
  };
  frame.addEventListener(
    'load',
    () => {
      loadCompiler().then((runner) => {
        if (!frame.isConnected) return;
        last = Date.now();
        frame.contentWindow.postMessage({ runner, options }, '*', [port2]);
      }).catch((error) => {
        if (frame.isConnected) fail(error.message);
      });
    },
    { once: true },
  );
  document.body.append(frame);
  return {
    stop,
    /** 向示例所在框架发送控制消息。 */
    send: (message) => port1.postMessage(message),
  };
}
