// plugins/sdk/ui-schema.json
var ui_schema_default = {
  components: [
    "EditorDrawer",
    "MessageList",
    "MessageBubble",
    "Typewriter",
    "DiffBlock",
    "MessageComposer",
    "Alert",
    "AppMark",
    "AutoComplete",
    "Button",
    "Checkbox",
    "ColorPicker",
    "ColorPickerPanel",
    "ColoredOptionDropdown",
    "Compact",
    "Dropdown",
    "DyeText",
    "Empty",
    "FloatingSurface",
    "Image",
    "Input",
    "InputNumber",
    "JsonCodeEditor",
    "Modal",
    "NoteMarkColor",
    "Paragraph",
    "Password",
    "PluginBadge",
    "Popover",
    "PreviewGroup",
    "ScrollArea",
    "SearchHighlight",
    "Segmented",
    "SegmentedSwitch",
    "Select",
    "Slider",
    "Space",
    "StepSlider",
    "Switch",
    "Tag",
    "TaskRing",
    "TaskStatusIndicator",
    "Text",
    "TextArea",
    "Tooltip",
    "Tree"
  ],
  props: [
    "role",
    "speed",
    "id",
    "label",
    "text",
    "title",
    "description",
    "placeholder",
    "value",
    "checked",
    "disabled",
    "loading",
    "danger",
    "tone",
    "variant",
    "size",
    "wrap",
    "vertical",
    "min",
    "max",
    "step",
    "icon",
    "src",
    "maxHeight",
    "axis",
    "color",
    "query",
    "stage",
    "options",
    "nodes"
  ],
  blocks: {
    component: {
      fields: ["type", "component", "id", "props", "children"],
      children: ["children"]
    },
    markdown: { fields: ["type", "text", "linkActionId"], children: [] },
    heading: { fields: ["type", "level", "text", "align", "badge"], children: [] },
    header: { fields: ["type", "title", "tags", "controls"], children: ["controls"] },
    alert: { fields: ["type", "tone", "message"], children: [] },
    quote: { fields: ["type", "text", "multiline"], children: [] },
    section: {
      fields: ["type", "title", "badge", "extra", "children"],
      children: ["extra", "children"]
    },
    codeBlock: {
      fields: ["type", "id", "title", "text", "language", "copyable", "tokens"],
      children: []
    },
    inlineCodes: { fields: ["type", "items"], children: [] },
    tagList: { fields: ["type", "items"], children: [] },
    filterBar: { fields: ["type", "id", "selected", "options"], children: [] },
    select: { fields: ["type", "id", "label", "value", "options"], children: [] },
    button: { fields: ["type", "id", "label", "variant", "icon", "payload"], children: [] },
    input: { fields: ["type", "id", "label", "value", "placeholder", "rows"], children: [] },
    textarea: {
      fields: ["type", "id", "label", "value", "placeholder", "rows"],
      children: []
    },
    imageGallery: {
      fields: [
        "type",
        "id",
        "items",
        "emptyText",
        "captionPlaceholder",
        "ratingActionId",
        "captionActionId",
        "tagAddActionId",
        "tagRemoveActionId",
        "deleteActionId",
        "dropActionId"
      ],
      children: []
    },
    empty: {
      fields: ["type", "title", "description", "art", "actions"],
      children: ["actions"]
    }
  }
};

// plugins/sdk/drawing.mjs
var palette = Object.freeze(
  Object.fromEntries(
    [
      "black",
      "white",
      "red",
      "crimson",
      "coral",
      "tomato",
      "amber",
      "orange",
      "gold",
      "yellow",
      "lime",
      "green",
      "emerald",
      "teal",
      "cyan",
      "aqua",
      "sky",
      "blue",
      "royalblue",
      "navy",
      "indigo",
      "purple",
      "violet",
      "magenta",
      "fuchsia",
      "pink",
      "hotpink",
      "rose",
      "brown",
      "gray",
      "grey",
      "silver"
    ].map((name) => [name, name])
  )
);
function highlight(token, role, fontStyle) {
  return { token, role, ...fontStyle && { fontStyle } };
}
function dye(parts, marks) {
  const used = /* @__PURE__ */ new Set();
  const tokens = parts.map(({ text, kind }) => {
    const mark = kind && Object.hasOwn(marks, kind) && marks[kind];
    if (!text || !mark || typeof mark.color !== "string" || !mark.color) return { text };
    used.add(kind);
    return { text, dye: mark.color };
  });
  const legend = Object.entries(marks).filter(([key]) => used.has(key)).map(([, mark]) => mark);
  return { text: tokens.map(({ text }) => text).join(""), tokens, legend };
}
function empty(description, { title, art, actions } = {}) {
  return { type: "empty", description, title, art, actions };
}
function mask(label2, source) {
  if (typeof label2 !== "string" || !label2.trim()) throw new TypeError("Missing mask label");
  return { src: "", redactedLabel: label2, redactedColorSource: source };
}

