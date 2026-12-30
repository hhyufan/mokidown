import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import { MessageChannel } from 'node:worker_threads';
import { createPluginClient, definePlugin, PluginError, SDK_VERSION, ui } from '@mokidown/sdk';
import { SDK_VERSION as hostVersion } from '../../shared/plugin-api.mjs';

// 显式控制每条消息抵达的时机，并像原生端口一样拒绝不可克隆的值。
/** 构造可收发消息的内存端口和出站记录。 */
function testPort() {
  const sent = [];
  return Object.assign(new EventTarget(), {
    sent,
    /** 接受 SDK 启用端口的请求。 */
    start() {},
    /** 记录端口关闭状态以核对资源回收。 */
    close() {
      this.closed = true;
    },
    /** 模拟消息通道发送，供用例检查发出的数据。 */
    postMessage(data) {
      sent.push(structuredClone(data));
    },
    /** 模拟宿主向 SDK 发送消息。 */
    receive(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    },
    /** 为指定请求构造关联的宿主回执。 */
    reply(request, value = true) {
      this.receive({ id: request.id, value });
    },
  });
}

/** 建立已连接的 SDK 实例与测试端口。 */
function setup(t, options) {
  const port = testPort();
  const sdk = createPluginClient(port, options);
  t.after(sdk.dispose);
  return { sdk, port, sent: port.sent };
}

/** 判断异步调用是否以指定错误码拒绝。 */
const hasCode = (code) => (error) => error instanceof PluginError && error.code === code;

test('并发请求按编号返回，忽略重复或迟到的响应，并保留新旧宿主的错误码', async (t) => {
  const { sdk, port, sent } = setup(t);
  assert.equal(sdk.sdkVersion, hostVersion);
  assert.equal(SDK_VERSION, hostVersion);
  const first = sdk.capabilities.has('ui.customEditors');
  const second = sdk.theme.get();
  const third = sdk.workspace.read('test.md');
  port.reply(sent[1], 'dark');
  port.reply(sent[1], 'light');
  port.receive({
    id: sent[2].id,
    error: 'PERMISSION_DENIED: workspace.read',
    code: 'PERMISSION_DENIED',
  });
  port.reply(sent[0], {});
  assert.equal(await first, false);
  assert.equal(await second, 'dark');
  await assert.rejects(third, hasCode('PERMISSION_DENIED'));
  const failed = sdk.context();
  port.receive({ id: sent.at(-1).id, error: { code: 'INVALID_SETTINGS', message: 'invalid' } });
  await assert.rejects(failed, hasCode('INVALID_SETTINGS'));
});

test('超时或结构化克隆失败后仍可继续请求', async (t) => {
  const { sdk, port, sent } = setup(t, { timeoutMs: 10 });
  await assert.rejects(
    sdk.rpc('bad', {
      /** 引入无法结构化克隆的函数以触发消息异常。 */
      fn() {},
    }),
    { name: 'DataCloneError' },
  );
  await assert.rejects(sdk.context(), hasCode('RPC_TIMEOUT'));
  const next = sdk.context();
  port.reply(sent[0], 'stale');
  port.reply(sent[1], 'fresh');
  assert.equal(await next, 'fresh');
});

test('首次注册超时先撤销迟到的命令，再发送排队的同名注册', async (t) => {
  const { sdk, port, sent } = setup(t, { timeoutMs: 10 });
  const first = sdk.commands.register('task.run', '旧命令', () => 'old');
  const next = sdk.commands.register('task.run', '新命令', () => 'new');
  await assert.rejects(first, hasCode('RPC_TIMEOUT'));
  port.reply(sent.at(-1));
  await next;
  assert.deepEqual(
    sent.map(({ method, args }) => [method, args.id, args.title]),
    [
      ['command.register', 'task.run', '旧命令'],
      ['command.unregister', 'task.run', undefined],
      ['command.register', 'task.run', '新命令'],
    ],
  );
  // 旧注册和撤销的回执晚于新注册，不应改变当前命令。
  port.reply(sent[0]);
  port.reply(sent[1]);
  port.receive({ type: 'command', id: 'task.run', requestId: 'run' });
  await nextTurn();
  assert.deepEqual(sent.at(-1), { type: 'command-result', requestId: 'run', value: 'new' });
});

