import { readCompletionPreferences, completionPreferences } from './inlineCompletion';
import useEditorStore from '@store/useEditorStore';
import { invoke } from '@tauri-apps/api/core';
import { parseJsonDocument } from '@utils/jsonDocument';
import { readFileContent, registerWebFile, writeFileContent } from '@utils/tauriApi';
import useConfigStore from '@store/useConfigStore';
import { getLocalSettingsSnapshot } from '@utils/settingsSnapshot';
import useExtensionStore from '@store/useExtensionStore';
import useLspStore, { validatePluginManifest } from '@store/useLspStore';
import { withFileOperation } from './localFileGuard';
import {
  isLocalSettingsFile,
  registerSettingsDocumentPath,
  settingsDocumentKind,
  settingsDocumentPathKey,
} from './settingsDocumentPaths';
import { applyLocalSettingsDocument, upgradeLocalSettingsDocument } from './localSettingsDocument';

const filenames = {
  imageHost: 'image-host.jsonc',
  languagePlugins: 'language-plugins.jsonc',
  servicePlugins: 'service-plugin-sources.jsonc',
  localSettings: 'local-settings.jsonc',
};
/** 生成对应设置的存储键。 */
const storageKey = (kind) => `mokidown-document:${kind}`;
/** 选择读取和保存设置的入口。 */
const endpoint = (value) =>
  /^https?:\/\//i.test(value || '') || /:[0-9]+(?:\/|$)/.test(value || '');
/** 将设置表示为可编辑文件。 */
const asFile = (value) => `${JSON.stringify(value, null, 2)}\n`;
let imageHostRule = null;
const pending = new Map();

/** 构造首次打开时的设置内容。 */
function initialContent(kind) {
  const config = useConfigStore.getState();
  switch (kind) {
    case 'imageHost': {
      const url = endpoint(config.imageDefaultDir) ? config.imageDefaultDir.trim() : '';
      if (config.imageUploadRule) {
        try {
          const rule = parseJsonDocument(config.imageUploadRule);
          if (!url) return rule?.url ? asFile({ ...rule, enabled: false }) : config.imageUploadRule;
          return rule?.url === url ? config.imageUploadRule : asFile({ ...rule, url });
        } catch {
          return config.imageUploadRule;
        }
      }
      return url
        ? asFile({
            url,
            method: 'POST',
            body: 'multipart',
            fileField: 'file',
            responsePath: 'data.url',
          })
        : '{\n  // "url": "https://example.com/upload",\n  // "headers": { "Authorization": "Bearer YOUR_TOKEN" }\n}\n';
    }
    case 'languagePlugins': {
      const { catalog, sources } = useLspStore.getState();
      return asFile({ sources, manifests: catalog });
    }
    case 'servicePlugins':
      return asFile({ catalogUrl: useExtensionStore.getState().catalogUrl });
    case 'localSettings':
      return asFile(getLocalSettingsSnapshot({ includeDeviceLocal: true }));
  }
}

