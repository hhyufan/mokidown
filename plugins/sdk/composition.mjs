/** 组合描述本身没有副作用，每次挂载都创建独立服务和资源栈。 */
export function plugin(...features) {
  return {
    kind: 'mokidown.plugin',
    /** 在激活时为扩展建立独立作用域。 */
    async activate(api) {
      const services = new Map();
      const cleanups = [];
      const { signal } = api;
      let stopped = false;
      /** 释放扩展登记的资源。 */
      function cleanup(fn) {
        try {
          Promise.resolve(fn()).catch((error) => console.error('[plugin cleanup]', error));
        } catch (error) {
          console.error('[plugin cleanup]', error);
        }
      }
      /** 取消中止监听并停止重复清理。 */
      function stop() {
        if (stopped) return;
        stopped = true;
        signal.removeEventListener('abort', stop);
        while (cleanups.length) cleanup(cleanups.pop());
        services.clear();
      }
      const scope = {
        api,
        signal,
        /** 从当前作用域读取依赖。 */
        get(token) {
          if (!services.has(token)) throw new Error('Service not ready: ' + token.name);
          return services.get(token);
        },
        /** 登记随作用域销毁的清理操作。 */
        onDispose(fn) {
          if (typeof fn !== 'function') throw new TypeError('Expected a cleanup function');
          if (stopped) cleanup(fn);
          else cleanups.push(fn);
        },
      };
      signal.addEventListener('abort', stop, { once: true });
      try {
        for (const feature of features.flat(Infinity)) {
          signal.throwIfAborted();
          if (typeof feature === 'function') {
            const release = await feature(scope);
            if (typeof release === 'function') scope.onDispose(release);
          } else if (feature?.kind === 'service') {
            if (services.has(feature)) throw new Error('Duplicate service: ' + feature.name);
            const value = await feature.create(scope);
            signal.throwIfAborted();
            services.set(feature, value);
          } else {
            throw new TypeError('Invalid plugin feature');
          }
        }
        return stop;
      } catch (error) {
        stop();
        throw error;
      }
    },
  };
}

/** 服务对象本身就是键，独立模块使用相同名称也不会互相覆盖。 */
export function service(name, create) {
  return Object.freeze({ kind: 'service', name, create });
}

/** 调用时才传入当前插件的上下文，模块不需要捕获全局客户端。 */
export function command(id, title, run) {
  return (scope) =>
    scope.api.commands.register({
      id,
      title,
      /** 将命令参数传给当前作用域的处理函数。 */
      run: (args) => run(scope, args),
    });
}

/** 订阅由当前作用域释放。 */
export function on(event, handler) {
  return (scope) => scope.api.on(event, (payload) => handler(scope, payload));
}

/** 视图可返回完整模型、单个控件或控件数组。操作表只在插件端执行。 */
export function view({ render, actions = {}, ...definition }) {
  return (scope) =>
    scope.api.customEditors.registerView({
      ...definition,
      /** 等待视图结果并交给宿主显示。 */
      async render(input) {
        const result = await render(scope, input);
        if (result == null || Array.isArray(result.blocks)) return result;
        return { blocks: Array.isArray(result) ? result : [result] };
      },
      /** 仅分派已登记的视图操作。 */
      onAction(action) {
        if (Object.hasOwn(actions, action.actionId)) return actions[action.actionId](scope, action);
      },
    });
}