test('替换或注销超时时恢复上一次注册的快照，忽略调用方随后修改的嵌套属性', async (t) => {
  const { sdk, port, sent } = setup(t, { timeoutMs: 10 });
  const view = { id: 'notes', kind: 'ui', extensions: ['note'] };
  const first = sdk.customEditors.register(view);
  view.extensions[0] = 'other';
  port.reply(sent[0]);
  const stop = await first;
  for (const attempt of [
    () => sdk.customEditors.register(view),
    () => sdk.customEditors.remove(view.id),
  ]) {
    await assert.rejects(attempt(), hasCode('RPC_TIMEOUT'));
    const restore = sent.at(-1);
    assert.equal(restore.method, 'customEditor.register');
    assert.deepEqual(restore.args, { id: 'notes', kind: 'ui', extensions: ['note'] });
    port.reply(restore);
  }
  stop();
  assert.equal(sent.at(-1).method, 'customEditor.unregister');
  port.reply(sent.at(-1));
});

test('恢复注册的请求也超时时只记录错误，保留原回调且不重复补发', async (t) => {
  const { sdk, port, sent } = setup(t, { timeoutMs: 10 });
  const log = t.mock.method(console, 'error', () => {});
  /** 用不同名称重复注册同一命令标识。 */
  const register = (label) => sdk.commands.register('task.run', label, () => label);
  const first = register('first');
  port.reply(sent[0]);
  await first;
  await assert.rejects(register('second'), hasCode('RPC_TIMEOUT'));
  // 后发的普通请求也超时后，恢复请求的定时器已经触发。
  await assert.rejects(sdk.context(), hasCode('RPC_TIMEOUT'));
  assert.deepEqual(
    sent.map(({ args }) => args.title),
    ['first', 'second', 'first', undefined],
  );
  assert.equal(log.mock.callCount(), 1);
  port.receive({ type: 'command', id: 'task.run', requestId: 'run' });
  await nextTurn();
  assert.equal(sent.at(-1).value, 'first');
});

test('重复订阅同一回调时，旧取消函数与旧通知不会影响新订阅', async (t) => {
  const { sdk, port } = setup(t);
  const seen = [];
  /** 记录收到的主题值以核对事件投递次数。 */
  const callback = (theme) => seen.push(theme);
  /** 将主题事件送入模拟消息端口。 */
  const notify = (payload) => port.receive({ type: 'event', name: 'themeChanged', payload });
  const stale = sdk.theme.onDidChange(callback);
  notify('dark');
  const latest = sdk.theme.onDidChange(callback);
  await nextTurn();
  assert.deepEqual(seen, []);
  stale();
  notify('light');
  await nextTurn();
  latest();
  latest();
  notify('dark');
  await nextTurn();
  assert.deepEqual(seen, ['light']);
});

test('命令抛出无法转换成字符串的对象时，宿主也能收到失败回执', async (t) => {
  const { sdk, port, sent } = setup(t);
  const ready = sdk.commands.register('test.fail', 'Fail', () => {
    throw Object.create(null);
  });
  port.reply(sent[0]);
  await ready;
  port.receive({ type: 'command', id: 'test.fail', requestId: 7 });
  await nextTurn();
  assert.deepEqual(sent.at(-1), {
    type: 'command-result',
    requestId: 7,
    error: 'Unknown plugin error',
  });
});