// plugins/sdk/views.mjs
function createCustomEditors({ rpc, registrations, on: on2, signal }) {
  const setViewModel = (viewId, documentId, viewModel) => rpc("customEditor.setViewModel", { viewId, documentId, viewModel });
  on2("customEditorMessage", (message) => {
    const { viewId, documentId, payload } = message ?? {};
    if (typeof viewId !== "string" || !documentId) return;
    const view2 = registrations.view(viewId);
    if (payload?.type === "viewReady" && typeof payload.content === "string")
      return view2?.refresh(documentId, payload.content);
    if (payload?.type === "uiAction" && typeof payload.actionId === "string")
      return view2?.onAction?.({ ...payload, documentId });
  });
  async function registerView({ render, onAction, ...definition }) {
    if (typeof render !== "function" || onAction != null && typeof onAction !== "function")
      throw new TypeError("Invalid view handlers");
    const pending = /* @__PURE__ */ new Map();
    const view2 = {
      onAction,
      /** 仅回写同一文档最后一次渲染结果。 */
      async refresh(documentId, content) {
        const token = {};
        pending.set(documentId, token);
        try {
          const model = await render({ documentId, content });
          if (model == null || signal.aborted || pending.get(documentId) !== token || registrations.view(definition.id) !== view2)
            return false;
          return setViewModel(definition.id, documentId, model);
        } finally {
          if (pending.get(documentId) === token) pending.delete(documentId);
        }
      }
    };
    return registrations.register("customEditor", { ...definition, kind: "ui" }, view2);
  }
  return {
    registerView,
    /** 按文档触发视图重绘。 */
    async refreshView(viewId, documentId) {
      return registrations.view(viewId)?.refresh(documentId) ?? false;
    },
    /** 向宿主注册自定义编辑器。 */
    register: (definition) => registrations.register("customEditor", definition),
    /** 按视图标识注销编辑器。 */
    remove: (id) => registrations.remove("customEditor", id),
    setViewModel,
    /** 将消息发送给指定编辑器。 */
    postMessage: (viewId, documentId, payload) => {
      const args = viewId && typeof viewId === "object" ? viewId : { viewId, documentId, payload };
      return rpc("customEditor.postMessage", args);
    },
    /** 订阅编辑器返回的交互消息。 */
    onDidReceiveMessage: (callback) => on2("customEditorMessage", callback)
  };
}

