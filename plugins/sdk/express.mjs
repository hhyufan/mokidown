import { command, on, plugin } from './composition.mjs';

/** 每次命令或事件独立调度中间件。调用方可提前返回，也可等待下游结果并转化。 */
function route(stack, type, id, handler) {
  const chain = [...stack, handler];
  return (scope, payload) => {
    const context = { ...scope, type, id, payload };
    let current = -1;
    /** 每个中间件只能向下转交一次，防止重复执行写入等副作用。 */
    async function dispatch(index) {
      scope.signal.throwIfAborted();
      if (index <= current) throw new Error('next() called more than once');
      current = index;
      if (index === chain.length) return;
      return chain[index](context, () => dispatch(index + 1));
    }
    return dispatch(0);
  };
}

/** 创建 Express 风格的命令和事件路由，视图、服务和清理复用插件作用域。 */
export function expressPlugin() {
  const stack = [];
  const features = [];
  const app = {
    ...plugin(features),
    /** 只拦截此后声明的命令和事件。 */
    use(middleware) {
      if (typeof middleware !== 'function') throw new TypeError('Expected middleware');
      stack.push(middleware);
      return app;
    },
    /** 挂载作用域服务、初始化函数或视图，按声明顺序执行。 */
    mount(...items) {
      features.push(...items);
      return app;
    },
    /** 将命令参数传递给中间件并把最终返回值交还宿主。 */
    command(id, title, handler) {
      return app.mount(command(id, title, route(stack, 'command', id, handler)));
    },
    /** 订阅事件，每条消息都有独立载荷和 next 调用状态。 */
    on(event, handler) {
      return app.mount(on(event, route(stack, 'event', event, handler)));
    },
  };
  return app;
}