test('缺少回调的注册不替换现有命令，宿主拒绝注销后可重试', async (t) => {
  const { sdk, port, sent } = setup(t);
  const log = t.mock.method(console, 'error', () => {});
  const first = sdk.commands.register('test.retry', 'Retry', () => 'ready');
  port.reply(sent[0]);
  const stop = await first;
  await assert.rejects(sdk.commands.register('test.retry', 'Invalid'), TypeError);
  await assert.rejects(
    sdk.filePresentation.register({ id: 'test.files', extensions: ['md'] }),
    TypeError,
  );
  assert.equal(sent.length, 1);
  stop();
  stop();
  port.receive({ id: sent[1].id, error: 'busy' });
  await nextTurn();
  assert.equal(log.mock.callCount(), 1);
  port.receive({ type: 'command', id: 'test.retry', requestId: 'original' });
  await nextTurn();
  assert.equal(sent.at(-1).value, 'ready');
  stop();
  assert.equal(sent.at(-1).method, 'command.unregister');
  port.reply(sent.at(-1));
  await nextTurn();
  stop();
  assert.equal(sent.filter(({ method }) => method === 'command.unregister').length, 2);
});

test('同一命令的连续注册失败后回退到上一次成功注册，其他 ID 仍可并发', async (t) => {
  const { sdk, port, sent } = setup(t);
  /** 给重复的命令注册分配可区分的返回值。 */
  const register = (text) => sdk.commands.register('task.run', text, () => text);
  const first = register('first');
  port.reply(sent[0]);
  await first;
  const second = register('second');
  const third = register('third');
  const other = sdk.commands.register('task.stop', 'stop', () => {});
  assert.deepEqual(
    sent.map((msg) => msg.args.title),
    ['first', 'second', 'stop'],
  );
  port.reply(sent[2]);
  await other;
  port.receive({ id: sent[1].id, error: 'second failed' });
  await assert.rejects(second, /second failed/);
  assert.equal(sent[3].args.title, 'third');
  port.receive({ id: sent[3].id, error: 'third failed' });
  await assert.rejects(third, /third failed/);
  port.receive({ type: 'command', id: 'task.run', requestId: 'run' });
  await nextTurn();
  assert.deepEqual(sent.at(-1), { type: 'command-result', requestId: 'run', value: 'first' });
});

test('重用同一回调不会让过期的清理函数移除新命令、语言、视图或文件展示提供者', async (t) => {
  const { sdk, port, sent } = setup(t);
  const definition = { id: 'sample', extensions: ['abc'] };
  /** 提供返回空列表的扩展处理器以检查注册生命周期。 */
  const callback = () => [];
  for (const [type, register] of [
    ['command', () => sdk.commands.register('sample', 'Run', callback)],
    ['filePresentation', () => sdk.filePresentation.register(definition, callback)],
    ['customEditor', () => sdk.customEditors.register(definition)],
    ['language', () => sdk.languages.register(definition)],
  ]) {
    const first = register();
    port.reply(sent.at(-1));
    const releaseOld = await first;
    const replacement = register();
    const latest = sent.at(-1);
    releaseOld();
    port.reply(latest);
    const releaseNew = await replacement;
    await nextTurn();
    assert.equal(sent.at(-1), latest);
    releaseNew();
    releaseNew();
    await nextTurn();
    const removal = sent.at(-1);
    assert.equal(removal.method, type + '.unregister');
    assert.deepEqual(removal.args, { id: 'sample' });
    port.reply(removal);
    await nextTurn();
    assert.equal(sent.filter((msg) => msg.method === type + '.unregister').length, 1);
  }
});

