import { runInNewContext } from 'node:vm';
import { MessageChannel } from 'node:worker_threads';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { packagePlugin } from './package-plugin.mjs';

// 运行本地受信任的测试样例，经过真实打包、握手与结构化克隆。
/** 在测试页面中加载插件并建立消息通道。 */
export async function mountTestPlugin(t, directory, respond) {
  const { manifest } = await packagePlugin(directory);
  const ready = [];
  const window = Object.assign(new EventTarget(), {
    parent: {
      /** 模拟测试端向会话投递消息。 */
      postMessage: (message) => ready.push(message.type),
    },
  });
  const { port1, port2 } = new MessageChannel();
  t.after(() => {
    window.dispatchEvent(new Event('pagehide'));
    port1.close();
    port2.close();
  });
  runInNewContext(manifest.assets.script, {
    window,
    AbortController,
    structuredClone,
    console,
    setTimeout,
    clearTimeout,
  });
  assert.deepEqual(ready, ['mokidown:extension-ready']);
  const calls = [];
  /** 向插件发送模拟宿主事件。 */
  const send = (data) => port1.postMessage(data);
  /** 模拟自定义视图的交互消息。 */
  const ui = (viewId, documentId, payload) =>
    send({ type: 'event', name: 'customEditorMessage', payload: { viewId, documentId, payload } });
  port1.on('message', (message) => {
    calls.push(message);
    const { method, args, id } = message;
    if (method) send({ id, value: respond(method, args, ui) });
  });
  window.dispatchEvent(
    Object.assign(new Event('message'), {
      source: window.parent,
      data: { type: 'mokidown:extension-port' },
      ports: [port2],
    }),
  );
  return {
    ui,
    send,
    /** 等待插件达到预期状态。 */
    async waitFor(method) {
      const signal = AbortSignal.timeout(5000);
      for (;;) {
        const error = calls.find((m) => m.method === 'host.reportError');
        if (error) throw new Error(error.args.message);
        const i = calls.findIndex((m) => m.method === method);
        if (i !== -1) return calls.splice(i, 1)[0].args;
        try {
          await once(port1, 'message', { signal });
        } catch (error) {
          throw new Error(
            'Waiting for ' +
              method +
              ', received ' +
              calls.map((m) => m.method || m.type).join(', '),
            { cause: error },
          );
        }
      }
    },
  };
}