// plugins/sdk/runtime.mjs
var PluginError = class extends Error {
  /** 保留宿主提供的错误码。未指定时使用通用的 PLUGIN_ERROR，便于区分插件错误和运行时异常。 */
  constructor(message, code = "PLUGIN_ERROR") {
    super(message);
    this.name = "PluginError";
    this.code = code;
  }
};
function errorMessage(reason) {
  try {
    return String(reason?.message ?? reason ?? "") || "Unknown plugin error";
  } catch {
    return "Unknown plugin error";
  }
}
var stopped = () => new PluginError("Plugin stopped", "PLUGIN_STOPPED");
var report = (error) => console.error("[MokiDown plugin]", error);
function createRegistrations(rpc, signal) {
  const owners = /* @__PURE__ */ new Map();
  const changes = /* @__PURE__ */ new Map();
  signal.addEventListener(
    "abort",
    () => {
      owners.clear();
      changes.clear();
    },
    { once: true }
  );
  function submit(type, id, entry) {
    return entry ? rpc(type + ".register", entry.definition) : rpc(type + ".unregister", { id });
  }
  function change(type, id, next, token) {
    const key = type + ":" + id;
    const run = async () => {
      if (signal.aborted) throw stopped();
      const previous = owners.get(key);
      if (token && previous?.token !== token) return false;
      if (next) owners.set(key, next);
      else owners.delete(key);
      try {
        return await submit(type, id, next);
      } catch (error) {
        if (signal.aborted) throw error;
        if (previous) owners.set(key, previous);
        else owners.delete(key);
        if (error?.code === "RPC_TIMEOUT" && (previous || next)) {
          void submit(type, id, previous).catch((failure) => {
            if (!signal.aborted) report(failure);
          });
        }
        throw error;
      }
    };
    const pending = changes.get(key);
    const task = pending ? pending.then(run, run) : run();
    changes.set(key, task);
    const release = () => {
      if (changes.get(key) === task) changes.delete(key);
    };
    task.then(release, release);
    return task;
  }
  return {
    /** 登记资源并提供撤销操作。 */
    async register(type, definition, callback) {
      if (signal.aborted) throw stopped();
      if ((type === "command" || type === "filePresentation" || type === "inlineCompletion") && typeof callback !== "function") {
        throw new TypeError("A callback is required for " + type);
      }
      const snapshot = structuredClone(definition);
      const { id } = snapshot;
      const token = {};
      await change(type, id, { definition: snapshot, callback, token });
      let released = false;
      return () => {
        if (released || signal.aborted) return;
        released = true;
        void change(type, id, null, token).catch((error) => {
          released = false;
          if (!signal.aborted) report(error);
        });
      };
    },
    /** 移除指定类型的注册项。 */
    remove: (type, id) => change(type, id),
    /** 查找当前生效的自定义视图。 */
    view(id) {
      return owners.get("customEditor:" + id)?.callback;
    },
    /** 查找当前生效的命令。 */
    command(id) {
      const key = id.startsWith("filePresentation:") || id.startsWith("inlineCompletion:") ? id : "command:" + id;
      return owners.get(key)?.callback;
    }
  };
}
function connect(port, timeoutMs) {
  const controller = new AbortController();
  const { signal } = controller;
  let nextId = 0;
  const pending = /* @__PURE__ */ new Map();
  const listeners = /* @__PURE__ */ new Map();
  const cleanup = [];
  const registrations = createRegistrations(rpc, signal);
  function rpc(method, args = {}) {
    if (signal.aborted) return Promise.reject(stopped());
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new PluginError("Plugin request timed out: " + method, "RPC_TIMEOUT"));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        port.postMessage({ id, method, args });
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }
  const suggestions = /* @__PURE__ */ new Map();
  signal.addEventListener(
    "abort",
    () => {
      for (const task of suggestions.values()) task.abort();
      suggestions.clear();
    },
    { once: true }
  );
  async function runCommand({ id, args, requestId }) {
    const callback = typeof id === "string" && registrations.command(id);
    try {
      if (!callback) throw new PluginError("Unknown plugin command");
      const inline = id.startsWith("inlineCompletion:") && requestId != null;
      if (inline) suggestions.set(requestId, new AbortController());
      const value = await callback(
        inline ? { ...args, signal: suggestions.get(requestId).signal } : args
      );
      if (requestId != null && !signal.aborted) {
        port.postMessage({ type: "command-result", requestId, value });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (requestId == null) report(error);
      else port.postMessage({ type: "command-result", requestId, error: errorMessage(error) });
    } finally {
      suggestions.delete(requestId);
    }
  }
  function handle({ data }) {
    if (signal.aborted || !data) return;
    if (data.type === "command-cancel") {
      suggestions.get(data.requestId)?.abort();
      suggestions.delete(data.requestId);
      return;
    }
    if (data.type === "command") {
      void runCommand(data).catch(report);
      return;
    }
    if (data.type === "event") {
      const callbacks = listeners.get(data.name);
      callbacks?.forEach((token, callback) => {
        Promise.resolve().then(() => {
          if (!signal.aborted && callbacks.get(callback) === token) return callback(data.payload);
        }).catch(report);
      });
      return;
    }
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    clearTimeout(request.timer);
    if (data.error != null) {
      request.reject(new PluginError(errorMessage(data.error), data.code || data.error.code));
    } else request.resolve(data.value);
  }
  function on2(name, callback) {
    if (signal.aborted) return () => {
    };
    if (!listeners.has(name)) listeners.set(name, /* @__PURE__ */ new Map());
    const callbacks = listeners.get(name);
    const token = {};
    callbacks.set(callback, token);
    return () => {
      if (callbacks.get(callback) !== token) return;
      callbacks.delete(callback);
      if (!callbacks.size) listeners.delete(name);
    };
  }
  function runCleanup(callback) {
    try {
      Promise.resolve(callback()).catch(report);
    } catch (error) {
      report(error);
    }
  }
  function onDispose(callback) {
    if (signal.aborted) runCleanup(callback);
    else cleanup.push(callback);
    return callback;
  }
  function dispose() {
    if (signal.aborted) return;
    controller.abort();
    port.removeEventListener("message", handle);
    port.removeEventListener("close", dispose);
    port.close();
    for (const { timer, reject } of pending.values()) {
      clearTimeout(timer);
      reject(stopped());
    }
    pending.clear();
    for (const callbacks of listeners.values()) callbacks.clear();
    listeners.clear();
    while (cleanup.length) runCleanup(cleanup.pop());
  }
  port.addEventListener("message", handle);
  port.addEventListener("close", dispose);
  port.start();
  return { rpc, registrations, on: on2, onDispose, signal, dispose };
}

