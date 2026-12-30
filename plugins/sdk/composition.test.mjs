import test from 'node:test';
import assert from 'node:assert/strict';
import { plugin, service, command, on } from './index.mjs';
import { jsx, Fragment } from './jsx-runtime.mjs';

test('each activation owns its service instances, commands and events', async () => {
  const counter = service('counter', async () => ({ value: 0 }));
  const tools = [
    command('read', 'Count', ({ get }) => get(counter).value),
    on('didSave', ({ get }, { count }) => {
      get(counter).value += count;
    }),
  ];
  const entry = plugin(counter, [tools]);
  /** 启动组合插件并记录启动过程。 */
  async function start() {
    const controller = new AbortController();
    const actions = new Map();
    /** 注册第一组组合能力以验证清理顺序。 */
    const register = (id, run) => {
      actions.set(id, run);
      return () => actions.delete(id);
    };
    const stop = await entry.activate({
      signal: controller.signal,
      commands: {
        /** 注册后续能力以核对多个模块的生命周期。 */
        register: async ({ id, run }) => register(id, run),
      },
      on: register,
    });
    return { actions, stop, controller };
  }
  const a = await start();
  const b = await start();
  a.actions.get('didSave')({ count: 7 });
  assert.equal(a.actions.get('read')(), 7);
  assert.equal(b.actions.get('read')(), 0);
  a.controller.abort();
  assert.equal(a.actions.size, 0);
  assert.equal(b.actions.size, 2);
  b.stop();
  assert.equal(b.actions.size, 0);
});

test('failed startup rolls back resources in reverse order only once', async () => {
  const controller = new AbortController();
  const log = [];
  const db = service('db', ({ onDispose }) => onDispose(() => log.push('db')));
  const app = plugin(db, () => () => log.push('feature'), db);
  await assert.rejects(app.activate({ signal: controller.signal }), /Duplicate service/);
  controller.abort();
  assert.deepEqual(log, ['feature', 'db']);
});

test('an in-flight module cleans up even when stopped during activation', async () => {
  const controller = new AbortController();
  const log = [];
  const app = plugin(
    async () => {
      await Promise.resolve();
      controller.abort();
      return () => log.push('released');
    },
    () => log.push('never'),
  );
  await assert.rejects(app.activate({ signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(log, ['released']);
});

test('JSX flattens fragments, preserves zeroes and rejects unsupported tags', () => {
  const nodes = jsx(Fragment, {
    children: [false, null, 0, [jsx('button', { id: 'ok', children: 'Done' })]],
  });
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].props.text, '0');
  assert.equal(nodes[1].props.label, 'Done');
  assert.throws(() => jsx('script', {}), /Unknown UI component/);
});