test('文件展示首批回调可早于注册响应，命令异常和不可克隆结果均返回失败回执', async (t) => {
  const { sdk, port, sent } = setup(t);
  const provider = sdk.filePresentation.register({ id: 'docs', extensions: ['md'] }, ([item]) => {
    if (!item) throw 'empty';
    if (item.invalid) return () => {};
    return [{ hidden: item.header === 'draft' }];
  });
  for (const [requestId, args] of [
    [0, [{ header: 'draft' }]],
    [1, []],
    [2, [{ invalid: true }]],
  ]) {
    port.receive({ type: 'command', id: 'filePresentation:docs', requestId, args });
  }
  port.receive({ type: 'command', id: 'missing', requestId: 3 });
  await nextTurn();
  port.reply(sent[0]);
  await provider;
  /** 按请求编号查找 SDK 发送的回执。 */
  const result = (id) => sent.find((msg) => msg.requestId === id);
  assert.deepEqual(result(0).value, [{ hidden: true }]);
  assert.equal(result(1).error, 'empty');
  assert.ok(result(2).error);
  assert.match(result(3).error, /Unknown/);
});

test('停用阻止事件、排队注册及迟到的命令回执，清理按逆序执行且错误互不影响', async (t) => {
  const { sdk, port, sent } = setup(t);
  const log = [];
  const errors = [];
  t.mock.method(console, 'error', (_, error) => errors.push(error.message));
  sdk.onDispose(() => log.push('first'));
  sdk.onDispose(async () => {
    throw new Error('async');
  });
  sdk.onDispose(() => {
    throw new Error('sync');
  });
  sdk.onDispose(() => log.push('last'));
  const request = sdk.commands.register('test', 'test', async () => 'done');
  const queued = sdk.commands.register('test', 'other', () => {});
  sdk.theme.onDidChange(() => log.push('late event'));
  port.receive({ type: 'event', name: 'themeChanged', payload: 'light' });
  port.receive({ type: 'command', id: 'test', requestId: 'host' });
  sdk.dispose();
  sdk.dispose();
  sdk.onDispose(() => log.push('late cleanup'));
  for (const pending of [request, queued, sdk.context()]) {
    await assert.rejects(pending, hasCode('PLUGIN_STOPPED'));
  }
  await nextTurn();
  assert.equal(sent.length, 1);
  assert.equal(port.closed, true);
  assert.equal(getEventListeners(port, 'message').length, 0);
  assert.deepEqual(log, ['last', 'first', 'late cleanup']);
  assert.deepEqual(errors, ['sync', 'async']);
});

test('原生端口关闭时中止挂起的请求', { timeout: 2000 }, async (t) => {
  const { port1, port2 } = new MessageChannel();
  const sdk = createPluginClient(port1);
  t.after(() => {
    sdk.dispose();
    port2.close();
  });
  const request = sdk.context();
  await once(port2, 'message');
  port2.close();
  await assert.rejects(request, hasCode('PLUGIN_STOPPED'));
  assert.equal(sdk.signal.aborted, true);
});

test('分词规则保留正则信息，视图模型与两种消息形式均遵循 API 1 协议', async (t) => {
  const { sdk, port, sent } = setup(t);
  const language = sdk.languages.register({
    id: 'notes',
    extensions: ['note'],
    monarch: { tokenizer: { root: [[/hello/iu, 'keyword']] } },
  });
  assert.deepEqual(sent[0].args.monarch.tokenizer.root, [
    [{ __regex: 'hello', flags: 'iu' }, 'keyword'],
  ]);
  port.reply(sent[0]);
  await language;
  const view = { viewId: 'notes', documentId: 'document', payload: { updated: true } };
  const blocks = [ui.component('Button', { id: 'save', label: '保存' })];
  const calls = [
    sdk.customEditors.postMessage(view),
    sdk.customEditors.postMessage(view.viewId, view.documentId, view.payload),
    sdk.customEditors.setViewModel(view.viewId, view.documentId, { blocks }),
  ];
  assert.deepEqual(sent[1].args, view);
  assert.deepEqual(sent[2].args, view);
  assert.deepEqual(sent[3].args.viewModel.blocks, blocks);
  for (const msg of sent.slice(1)) port.reply(msg);
  await Promise.all(calls);
});