// plugins/sdk/composition.mjs
function plugin(...features) {
  return {
    kind: "mokidown.plugin",
    /** 在激活时为扩展建立独立作用域。 */
    async activate(api) {
      const services = /* @__PURE__ */ new Map();
      const cleanups = [];
      const { signal } = api;
      let stopped2 = false;
      function cleanup(fn) {
        try {
          Promise.resolve(fn()).catch((error) => console.error("[plugin cleanup]", error));
        } catch (error) {
          console.error("[plugin cleanup]", error);
        }
      }
      function stop() {
        if (stopped2) return;
        stopped2 = true;
        signal.removeEventListener("abort", stop);
        while (cleanups.length) cleanup(cleanups.pop());
        services.clear();
      }
      const scope = {
        api,
        signal,
        /** 从当前作用域读取依赖。 */
        get(token) {
          if (!services.has(token)) throw new Error("Service not ready: " + token.name);
          return services.get(token);
        },
        /** 登记随作用域销毁的清理操作。 */
        onDispose(fn) {
          if (typeof fn !== "function") throw new TypeError("Expected a cleanup function");
          if (stopped2) cleanup(fn);
          else cleanups.push(fn);
        }
      };
      signal.addEventListener("abort", stop, { once: true });
      try {
        for (const feature of features.flat(Infinity)) {
          signal.throwIfAborted();
          if (typeof feature === "function") {
            const release = await feature(scope);
            if (typeof release === "function") scope.onDispose(release);
          } else if (feature?.kind === "service") {
            if (services.has(feature)) throw new Error("Duplicate service: " + feature.name);
            const value = await feature.create(scope);
            signal.throwIfAborted();
            services.set(feature, value);
          } else {
            throw new TypeError("Invalid plugin feature");
          }
        }
        return stop;
      } catch (error) {
        stop();
        throw error;
      }
    }
  };
}
function service(name, create) {
  return Object.freeze({ kind: "service", name, create });
}
function command(id, title, run) {
  return (scope) => scope.api.commands.register({
    id,
    title,
    /** 将命令参数传给当前作用域的处理函数。 */
    run: (args) => run(scope, args)
  });
}
function on(event, handler2) {
  return (scope) => scope.api.on(event, (payload) => handler2(scope, payload));
}
function view({ render, actions = {}, ...definition }) {
  return (scope) => scope.api.customEditors.registerView({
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
    }
  });
}

