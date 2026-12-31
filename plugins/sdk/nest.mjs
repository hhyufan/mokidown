import { command, on, plugin } from './composition.mjs';

// 装饰器仅记录声明，模块实例、服务以及订阅均在每次 activate 时独立创建。
const modules = new WeakMap();
const injectable = new WeakSet();
const controllers = new WeakSet();
const parameters = new WeakMap();
const handlers = new WeakMap();

export const PLUGIN_API = Symbol('PLUGIN_API');
export const PLUGIN_SCOPE = Symbol('PLUGIN_SCOPE');

/** 声明模块的依赖、私有服务、公开令牌和控制器，不在导入时启动插件。 */
export function Module(metadata) {
  return (target) => {
    modules.set(target, metadata);
  };
}

/** 标记由当前插件激活作用域构造的服务类。 */
export function Injectable() {
  return (target) => {
    injectable.add(target);
  };
}

/** 标记负责命令、宿主事件和可选视图的控制器。 */
export function Controller() {
  return (target) => {
    controllers.add(target);
  };
}

/** 记录构造参数的实际令牌，不依赖运行时类型反射或类名。 */
export function Inject(token) {
  return (target, key, index) => {
    if (key !== undefined || typeof target !== 'function' || token == null)
      throw new TypeError('@Inject requires a constructor parameter and a token');
    if (!parameters.has(target)) parameters.set(target, new Map());
    parameters.get(target).set(index, token);
  };
}

/** 将方法绑定延迟到控制器实例创建完成后，避免不同插件实例共享 this。 */
function handler(register) {
  return (prototype, key, descriptor) => {
    if (typeof descriptor?.value !== 'function' || typeof prototype === 'function')
      throw new TypeError('Expected a controller instance method');
    if (!handlers.has(prototype)) handlers.set(prototype, []);
    handlers.get(prototype).push((instance) => register(instance[key].bind(instance)));
  };
}

/** 将实例方法注册为命令，参数为宿主传来的命令载荷。 */
export function Command(id, title) {
  return handler((run) => command(id, title, (_scope, args) => run(args)));
}

/** 将实例方法订阅到宿主事件，订阅随插件停用自动释放。 */
export function On(event) {
  return handler((run) => on(event, (_scope, payload) => run(payload)));
}

/** 诊断信息使用可读名称，容器始终以令牌本身作为键。 */
function label(token) {
  return token?.name || String(token);
}

/** 展开模块导入并验证可见性，同一个被多个模块导入的服务只创建一次。 */
function moduleGraph(root) {
  const ready = new Map();
  const visiting = new Set();
  /** 只将依赖模块显式导出的令牌带入当前模块。 */
  function visit(type) {
    if (ready.has(type)) return ready.get(type);
    if (visiting.has(type)) throw new Error('Circular module import: ' + label(type));
    const meta = modules.get(type);
    if (!meta) throw new Error('Missing @Module: ' + label(type));
    visiting.add(type);
    const bindings = new Map();
    const local = [];
    const exports = new Map();
    /** 拒绝重复定义，允许菱形导入引用同一个导出。 */
    function add(token, binding) {
      if (token == null || token === PLUGIN_API || token === PLUGIN_SCOPE)
        throw new TypeError('Invalid provider: ' + label(token));
      if (bindings.has(token) && bindings.get(token) !== binding)
        throw new Error('Duplicate provider: ' + label(token));
      bindings.set(token, binding);
    }
    for (const dependency of meta.imports ?? [])
      for (const [token, binding] of visit(dependency).exports) add(token, binding);
    for (const provider of meta.providers ?? []) {
      const token =
        typeof provider === 'function' || provider?.kind === 'service'
          ? provider
          : provider?.provide;
      const binding = { token, provider, bindings };
      add(token, binding);
      local.push(binding);
    }
    for (const token of meta.exports ?? []) {
      if (!bindings.has(token)) throw new Error('Unknown export: ' + label(token));
      exports.set(token, bindings.get(token));
    }
    visiting.delete(type);
    const record = { meta, bindings, local, exports };
    ready.set(type, record);
    return record;
  }
  visit(root);
  return ready.values();
}

