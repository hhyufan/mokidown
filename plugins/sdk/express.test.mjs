import assert from 'node:assert/strict';
import test from 'node:test';
import { expressPlugin, service } from './index.mjs';

/** 用真实命令和事件注册协议启动一个独立的插件实例。 */
async function start(app) {
  const handlers = new Map();
  /** 记录本次激活的处理器，停用时删除对应的绑定。 */
  function register(id, run) {
    handlers.set(id, run);
    return () => handlers.delete(id);
  }
  const stop = await app.activate({
    signal: new AbortController().signal,
    commands: {
      /** 将注册的命令放入当前实例的路由表。 */
      register: ({ id, run }) => register(id, run),
    },
    on: register,
  });
  return { handlers, stop };
}

test('中间件按注册顺序执行，支持提前退出、独立并发载荷与实例清理', async () => {
  const state = service('state', () => []);
  const app = expressPlugin()
    .mount(state)
    .command('list', '查看', ({ get }) => get(state))
    .use(async ({ payload, get, type }, next) => {
      if (payload === 'skip') return null;
      get(state).push([type, payload]);
      return await next();
    })
    .command('read', '读取', async ({ payload }) => payload)
    .on('didSave', ({ payload }) => payload.name);
  const a = await start(app),
    b = await start(app);
  const read = a.handlers.get('read');
  assert.deepEqual(await Promise.all([read(1), read(2), read('skip')]), [1, 2, null]);
  assert.equal(await a.handlers.get('didSave')({ name: 'demo' }), 'demo');
  assert.deepEqual(await a.handlers.get('list')(), [
    ['command', 1],
    ['command', 2],
    ['event', { name: 'demo' }],
  ]);
  assert.deepEqual(await b.handlers.get('list')(), []);
  a.stop();
  assert.equal(a.handlers.size, 0);
  assert.equal(b.handlers.size, 3);
  b.stop();
});

test('重复 next 不会触发第二次写入，下游异常能传递给外层', async () => {
  let writes = 0;
  const app = expressPlugin()
    .use(async (_, next) => {
      await next();
      return next();
    })
    .command('write', '保存', () => ++writes)
    .command('error', '异常', () => {
      throw Error('save failed');
    });
  const { handlers, stop } = await start(app);
  await assert.rejects(handlers.get('write')(), /next\(\) called more than once/);
  assert.equal(writes, 1);
  await assert.rejects(handlers.get('error')(), /save failed/);
  stop();
});