/** 解析并校验设置文档，返回发布本次配置的回调。加载已有文件时可以直接执行。 */
function prepareDocumentUpdate(kind, content, { saving = false } = {}) {
  const config = parseJsonDocument(content);
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('settings.documents.invalidObject');
  switch (kind) {
    case 'localSettings':
      if (Object.hasOwn(config, 'inlineCompletion')) {
        try {
          readCompletionPreferences(config.inlineCompletion);
        } catch {
          throw new Error('settings.documents.invalidObject');
        }
      }
      return (path) => {
        if (!isLocalSettingsFile(path)) delete config.inlineCompletion;
        applyLocalSettingsDocument(path, config);
      };
    case 'imageHost':
      if (
        config.url != null &&
        (typeof config.url !== 'string' || (config.url.trim() && !endpoint(config.url.trim())))
      )
        throw new Error('settings.documents.invalidImageHost');
      return () => {
        imageHostRule = config.enabled !== false && config.url?.trim() ? config : null;
        const previous = useConfigStore.getState();
        if (previous.imageUploadRule || endpoint(previous.imageDefaultDir)) {
          useConfigStore.setState({
            imageUploadRule: '',
            ...(endpoint(previous.imageDefaultDir) ? { imageDefaultDir: '' } : {}),
          });
        }
      };
    case 'languagePlugins': {
      // 单个清单必须放进 manifests。拒绝多余的根键，避免拼错字段时把原列表当成空数组。
      const keys = Object.keys(config);
      const { sources = [], manifests = [] } = config;
      if (
        !keys.length ||
        keys.some((key) => key !== 'sources' && key !== 'manifests') ||
        !Array.isArray(sources) ||
        sources.some((url) => typeof url !== 'string' || !/^https?:\/\//i.test(url)) ||
        !Array.isArray(manifests)
      )
        throw new Error('settings.documents.invalidPluginSources');
      // 旧文件可能只有一个列表。保存时若省略已有数据的字段，重启后将无法从原文恢复，
      // 因此只允许用显式空数组清空它。
      if (saving) {
        const current = useLspStore.getState();
        if (
          (!Object.hasOwn(config, 'sources') && current.sources.length) ||
          (!Object.hasOwn(config, 'manifests') && current.catalog.length)
        )
          throw new Error('settings.documents.invalidPluginSources');
      }
      let catalog;
      try {
        catalog = manifests.map(validatePluginManifest);
      } catch {
        throw new Error('settings.documents.invalidPluginSources');
      }
      return () =>
        useLspStore.setState((state) => ({
          sources: [...new Set(sources)],
          catalog,
          externalConfigLoaded: true,
          remoteCatalog: state.remoteCatalog.filter((entry) => sources.includes(entry.source)),
        }));
    }
    case 'servicePlugins': {
      const { catalogUrl } = config;
      if (
        Object.keys(config).length !== 1 ||
        typeof catalogUrl !== 'string' ||
        (catalogUrl && !/^https?:\/\//i.test(catalogUrl))
      )
        throw new Error('settings.documents.invalidPluginSources');
      return () =>
        useExtensionStore.setState((state) => ({
          catalogUrl,
          externalConfigLoaded: true,
          ...(state.catalogUrl !== catalogUrl ? { catalog: [] } : {}),
        }));
    }
  }
}

/** 返回最近成功应用且已启用的图床上传配置。未配置地址、已禁用或尚未加载时返回 null。 */
export function getImageHostRule() {
  return imageHostRule;
}

/**
 * 保存前只解析和校验内容。确认写入成功后再执行返回的回调，避免写入失败时改变界面或插件配置。
 * @param {string} path 已登记的设置路径或可识别的设置文件路径。
 * @param {string} content 编辑器中的 JSONC 原文。
 * @returns {Function|null} 文件保存成功后调用的发布函数，浏览器端同时写入本地存储。普通文件返回 null。
 * @throws {Error} 设置文档解析或字段校验失败。
 */
export function prepareSettingsDocumentSave(path, content) {
  const kind = settingsDocumentKind(path);
  if (!kind) return null;
  const publish = prepareDocumentUpdate(kind, content, { saving: true });
  return () => {
    if (path.startsWith('web://')) localStorage.setItem(storageKey(kind), content);
    // 仅将成功保存的版本交给尚未完成的同类读取，读取结束后不再持有正文。
    for (const request of pending.values()) {
      if (request.kind === kind) request.saved.set(settingsDocumentPathKey(path), content);
    }
    publish(path);
  };
}

/** 仅修改本机补全字段，保留手写注释及其他设置。文件正在编辑或已被外部修改时拒绝覆盖。 */
export async function writeCompletionSettings(input) {
  const fields = completionPreferences(input);
  readCompletionPreferences(fields);
  const directory = useConfigStore.getState().settingsDocumentDirectory;
  const { modify, applyEdits } = await import('jsonc-parser');
  const file = await loadSettingsDocument('localSettings', directory);
  const web = file.path.startsWith('web://');
  await withFileOperation(file.path, async () => {
    const current = web
      ? localStorage.getItem(storageKey('localSettings'))
      : (await readFileContent(file.path)).content;
    if (
      file.content !== current ||
      directory !== useConfigStore.getState().settingsDocumentDirectory
    )
      throw new Error('storage');
    const tab = useEditorStore
      .getState()
      .tabs.find((t) => settingsDocumentPathKey(t.path) === settingsDocumentPathKey(file.path));
    if (tab?.modified) throw new Error('storage');
    const snapshot = parseJsonDocument(current);
    const format = {
      formattingOptions: {
        insertSpaces: true,
        tabSize: 2,
        eol: current.includes('\r\n') ? '\r\n' : '\n',
      },
    };
    let next = current;
    if (!snapshot.inlineCompletion)
      next = applyEdits(next, modify(next, ['inlineCompletion'], fields, format));
    else
      for (const [name, value] of Object.entries(fields)) {
        if (snapshot.inlineCompletion[name] !== value)
          next = applyEdits(next, modify(next, ['inlineCompletion', name], value, format));
      }
    if (next === current) return;
    const publish = prepareSettingsDocumentSave(file.path, next);
    if (web) registerWebFile(file.path, null, next);
    else await writeFileContent(file.path, next);
    publish();
    const live = useEditorStore.getState().tabs.find((t) => t.id === tab?.id);
    if (live && !live.modified && live.path === file.path)
      useEditorStore.getState().replaceTabContent(live.id, { content: next });
  });
}

/**
 * 加载或初始化设置文档。相同种类和目录的并发请求共享任务，完成后下次请求可重新读取。
 * @param {string} kind 设置文档种类，决定文件名、初始内容和校验规则。
 * @param {string} [directory] 原生文档目录，缺省取当前配置。浏览器端使用本地存储和虚拟路径。
 * @returns {Promise<object>} 包含名称、路径和正文的文档。内容校验失败时仍返回原文供修复。
 */
export function loadSettingsDocument(
  kind,
  directory = useConfigStore.getState().settingsDocumentDirectory,
) {
  const initialDirectory = useConfigStore.getState().settingsDocumentDirectory;
  /** 判断设置请求是否仍指向当前文档。 */
  const isCurrent = () => initialDirectory === useConfigStore.getState().settingsDocumentDirectory;
  const request = JSON.stringify([kind, directory]);
  if (pending.has(request)) return pending.get(request).task;
  const saved = new Map();
  const task = (async () => {
    const name = filenames[kind];
    if (!name) throw new Error('settings.documents.invalidObject');
    const seed = initialContent(kind);
    let file;
    if (window.__TAURI_INTERNALS__)
      file = await invoke('open_settings_document', { kind, seed, directory: directory || null });
    else {
      const content = localStorage.getItem(storageKey(kind)) ?? seed;
      localStorage.setItem(storageKey(kind), content);
      file = { content, path: `web://.mokidown-settings/${name}` };
      registerWebFile(file.path, null, content);
    }
    // 选择新目录后，迟到的读取不得再升级或发布旧目录的文件。
    if (!file?.path || !isCurrent()) return { ...file, name };
    registerSettingsDocumentPath(file.path, kind);
    return withFileOperation(file.path, async () => {
      const key = settingsDocumentPathKey(file.path);
      if (saved.has(key)) return { ...file, name, content: saved.get(key) };
      if (!isCurrent()) return { ...file, name };
      if (kind === 'localSettings' && file.path.startsWith('web://')) {
        try {
          const current = upgradeLocalSettingsDocument(file.content);
          if (current) {
            file.content = asFile(current);
            localStorage.setItem(storageKey(kind), file.content);
            registerWebFile(file.path, null, file.content);
          }
        } catch {
          /* 保留无法解析的原文供修复。 */
        }
      }
      if (kind === 'localSettings' && !file.path.startsWith('web://')) {
        try {
          const current = upgradeLocalSettingsDocument(file.content);
          if (current) {
            // 原生打开与进队列之间文件可能已变更。只在需要迁移时重读，
            // 无法确认磁盘版本就保留原文，避免覆盖新内容或重建已删除的文件。
            const latest = await readFileContent(file.path);
            if (!latest.success || !isCurrent()) return { ...file, name };
            if (latest.content === file.content) {
              const content = asFile(current);
              await writeFileContent(file.path, content);
              file.content = content;
            } else {
              file.content = latest.content;
            }
          }
        } catch (error) {
          console.warn('[settings] Could not upgrade local settings document:', error);
        }
      }
      // 配置发布失败时仍允许在编辑器中打开文件，便于用户修复原文。
      try {
        if (isCurrent()) prepareDocumentUpdate(kind, file.content)(file.path);
      } catch (error) {
        console.warn('[settings]', name, error);
      }
      return { ...file, name };
    });
  })().finally(() => pending.delete(request));
  pending.set(request, { kind, task, saved });
  return task;
}

/** 并行加载设置文档，单项失败不会中断其他任务。启动时跳过会话恢复前已读取的本地设置。 */
export function loadSettingsDocuments({ includeLocalSettings = true } = {}) {
  const kinds = Object.keys(filenames).filter(
    (kind) => includeLocalSettings || kind !== 'localSettings',
  );
  // 只传文档种类，避免 map 的数组下标覆盖从配置中读取的默认目录。
  return Promise.allSettled(kinds.map((kind) => loadSettingsDocument(kind)));
}