// plugins/sdk/nest.mjs
var modules = /* @__PURE__ */ new WeakMap();
var injectable = /* @__PURE__ */ new WeakSet();
var controllers = /* @__PURE__ */ new WeakSet();
var parameters = /* @__PURE__ */ new WeakMap();
var handlers = /* @__PURE__ */ new WeakMap();
var PLUGIN_API = Symbol("PLUGIN_API");
var PLUGIN_SCOPE = Symbol("PLUGIN_SCOPE");
function Module(metadata) {
  return (target) => {
    modules.set(target, metadata);
  };
}
function Injectable() {
  return (target) => {
    injectable.add(target);
  };
}
function Controller() {
  return (target) => {
    controllers.add(target);
  };
}
function Inject(token) {
  return (target, key, index) => {
    if (key !== void 0 || typeof target !== "function" || token == null)
      throw new TypeError("@Inject requires a constructor parameter and a token");
    if (!parameters.has(target)) parameters.set(target, /* @__PURE__ */ new Map());
    parameters.get(target).set(index, token);
  };
}
function handler(register) {
  return (prototype, key, descriptor) => {
    if (typeof descriptor?.value !== "function" || typeof prototype === "function")
      throw new TypeError("Expected a controller instance method");
    if (!handlers.has(prototype)) handlers.set(prototype, []);
    handlers.get(prototype).push((instance) => register(instance[key].bind(instance)));
  };
}
function Command(id, title) {
  return handler((run) => command(id, title, (_scope, args) => run(args)));
}
function On(event) {
  return handler((run) => on(event, (_scope, payload) => run(payload)));
}
function label(token) {
  return token?.name || String(token);
}
function moduleGraph(root) {
  const ready = /* @__PURE__ */ new Map();
  const visiting = /* @__PURE__ */ new Set();
  function visit(type) {
    if (ready.has(type)) return ready.get(type);
    if (visiting.has(type)) throw new Error("Circular module import: " + label(type));
    const meta = modules.get(type);
    if (!meta) throw new Error("Missing @Module: " + label(type));
    visiting.add(type);
    const bindings = /* @__PURE__ */ new Map();
    const local = [];
    const exports = /* @__PURE__ */ new Map();
    function add(token, binding) {
      if (token == null || token === PLUGIN_API || token === PLUGIN_SCOPE)
        throw new TypeError("Invalid provider: " + label(token));
      if (bindings.has(token) && bindings.get(token) !== binding)
        throw new Error("Duplicate provider: " + label(token));
      bindings.set(token, binding);
    }
    for (const dependency of meta.imports ?? [])
      for (const [token, binding] of visit(dependency).exports) add(token, binding);
    for (const provider of meta.providers ?? []) {
      const token = typeof provider === "function" || provider?.kind === "service" ? provider : provider?.provide;
      const binding = { token, provider, bindings };
      add(token, binding);
      local.push(binding);
    }
    for (const token of meta.exports ?? []) {
      if (!bindings.has(token)) throw new Error("Unknown export: " + label(token));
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
function nestPlugin(root) {
  return plugin(async (scope) => {
    const graph = moduleGraph(root);
    const pending = [];
    const instances = /* @__PURE__ */ new Map();
    const contexts = /* @__PURE__ */ new Map();
    function context(bindings) {
      if (!contexts.has(bindings))
        contexts.set(bindings, {
          ...scope,
          /** 只读取已经构造完成的可见实例。 */
          get(token) {
            const binding = bindings.get(token);
            if (!instances.has(binding)) throw new Error("Service not ready: " + label(token));
            return instances.get(binding);
          }
        });
      return contexts.get(bindings);
    }
    async function dependencies(tokens, bindings) {
      const args = [];
      for (const token of tokens) {
        scope.signal.throwIfAborted();
        if (token === PLUGIN_API) args.push(scope.api);
        else if (token === PLUGIN_SCOPE) args.push(context(bindings));
        else {
          const binding = bindings.get(token);
          if (!binding) throw new Error("Missing provider: " + label(token));
          args.push(await provide(binding));
        }
      }
      scope.signal.throwIfAborted();
      return args;
    }
    async function construct(type, bindings, controller = false) {
      if (!(controller ? controllers : injectable).has(type))
        throw new Error(
          "Missing " + (controller ? "@Controller" : "@Injectable") + ": " + label(type)
        );
      const params = parameters.get(type) ?? /* @__PURE__ */ new Map();
      const tokens = [];
      for (let i = 0; i < Math.max(type.length, params.size); i++) {
        if (!params.has(i)) throw new Error("Missing @Inject: " + label(type) + "[" + i + "]");
        tokens.push(params.get(i));
      }
      const args = await dependencies(tokens, bindings);
      return new type(...args);
    }
    async function initialize(instance) {
      if (typeof instance?.onModuleDestroy === "function")
        scope.onDispose(() => instance.onModuleDestroy());
      scope.signal.throwIfAborted();
      await instance?.onModuleInit?.();
      scope.signal.throwIfAborted();
    }
    async function provide(binding) {
      if (instances.has(binding)) return instances.get(binding);
      if (pending.includes(binding))
        throw new Error(
          "Circular dependency: " + [...pending, binding].map((item) => label(item.token)).join(" -> ")
        );
      pending.push(binding);
      const { provider, bindings } = binding;
      let instance;
      if (typeof provider === "function") instance = await construct(provider, bindings);
      else if (provider.kind === "service") instance = await provider.create(context(bindings));
      else if (Object.hasOwn(provider, "useValue")) instance = provider.useValue;
      else if (provider.useClass) instance = await construct(provider.useClass, bindings);
      else if (typeof provider.useFactory === "function")
        instance = await provider.useFactory(
          ...await dependencies(provider.inject ?? [], bindings)
        );
      else throw new TypeError("Invalid provider: " + label(binding.token));
      await initialize(instance);
      instances.set(binding, instance);
      pending.pop();
      return instance;
    }
    async function mount(features, bindings) {
      for (const setup of features.flat(Infinity)) {
        scope.signal.throwIfAborted();
        const dispose = await setup(context(bindings));
        if (typeof dispose === "function") scope.onDispose(dispose);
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
          bindings
        );
        if (instance.features) await mount(instance.features(), bindings);
      }
    }
  });
}

// plugins/sdk/express.mjs
function route(stack, type, id, handler2) {
  const chain = [...stack, handler2];
  return (scope, payload) => {
    const context = { ...scope, type, id, payload };
    let current = -1;
    async function dispatch(index) {
      scope.signal.throwIfAborted();
      if (index <= current) throw new Error("next() called more than once");
      current = index;
      if (index === chain.length) return;
      return chain[index](context, () => dispatch(index + 1));
    }
    return dispatch(0);
  };
}
function expressPlugin() {
  const stack = [];
  const features = [];
  const app = {
    ...plugin(features),
    /** 只拦截此后声明的命令和事件。 */
    use(middleware) {
      if (typeof middleware !== "function") throw new TypeError("Expected middleware");
      stack.push(middleware);
      return app;
    },
    /** 挂载作用域服务、初始化函数或视图，按声明顺序执行。 */
    mount(...items) {
      features.push(...items);
      return app;
    },
    /** 将命令参数传递给中间件并把最终返回值交还宿主。 */
    command(id, title, handler2) {
      return app.mount(command(id, title, route(stack, "command", id, handler2)));
    },
    /** 订阅事件，每条消息都有独立载荷和 next 调用状态。 */
    on(event, handler2) {
      return app.mount(on(event, route(stack, "event", event, handler2)));
    }
  };
  return app;
}

// plugins/sdk/index.mjs
var SDK_VERSION = "2.6.0";
var ui = Object.freeze({
  dye,
  empty,
  highlight,
  mask,
  palette,
  /** 交给当前编辑器的 Markdown 解析和渲染管线。 */
  markdown: (text, options = {}) => ({
    type: "markdown",
    text,
    linkActionId: options.linkActionId
  }),
  components: Object.freeze(ui_schema_default.components),
  /** 校验组件名并构建宿主可渲染节点。 */
  component(component, props = {}, children) {
    if (!ui.components.includes(component))
      throw new TypeError("Unknown UI component: " + component);
    const { id, ...values } = props;
    return { type: "component", component, id, props: values, children };
  }
});
function serializeLanguagePayload(value) {
  if (value instanceof RegExp) return { __regex: value.source, flags: value.flags };
  if (Array.isArray(value)) return value.map(serializeLanguagePayload);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = serializeLanguagePayload(v);
    return out;
  }
  return value;
}
function createPluginClient(port, { timeoutMs = 35e3 } = {}) {
  let nextNetworkTask = 0;
  const { rpc, registrations, signal, on: on2, onDispose, dispose } = connect(port, timeoutMs);
  const capabilities = async () => (await rpc("context")).capabilities || [];
  return {
    apiVersion: 1,
    sdkVersion: SDK_VERSION,
    ui,
    rpc,
    signal,
    on: on2,
    onDispose,
    dispose,
    /** 请求当前插件的宿主上下文。 */
    context: () => rpc("context"),
    capabilities: {
      get: capabilities,
      /** 判断宿主是否提供指定能力。 */
      has: async (name) => (await capabilities()).includes(name)
    },
    settings: {
      /** 获取宿主公开偏好，排除工作区路径、快捷键文件和密钥。 */
      get: () => rpc("settings.get"),
      /** 获取所选补全源以及触发和上下文限制。 */
      getInlineCompletion: () => rpc("settings.getInlineCompletion"),
      /** 文件与面板变更使用同一事件。 */
      onDidChangeInlineCompletion: (callback) => on2("inlineSettingsChanged", callback)
    },
    inlineCompletion: {
      /** 注册两种编辑器共用的补全函数，返回注销函数。 */
      register: ({ id, title }, callback) => registrations.register("inlineCompletion", { id, title }, callback)
    },
    configuration: {
      /** 读取当前插件配置。 */
      get: () => rpc("configuration.get"),
      /** 将局部配置变更提交给宿主。 */
      update: (patch) => rpc("configuration.update", { patch }),
      /** 订阅配置更新。 */
      onDidChange: (callback) => on2("configurationChanged", callback)
    },
    markdown: {
      /** 让宿主解析插件提供的正文，返回语法树、大纲、折叠区间和围栏。 */
      analyze: (text) => rpc("markdown.analyze", { text }),
      /** 查询预览高亮器当前识别的语言与别名。 */
      languages: () => rpc("markdown.languages")
    },
    theme: {
      /** 获取宿主明暗主题。 */
      get: () => rpc("theme.get"),
      /** 获取当前宿主的公共视觉变量快照。 */
      tokens: () => rpc("theme.tokens"),
      /** 订阅主题切换事件。 */
      onDidChange: (callback) => on2("themeChanged", callback)
    },
    notifications: {
      /** 在宿主显示带选项的消息。 */
      show: (message, options = {}) => rpc("notifications.show", { ...options, message })
    },
    storage: {
      /** 按键读取插件存储值。 */
      get: (key) => rpc("storage.get", { key }),
      /** 保存当前插件的键值。 */
      set: (key, value) => rpc("storage.set", { key, value }),
      /** 列出当前插件的存储键。 */
      keys: () => rpc("storage.keys"),
      /** 删除指定的存储项。 */
      delete: (key) => rpc("storage.delete", { key })
    },
    workspace: {
      /** 列出授权目录下的文件。 */
      list: (path = "") => rpc("fs.list", { path }),
      /** 读取工作区文件。 */
      read: (path) => rpc("fs.read", { path }),
      /** 读取授权目录内最近确认的文件移动，供同步插件延续文档身份。 */
      moves: () => rpc("fs.moves"),
      /** 核对源文件摘要，再移动到尚未占用的目标路径。 */
      move: (path, destination, expectedHash) => rpc("fs.move", { path, destination, expectedHash }),
      /** 带上预期文件摘要提交写入。 */
      write: (path, content, expectedHash = null) => rpc("fs.write", { path, content, expectedHash }),
      /** 按预期摘要删除工作区文件。 */
      delete: (path, expectedHash) => rpc("fs.delete", { path, expectedHash })
    },
    net: {
      /** 通过宿主发起授权服务请求。 */
      async request(path, { signal: abort, ...options } = {}) {
        if (!abort) return rpc("net.request", { path, ...options });
        abort.throwIfAborted();
        const task = ++nextNetworkTask;
        const cancel = () => void rpc("net.cancel", { task }).catch(() => {
        });
        abort.addEventListener("abort", cancel, { once: true });
        try {
          const result = await rpc("net.request", { path, ...options, task });
          abort.throwIfAborted();
          return result;
        } finally {
          abort.removeEventListener("abort", cancel);
        }
      }
    },
    commands: {
      /** 统一命令描述与回调的注册入口。 */
      register(id, title, callback) {
        if (id && typeof id === "object") {
          const { id: commandId, title: label2, run } = id;
          return registrations.register("command", { id: commandId, title: label2 }, run);
        }
        return registrations.register("command", { id, title }, callback);
      }
    },
    slots: {
      /** 新建或替换同标识的宿主控件组。 */
      set: (id, slot) => rpc("slots.set", { ...slot, id }),
      /** 从原位置移除当前插件的控件组。 */
      remove: (id) => rpc("slots.remove", { id })
    },
    statusBar: {
      /** 添加或替换状态栏项目。 */
      set: (id, item) => rpc("statusBar.addItem", { id, ...item }),
      /** 按标识撤下状态栏项目。 */
      remove: (id) => rpc("statusBar.remove", { id })
    },
    fileIcons: {
      /** 登记文件类型图标。 */
      set: (id, item) => rpc("fileIcon.add", { id, ...item }),
      /** 移除指定图标映射。 */
      remove: (id) => rpc("fileIcon.remove", { id })
    },
    fileBadges: {
      /** 登记文件徽标。 */
      set: (id, item) => rpc("fileBadge.add", { id, ...item }),
      /** 按标识移除文件徽标。 */
      remove: (id) => rpc("fileBadge.remove", { id })
    },
    filePresentation: {
      /** 为指定扩展名注册文件展示回调。 */
      register: ({ id, extensions }, callback) => registrations.register("filePresentation", { id, extensions }, callback),
      /** 请求宿主刷新文件展示。 */
      refresh: (id) => rpc("filePresentation.refresh", { id })
    },
    tasks: {
      /** 向任务列表提交进度。 */
      set: (id, task) => rpc("task.add", { id, ...task }),
      /** 移除已登记的任务。 */
      remove: (id) => rpc("task.remove", { id })
    },
    versions: {
      /** 为文件提供可浏览的版本来源。 */
      set: (source) => rpc("versions.set", source),
      /** 按文件路径移除版本来源。 */
      remove: (path) => rpc("versions.remove", { path }),
      /** 订阅版本选择事件。 */
      onDidSelect: (callback) => on2("versionSelected", callback),
      /** 响应宿主的版本刷新请求。 */
      onDidRequestRefresh: (callback) => on2("versionRefresh", callback)
    },
    editor: {
      /** 读取当前活动文档快照。 */
      getActiveDocument: () => rpc("editor.getActiveDocument"),
      /** 按标签标识读取文档快照。 */
      getDocument: (documentId) => rpc("editor.getDocument", { documentId }),
      /** 列出已打开的文档。 */
      listDocuments: () => rpc("editor.listDocuments"),
      /** 激活指定的文档标签。 */
      focusDocument: (documentId) => rpc("editor.focusDocument", { documentId }),
      /** 读取编辑器当前选区。 */
      getSelection: (documentId) => rpc("editor.getSelection", { documentId }),
      /** 请求编辑器定位到指定选区。 */
      setSelection: (documentId, expectedChecksum, from, to = from) => rpc("editor.setSelection", { documentId, expectedChecksum, from, to }),
      /** 在对比标签中展示差异。 */
      showDiff: (options) => rpc("editor.showDiff", options),
      /** 打开文件的版本记录。 */
      showVersions: (options) => rpc("editor.showVersions", options),
      /** 从磁盘重新加载文档。 */
      reloadDocument: (documentId) => rpc("editor.reloadDocument", { documentId }),
      /** 基于最新快照构建编辑并提交。 */
      async editDocument(documentId, buildEdits) {
        const doc = await rpc("editor.getDocument", { documentId });
        if (!doc) return null;
        const expectedChecksum = doc.checksum;
        const edits = await buildEdits(doc);
        if (edits == null || Array.isArray(edits) && !edits.length) return null;
        if (!Array.isArray(edits)) throw new TypeError("Expected an array of text edits");
        return rpc("editor.applyEdits", { documentId, expectedChecksum, edits });
      },
      /** 携带原始校验值批量应用编辑。 */
      applyEdits: (documentId, expectedChecksum, edits) => rpc("editor.applyEdits", { documentId, expectedChecksum, edits }),
      /** 按文档位置解析并读取图片。 */
      readImageAsset: (documentId, src) => rpc("editor.readImageAsset", { documentId, src }),
      /** 调用宿主的图片选择器。 */
      pickImages: (options = {}) => rpc("editor.pickImages", options),
      /** 订阅文档保存完成事件。 */
      onDidSave: (callback) => on2("didSave", callback),
      /** 订阅打开文档列表的变化。 */
      onDidChangeDocuments: (callback) => on2("documentsChanged", callback),
      /** 订阅正文变更事件。 */
      onDidChangeContent: (callback) => on2("documentContentChanged", callback)
    },
    languages: {
      /** 序列化并注册语言定义。 */
      register: async (definition) => registrations.register("language", serializeLanguagePayload(definition)),
      /** 按标识注销语言。 */
      remove: (id) => registrations.remove("language", id)
    },
    customEditors: createCustomEditors({ rpc, registrations, on: on2, signal }),
    clipboard: {
      /** 将文本交给宿主写入剪贴板。 */
      writeText: (text) => rpc("clipboard.writeText", { text })
    },
    styles: {
      /** 向 Markdown 渲染区添加样式。 */
      setMarkdown: (id, css) => rpc("styles.set", { id, target: "markdown", css }),
      /** 移除已登记的样式。 */
      remove: (id) => rpc("styles.remove", { id })
    }
  };
}
function definePlugin(definition) {
  const { activate, deactivate } = typeof definition === "function" ? { activate: definition } : definition;
  if (typeof activate !== "function" || deactivate != null && typeof deactivate !== "function")
    throw new TypeError("Invalid plugin lifecycle");
  const host = window.parent;
  let client;
  function stop() {
    window.removeEventListener("message", attach);
    window.removeEventListener("pagehide", stop);
    client?.dispose();
  }
  async function attach(event) {
    if (event.source !== host || event.data?.type !== "mokidown:extension-port" || !event.ports?.[0])
      return;
    window.removeEventListener("message", attach);
    client = createPluginClient(event.ports[0]);
    client.signal.addEventListener("abort", () => window.removeEventListener("pagehide", stop), {
      once: true
    });
    try {
      if (deactivate) client.onDispose(deactivate);
      const cleanup = await activate(client);
      if (typeof cleanup === "function") client.onDispose(cleanup);
    } catch (error) {
      if (client.signal.aborted) return;
      console.error("[MokiDown plugin activation]", error);
      void client.rpc("host.reportError", { message: errorMessage(error) }).catch(() => {
      });
      stop();
    }
  }
  window.addEventListener("message", attach);
  window.addEventListener("pagehide", stop, { once: true });
  host.postMessage({ type: "mokidown:extension-ready" }, "*");
}

// plugins/sdk/jsx-runtime.mjs
var Fragment = Symbol("MokiDown.Fragment");
function jsx(tag, props = {}) {
  if (typeof tag === "function") return tag(props);
  const { children, ...values } = props;
  const nodes = [children].flat(Infinity).filter((item) => item != null && typeof item !== "boolean");
  const isText = (item) => typeof item === "string" || typeof item === "number";
  const toNode = (item) => isText(item) ? ui.component("Text", { text: String(item) }) : item;
  if (tag === Fragment) return nodes.map(toNode);
  const name = tag[0].toUpperCase() + tag.slice(1);
  if (nodes.length && nodes.every(isText) && !["EditorDrawer", "MessageList", "Space", "Compact", "FloatingSurface", "ScrollArea"].includes(
    name
  )) {
    const prop = [
      "Text",
      "Paragraph",
      "Tag",
      "Alert",
      "DyeText",
      "MessageBubble",
      "DiffBlock",
      "Typewriter"
    ].includes(name) ? "text" : "label";
    values[prop] ??= nodes.join("");
    return ui.component(name, values);
  }
  return ui.component(name, values, nodes.length ? nodes.map(toNode) : void 0);
}
export {
  Command,
  Controller,
  Fragment,
  Inject,
  Injectable,
  Module,
  On,
  PLUGIN_API,
  PLUGIN_SCOPE,
  PluginError,
  SDK_VERSION,
  command,
  createPluginClient,
  definePlugin,
  expressPlugin,
  jsx,
  jsx as jsxs,
  nestPlugin,
  on,
  plugin,
  service,
  ui,
  view
};