/** 将模块图装配到既有插件作用域，依赖优先创建，异常或停用时逆序释放。 */
export function nestPlugin(root) {
  return plugin(async (scope) => {
    const graph = moduleGraph(root);
    const pending = [];
    const instances = new Map();
    const contexts = new Map();
    /** 旧版 service、view 等组合函数只能看到当前模块及其导入的服务。 */
    function context(bindings) {
      if (!contexts.has(bindings))
        contexts.set(bindings, {
          ...scope,
          /** 只读取已经构造完成的可见实例。 */
          get(token) {
            const binding = bindings.get(token);
            if (!instances.has(binding)) throw new Error('Service not ready: ' + label(token));
            return instances.get(binding);
          },
        });
      return contexts.get(bindings);
    }
    /** 顺序解析明确声明的依赖，重复引用复用同一实例，循环依赖报告完整路径。 */
    async function dependencies(tokens, bindings) {
      const args = [];
      for (const token of tokens) {
        scope.signal.throwIfAborted();
        if (token === PLUGIN_API) args.push(scope.api);
        else if (token === PLUGIN_SCOPE) args.push(context(bindings));
        else {
          const binding = bindings.get(token);
          if (!binding) throw new Error('Missing provider: ' + label(token));
          args.push(await provide(binding));
        }
      }
      scope.signal.throwIfAborted();
      return args;
    }
    /** 以构造参数序号注入，拒绝缺少显式注入键的参数。 */
    async function construct(type, bindings, controller = false) {
      if (!(controller ? controllers : injectable).has(type))
        throw new Error(
          'Missing ' + (controller ? '@Controller' : '@Injectable') + ': ' + label(type),
        );
      const params = parameters.get(type) ?? new Map();
      const tokens = [];
      for (let i = 0; i < Math.max(type.length, params.size); i++) {
        if (!params.has(i)) throw new Error('Missing @Inject: ' + label(type) + '[' + i + ']');
        tokens.push(params.get(i));
      }
      const args = await dependencies(tokens, bindings);
      return new type(...args);
    }
    /** 先登记销毁钩子再执行初始化，保证初始化失败和异步中止时也能释放资源。 */
    async function initialize(instance) {
      if (typeof instance?.onModuleDestroy === 'function')
        scope.onDispose(() => instance.onModuleDestroy());
      scope.signal.throwIfAborted();
      await instance?.onModuleInit?.();
      scope.signal.throwIfAborted();
    }
    /** 按提供者的声明方式构造服务，保留原有 service 工厂的作用域和清理协议。 */
    async function provide(binding) {
      if (instances.has(binding)) return instances.get(binding);
      if (pending.includes(binding))
        throw new Error(
          'Circular dependency: ' +
            [...pending, binding].map((item) => label(item.token)).join(' -> '),
        );
      pending.push(binding);
      const { provider, bindings } = binding;
      let instance;
      if (typeof provider === 'function') instance = await construct(provider, bindings);
      else if (provider.kind === 'service') instance = await provider.create(context(bindings));
      else if (Object.hasOwn(provider, 'useValue')) instance = provider.useValue;
      else if (provider.useClass) instance = await construct(provider.useClass, bindings);
      else if (typeof provider.useFactory === 'function')
        instance = await provider.useFactory(
          ...(await dependencies(provider.inject ?? [], bindings)),
        );
      else throw new TypeError('Invalid provider: ' + label(binding.token));
      await initialize(instance);
      instances.set(binding, instance);
      pending.pop();
      return instance;
    }
    /** 将原有命令、订阅和 TSX 视图的卸载函数纳入同一资源栈。 */
    async function mount(features, bindings) {
      for (const setup of features.flat(Infinity)) {
        scope.signal.throwIfAborted();
        const dispose = await setup(context(bindings));
        if (typeof dispose === 'function') scope.onDispose(dispose);
        scope.signal.throwIfAborted();
      }
    }
    for (const { meta, bindings, local } of graph) {
      for (const binding of local) await provide(binding);
      await mount(meta.features ?? [], bindings);
      for (const type of meta.controllers ?? []) {
        const instance = await construct(type, bindings, true);
        await initialize(instance);
        const methods = handlers.get(type.prototype) ?? [];
        await mount(
          methods.map((register) => register(instance)),
          bindings,
        );
        if (instance.features) await mount(instance.features(), bindings);
      }
    }
  });
}