/** 模拟插件所在窗口及其消息通道。 */
function pluginWindow(t) {
  const host = { postMessage: t.mock.fn() };
  const frame = Object.assign(new EventTarget(), { parent: host });
  globalThis.window = frame;
  t.after(() => {
    delete globalThis.window;
  });
  /** 向插件运行时注入模拟宿主连接。 */
  const attach = (source, ...ports) =>
    frame.dispatchEvent(
      Object.assign(new Event('message'), {
        source,
        ports,
        data: { type: 'mokidown:extension-port' },
      }),
    );
  return { frame, host, attach };
}

test('只接受父窗口首次发送的端口，延迟完成的激活仍能释放资源', async (t) => {
  const { frame, host, attach } = pluginWindow(t);
  const port = testPort();
  const activation = Promise.withResolvers();
  const start = t.mock.fn(() => activation.promise);
  const cleanup = t.mock.fn();
  definePlugin(start);
  assert.deepEqual(host.postMessage.mock.calls[0].arguments, [
    { type: 'mokidown:extension-ready' },
    '*',
  ]);
  attach({}, port);
  attach(host);
  attach(host, port);
  attach(host, testPort());
  assert.equal(start.mock.callCount(), 1);
  frame.dispatchEvent(new Event('pagehide'));
  activation.resolve(cleanup);
  await nextTurn();
  assert.equal(cleanup.mock.callCount(), 1);
  assert.equal(port.closed, true);
});

test('激活失败即释放本地资源，宿主不必额外回执', async (t) => {
  const { frame, host, attach } = pluginWindow(t);
  const port = testPort();
  const cleanup = t.mock.fn();
  t.mock.method(console, 'error', () => {});
  definePlugin((sdk) => {
    sdk.onDispose(cleanup);
    throw 'startup failed';
  });
  attach(host, port);
  await nextTurn();
  assert.equal(port.sent[0].method, 'host.reportError');
  assert.equal(port.sent[0].args.message, 'startup failed');
  assert.equal(cleanup.mock.callCount(), 1);
  assert.equal(getEventListeners(frame, 'message').length, 0);
  assert.equal(getEventListeners(frame, 'pagehide').length, 0);
});

test('对象入口和命令只发送可克隆的数据，停用时按顺序释放资源', async (t) => {
  const { frame, host, attach } = pluginWindow(t);
  const port = testPort();
  const actions = [];
  definePlugin({
    /** 激活测试插件并登记生命周期事件。 */
    async activate(sdk) {
      sdk.onDispose(() => actions.push('cleanup'));
      return sdk.commands.register({
        id: 'test.run',
        title: 'Test',
        /** 执行用例注册的插件命令。 */
        run: (arg) => actions.push(arg),
      });
    },
    /** 记录插件停止时的清理行为。 */
    deactivate: () => actions.push('stop'),
  });
  attach(host, port);
  assert.deepEqual(port.sent[0].args, { id: 'test.run', title: 'Test' });
  port.reply(port.sent[0]);
  await nextTurn();
  port.receive({ type: 'command', id: 'test.run', args: 'run' });
  await nextTurn();
  frame.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(actions, ['run', 'cleanup', 'stop']);
});

