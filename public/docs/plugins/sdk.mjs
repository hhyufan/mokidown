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
    async refreshView(viewId, documentId) {
      return registrations.view(viewId)?.refresh(documentId) ?? false;
    },
    register: (definition) => registrations.register("customEditor", definition),
    remove: (id) => registrations.remove("customEditor", id),
    setViewModel,
    postMessage: (viewId, documentId, payload) => {
      const args = viewId && typeof viewId === "object" ? viewId : { viewId, documentId, payload };
      return rpc("customEditor.postMessage", args);
    },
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
    async register(type, definition, callback) {
      if (signal.aborted) throw stopped();
      if ((type === "command" || type === "filePresentation") && typeof callback !== "function") {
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
    remove: (type, id) => change(type, id),
    view(id) {
      return owners.get("customEditor:" + id)?.callback;
    },
    command(id) {
      const key = id.startsWith("filePresentation:") ? id : "command:" + id;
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
  async function runCommand({ id, args, requestId }) {
    const callback = typeof id === "string" && registrations.command(id);
    try {
      if (!callback) throw new PluginError("Unknown plugin command");
      const value = await callback(args);
      if (requestId != null && !signal.aborted) {
        port.postMessage({ type: "command-result", requestId, value });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (requestId == null) report(error);
      else port.postMessage({ type: "command-result", requestId, error: errorMessage(error) });
    }
  }
  function handle({ data }) {
    if (signal.aborted || !data) return;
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
        get(token) {
          if (!services.has(token)) throw new Error("Service not ready: " + token.name);
          return services.get(token);
        },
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
  return (scope) => scope.api.commands.register({ id, title, run: (args) => run(scope, args) });
}
function on(event, handler) {
  return (scope) => scope.api.on(event, (payload) => handler(scope, payload));
}
function view({ render, actions = {}, ...definition }) {
  return (scope) => scope.api.customEditors.registerView({
    ...definition,
    async render(input) {
      const result = await render(scope, input);
      if (result == null || Array.isArray(result.blocks)) return result;
      return { blocks: Array.isArray(result) ? result : [result] };
    },
    onAction(action) {
      if (Object.hasOwn(actions, action.actionId)) return actions[action.actionId](scope, action);
    }
  });
}

// plugins/sdk/index.mjs
var SDK_VERSION = "2.0.0";
var ui = Object.freeze({
  components: Object.freeze([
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
  ]),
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
    context: () => rpc("context"),
    capabilities: {
      get: capabilities,
      has: async (name) => (await capabilities()).includes(name)
    },
    configuration: {
      get: () => rpc("configuration.get"),
      update: (patch) => rpc("configuration.update", { patch }),
      onDidChange: (callback) => on2("configurationChanged", callback)
    },
    theme: { get: () => rpc("theme.get"), onDidChange: (callback) => on2("themeChanged", callback) },
    notifications: {
      show: (message, options = {}) => rpc("notifications.show", { ...options, message })
    },
    storage: {
      get: (key) => rpc("storage.get", { key }),
      set: (key, value) => rpc("storage.set", { key, value }),
      keys: () => rpc("storage.keys"),
      delete: (key) => rpc("storage.delete", { key })
    },
    workspace: {
      list: (path = "") => rpc("fs.list", { path }),
      read: (path) => rpc("fs.read", { path }),
      write: (path, content, expectedHash = null) => rpc("fs.write", { path, content, expectedHash }),
      delete: (path, expectedHash) => rpc("fs.delete", { path, expectedHash })
    },
    net: { request: (path, options = {}) => rpc("net.request", { path, ...options }) },
    commands: {
      register(id, title, callback) {
        if (id && typeof id === "object") {
          const { id: commandId, title: label, run } = id;
          return registrations.register("command", { id: commandId, title: label }, run);
        }
        return registrations.register("command", { id, title }, callback);
      }
    },
    statusBar: {
      set: (id, item) => rpc("statusBar.addItem", { id, ...item }),
      remove: (id) => rpc("statusBar.remove", { id })
    },
    fileIcons: {
      set: (id, item) => rpc("fileIcon.add", { id, ...item }),
      remove: (id) => rpc("fileIcon.remove", { id })
    },
    fileBadges: {
      set: (id, item) => rpc("fileBadge.add", { id, ...item }),
      remove: (id) => rpc("fileBadge.remove", { id })
    },
    filePresentation: {
      register: ({ id, extensions }, callback) => registrations.register("filePresentation", { id, extensions }, callback),
      refresh: (id) => rpc("filePresentation.refresh", { id })
    },
    tasks: {
      set: (id, task) => rpc("task.add", { id, ...task }),
      remove: (id) => rpc("task.remove", { id })
    },
    versions: {
      set: (source) => rpc("versions.set", source),
      remove: (path) => rpc("versions.remove", { path }),
      onDidSelect: (callback) => on2("versionSelected", callback),
      onDidRequestRefresh: (callback) => on2("versionRefresh", callback)
    },
    editor: {
      getActiveDocument: () => rpc("editor.getActiveDocument"),
      getDocument: (documentId) => rpc("editor.getDocument", { documentId }),
      listDocuments: () => rpc("editor.listDocuments"),
      focusDocument: (documentId) => rpc("editor.focusDocument", { documentId }),
      getSelection: (documentId) => rpc("editor.getSelection", { documentId }),
      setSelection: (documentId, expectedChecksum, from, to = from) => rpc("editor.setSelection", { documentId, expectedChecksum, from, to }),
      showDiff: (options) => rpc("editor.showDiff", options),
      showVersions: (options) => rpc("editor.showVersions", options),
      reloadDocument: (documentId) => rpc("editor.reloadDocument", { documentId }),
      async editDocument(documentId, buildEdits) {
        const doc = await rpc("editor.getDocument", { documentId });
        if (!doc) return null;
        const expectedChecksum = doc.checksum;
        const edits = await buildEdits(doc);
        if (edits == null || Array.isArray(edits) && !edits.length) return null;
        if (!Array.isArray(edits)) throw new TypeError("Expected an array of text edits");
        return rpc("editor.applyEdits", { documentId, expectedChecksum, edits });
      },
      applyEdits: (documentId, expectedChecksum, edits) => rpc("editor.applyEdits", { documentId, expectedChecksum, edits }),
      readImageAsset: (documentId, src) => rpc("editor.readImageAsset", { documentId, src }),
      pickImages: (options = {}) => rpc("editor.pickImages", options),
      onDidSave: (callback) => on2("didSave", callback),
      onDidChangeDocuments: (callback) => on2("documentsChanged", callback),
      onDidChangeContent: (callback) => on2("documentContentChanged", callback)
    },
    languages: {
      register: async (definition) => registrations.register("language", serializeLanguagePayload(definition)),
      remove: (id) => registrations.remove("language", id)
    },
    customEditors: createCustomEditors({ rpc, registrations, on: on2, signal }),
    clipboard: { writeText: (text) => rpc("clipboard.writeText", { text }) },
    styles: {
      setMarkdown: (id, css) => rpc("styles.set", { id, target: "markdown", css }),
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
  if (nodes.length && nodes.every(isText) && !["Space", "Compact", "FloatingSurface"].includes(name)) {
    const prop = ["Text", "Paragraph", "Tag", "Alert"].includes(name) ? "text" : "label";
    values[prop] ??= nodes.join("");
    return ui.component(name, values);
  }
  return ui.component(name, values, nodes.length ? nodes.map(toNode) : void 0);
}
export {
  Fragment,
  PluginError,
  SDK_VERSION,
  command,
  createPluginClient,
  definePlugin,
  jsx,
  jsx as jsxs,
  on,
  plugin,
  service,
  ui,
  view
};
