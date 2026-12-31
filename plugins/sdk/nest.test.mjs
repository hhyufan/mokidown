import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Module,
  Injectable,
  Controller,
  Inject,
  On,
  Command,
  PLUGIN_API,
  PLUGIN_SCOPE,
  nestPlugin,
  service,
} from './index.mjs';

/** 创建带独立取消信号的宿主客户端，便于并行检查不同激活的隔离性。 */
function client() {
  return { signal: new AbortController().signal };
}

/** 在原生 JS 测试中按 TypeScript 生成的参数序号注册注入令牌。 */
function inject(target, ...tokens) {
  tokens.forEach((token, index) => Inject(token)(target, undefined, index));
}

test('模块隔离实例、共享菱形依赖，按依赖顺序启动异步工厂并桥接组合服务', async () => {
  const created = [];
  const published = Symbol('published');
  const previous = service('legacy', ({ api }) => api);
  class Store {
    /** 保存本次激活的模块作用域，测试同一服务不会跨实例复用。 */
    constructor(scope) {
      this.scope = scope;
      created.push(this);
    }
  }
  Injectable()(Store);
  inject(Store, PLUGIN_SCOPE);
  class Shared {}
  Module({
    providers: [
      {
        provide: published,
        inject: [Store, previous, 'suffix'],
        /** 将三种来源的依赖组合起来，核对注入顺序。 */
        useFactory: async (store, api, suffix) => ({ store, api, suffix }),
      },
      Store,
      previous,
      { provide: 'suffix', useValue: '字' },
    ],
    exports: [published],
  })(Shared);
  class Left {}
  class Right {}
  for (const type of [Left, Right]) Module({ imports: [Shared], exports: [published] })(type);
  class Reporter {
    /** 记录控制器收到的依赖以对照宿主客户端。 */
    constructor(data, api) {
      this.data = data;
      this.api = api;
    }
    /** 将依赖交给测试宿主并模拟控制器注册一项资源。 */
    features() {
      return [
        () => {
          this.api.data = this.data;
          return () => {
            delete this.api.data;
          };
        },
      ];
    }
  }
  Controller()(Reporter);
  inject(Reporter, published, PLUGIN_API);
  class Root {}
  Module({ imports: [Left, Right], controllers: [Reporter] })(Root);
  const entry = nestPlugin(Root),
    a = client(),
    b = client();
  const [closeA, closeB] = await Promise.all([entry.activate(a), entry.activate(b)]);
  assert.equal(created.length, 2);
  assert.equal(a.data.store.scope.api, a);
  assert.equal(b.data.api, b);
  assert.equal(b.data.suffix, '字');
  assert.notEqual(a.data.store, b.data.store);
  closeA();
  assert.equal(a.data, undefined);
  assert.ok(b.data);
  closeB();
});

test('模块拒绝私有依赖、重复绑定、循环导入、循环注入和缺失注入键', async () => {
  class Private {}
  Module({ providers: [{ provide: 'hidden', useValue: 42 }] })(Private);
  class A {}
  class B {}
  Module({ imports: [B] })(A);
  Module({ imports: [A] })(B);
  class Missing {
    /** 用未声明令牌的必填参数验证错误信息。 */
    constructor(dep) {
      this.dep = dep;
    }
  }
  Injectable()(Missing);
  for (const [options, reason] of [
    [
      { imports: [Private], providers: [{ provide: 'a', inject: ['hidden'], useFactory: String }] },
      /Missing provider: hidden/,
    ],
    [{ providers: [Missing, Missing] }, /Duplicate provider/],
    [{ providers: [Missing] }, /Missing @Inject/],
    [{ exports: ['hidden'] }, /Unknown export/],
    [{ imports: [A] }, /Circular module/],
    [
      {
        providers: [
          { provide: 'a', inject: ['b'], useFactory: String },
          { provide: 'b', inject: ['a'], useFactory: String },
        ],
      },
      /a -> b -> a/,
    ],
  ]) {
    class Root {}
    Module(options)(Root);
    await assert.rejects(nestPlugin(Root).activate(client()), reason);
  }
});

test('控制器命令与事件绑定实例，激活回滚和重复停用只逆序清理一次', async () => {
  const log = [];
  class Resource {
    /** 记录依赖初始化时机。 */
    onModuleInit() {
      log.push('init');
    }
    /** 最后销毁控制器所依赖的资源。 */
    onModuleDestroy() {
      log.push('resource');
    }
  }
  Injectable()(Resource);
  class Actions {
    /** 验证 useClass 绑定令牌的构造注入。 */
    constructor(resource) {
      this.resource = resource;
    }
    /** 检查装饰器保留实例和命令载荷。 */
    handle(payload) {
      assert.ok(this.resource instanceof Resource);
      log.push(payload);
    }
    /** 记录控制器销毁顺序。 */
    onModuleDestroy() {
      log.push('controller');
    }
  }
  Controller()(Actions);
  inject(Actions, 'resource');
  for (const register of [Command('demo', '示例'), On('didSave')])
    register(
      Actions.prototype,
      'handle',
      Object.getOwnPropertyDescriptor(Actions.prototype, 'handle'),
    );
  class Root {}
  Module({ providers: [{ provide: 'resource', useClass: Resource }], controllers: [Actions] })(
    Root,
  );
  const api = {
    ...client(),
    commands: {
      /** 模拟命令注册时立即收到调用。 */
      register({ run }) {
        run('command');
        return () => log.push('remove command');
      },
    },
    /** 事件回调在订阅期间模拟收到保存通知。 */
    on(event, run) {
      run(event);
      return () => log.push('remove event');
    },
  };
  const stop = await nestPlugin(Root).activate(api);
  stop();
  stop();
  assert.deepEqual(log, [
    'init',
    'command',
    'didSave',
    'remove event',
    'remove command',
    'controller',
    'resource',
  ]);
  log.length = 0;
  class Fail {}
  Module({
    imports: [Root],
    features: [
      () => {
        throw Error('rollback');
      },
    ],
  })(Fail);
  await assert.rejects(nestPlugin(Fail).activate(api), /rollback/);
  assert.deepEqual(log, [
    'init',
    'command',
    'didSave',
    'remove event',
    'remove command',
    'controller',
    'resource',
  ]);
});

test('工厂等待期间停用会回收延迟完成的实例，不再初始化控制器', async () => {
  const abort = new AbortController();
  const log = [];
  class Root {}
  Module({
    providers: [
      {
        provide: 'source',
        /** 在工厂返回实例前模拟宿主中止激活。 */
        useFactory: async () => {
          abort.abort();
          return {
            /** 记录中止后仍然执行的资源清理。 */
            onModuleDestroy: () => log.push('dispose'),
          };
        },
      },
    ],
    features: [
      () => {
        log.push('unexpected');
      },
    ],
  })(Root);
  await assert.rejects(nestPlugin(Root).activate({ signal: abort.signal }), /abort/i);
  assert.deepEqual(log, ['dispose']);
});