test('原生视图接收首帧，异步渲染只提交各文档最新结果，注销后不再分派', async (t) => {
  const { sdk, port, sent } = setup(t);
  const slow = Promise.withResolvers();
  const action = t.mock.fn();
  const register = sdk.customEditors.registerView({
    id: 'test.view',
    extensions: ['abc'],
    /** 构造测试视图的渲染结果。 */
    async render({ content }) {
      if (content === 'old') await slow.promise;
      return { blocks: [{ type: 'quote', text: content ?? 'refresh' }] };
    },
    onAction: action,
  });
  /** 向插件窗口注入宿主消息以核对响应。 */
  const message = (documentId, payload) =>
    port.receive({
      type: 'event',
      name: 'customEditorMessage',
      payload: { viewId: 'test.view', documentId, payload },
    });
  message('a', { type: 'viewReady', content: 'old' });
  message('b', { type: 'viewReady', content: 'other' });
  await nextTurn();
  assert.equal(sent[1].args.documentId, 'b');
  port.reply(sent[1]);
  port.reply(sent[0]);
  const stop = await register;
  message('a', { type: 'viewReady', content: 'new' });
  message('a', { type: 'uiAction', documentId: 'wrong', actionId: 'copy' });
  await nextTurn();
  assert.equal(sent[2].args.viewModel.blocks[0].text, 'new');
  assert.equal(action.mock.calls[0].arguments[0].documentId, 'a');
  port.reply(sent[2]);
  slow.resolve();
  await nextTurn();
  assert.equal(sent.length, 3);
  const refresh = sdk.customEditors.refreshView('test.view', 'b');
  await nextTurn();
  assert.equal(sent[3].args.viewModel.blocks[0].text, 'refresh');
  port.reply(sent[3]);
  assert.equal(await refresh, true);
  stop();
  message('b', { type: 'uiAction', actionId: 'copy' });
  await nextTurn();
  port.reply(sent[4]);
  assert.equal(action.mock.callCount(), 1);
  assert.equal(await sdk.customEditors.refreshView('test.view', 'b'), false);
});

test('快捷编辑绑定原文档和校验值，空结果不写入', async (t) => {
  const { sdk, port, sent } = setup(t);
  const edits = [{ from: 0, to: 0, text: 'abc' }];
  const change = sdk.editor.editDocument('a', (doc) => {
    doc.checksum = 'changed';
    return edits;
  });
  port.reply(sent[0], { id: 'a', checksum: 'origin' });
  await nextTurn();
  assert.deepEqual(sent[1].args, { documentId: 'a', expectedChecksum: 'origin', edits });
  port.reply(sent[1], { documentId: 'a', checksum: 'new' });
  assert.equal((await change).checksum, 'new');
  const noop = sdk.editor.editDocument('b', () => []);
  port.reply(sent[2], { id: 'b', checksum: 'b' });
  assert.equal(await noop, null);
  assert.equal(sent.length, 3);
});

test('绘制工具只传宿主样式名称，保留原文并去除未使用的图例', () => {
  const marks = {
    todo: { color: ui.palette.amber, label: '待办' },
    done: { color: ui.palette.green, label: '完成' },
  };
  const result = ui.dye(
    [
      { text: 'a', kind: 'todo' },
      { text: '\n' },
      { text: 'b', kind: 'todo' },
      { text: '!', kind: 'constructor' },
    ],
    marks,
  );
  assert.equal(result.text, 'a\nb!');
  assert.equal(result.tokens[0].dye, 'amber');
  assert.deepEqual(result.legend, [marks.todo]);
  assert.deepEqual(ui.highlight('demo.key', 'teal', 'bold'), {
    token: 'demo.key',
    role: 'teal',
    fontStyle: 'bold',
  });
  assert.equal(ui.empty('没有条目').type, 'empty');
  assert.equal(ui.mask('过滤').src, '');
  assert.throws(() => ui.mask('  '));
  assert.equal(ui.markdown('# 示例').text, '# 示例');
});
test('宿主绘制和插槽调用通过当前 SDK 消息通道发送', async (t) => {
  const { port, sdk, sent } = setup(t);
  const slot = { position: 'editor.bottom', items: [ui.component('Text', { text: '完成' })] };
  const calls = [
    sdk.slots.set('test.tools', slot),
    sdk.slots.remove('test.tools'),
    sdk.markdown.analyze('# A'),
    sdk.markdown.languages(),
    sdk.theme.tokens(),
  ];
  assert.deepEqual(
    sent.map((req) => req.method),
    ['slots.set', 'slots.remove', 'markdown.analyze', 'markdown.languages', 'theme.tokens'],
  );
  sent.forEach((req) => port.reply(req));
  await Promise.all(calls);
});
