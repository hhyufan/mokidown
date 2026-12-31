import { applyCompletionPreferences } from './inlineCompletion';
import { applySettingsSnapshot, getLocalSettingsSnapshot } from '@utils/settingsSnapshot';
import { stripJsonComments } from '@utils/jsonDocument';
import { settingsDocumentPathKey } from './settingsDocumentPaths';

// 只保留当前文件的上次有效值。界面修改保存在各自的 store 中，配置文件可能长期不变。
const baselineKey = 'mokidown-local-settings-baseline';
/** 判断设置值是否为字段映射。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** 取得上次已应用的设置快照。 */
function lastApplied(pathKey) {
  try {
    const entry = JSON.parse(localStorage.getItem(baselineKey));
    // 旧版本保存的是原始路径。读取时也要规范化，避免首次升级把未变的文件当作新配置。
    if (entry?.path && settingsDocumentPathKey(entry.path) === pathKey && isRecord(entry.values))
      return entry.values;
  } catch {
    // 存储不可用或旧缓存损坏时，按首次载入处理。
  }
  return {};
}

// 对布局、快捷键等分组逐项比较。只遍历当前版本支持的设置，数组作为单个选项整体更新。
/** 合并新旧设置字段。 */
function mergeFields(live, previous, incoming) {
  let result = live;
  for (const key of Object.keys(live)) {
    if (!Object.hasOwn(incoming, key) || key === 'updatedAt') continue;
    const next = incoming[key];
    const old = previous?.[key];
    const current = live[key];
    if (next === current || next === old) continue;
    let value = next;
    if (isRecord(current) && isRecord(next)) {
      value = mergeFields(current, old, next);
    } else if (Array.isArray(next)) {
      const serialized = JSON.stringify(next);
      if (serialized === JSON.stringify(old) || serialized === JSON.stringify(current)) continue;
    }
    if (current === value) continue;
    if (result === live) result = { ...live };
    result[key] = value;
  }
  return result;
}

/**
 * 首次打开时读取文件指定的设置。以后只应用相对上次文件的变化，保留界面中新改的其他选项。
 * 必须在文件读取成功或保存成功后调用，失败的写入不能推进比较基准。
 * @param {string} path 当前配置文件的完整路径，切换目录时重新建立基准。
 * @param {object} config 已解析的本地设置，允许只包含部分字段。
 */
export function applyLocalSettingsDocument(path, config) {
  const live = getLocalSettingsSnapshot({ includeDeviceLocal: true });
  const pathKey = settingsDocumentPathKey(path);
  const previous = lastApplied(pathKey);
  const merged = mergeFields(live, previous, config);
  if (merged !== live) {
    const updatedAt = Math.max(live.updatedAt, Number(config.updatedAt) || 0);
    if (
      Object.keys(merged).every((key) => key === 'inlineCompletion' || merged[key] === live[key])
    ) {
      applyCompletionPreferences(merged.inlineCompletion);
    } else applySettingsSnapshot({ ...merged, updatedAt }, { includeDeviceLocal: true });
  }
  const values = Object.fromEntries(
    Object.keys(live)
      .filter((key) => Object.hasOwn(config, key))
      .map((key) => [key, config[key]]),
  );
  try {
    localStorage.setItem(baselineKey, JSON.stringify({ path: pathKey, values }));
  } catch {
    // 配置已经生效。浏览器配额不足不能把一次成功的磁盘保存误报为失败。
  }
}

/**
 * 为旧版纯 JSON 文件补齐新增字段。用户手写的 JSONC 含注释时仅在内存中合并，
 * 避免重新序列化抹掉注释。损坏的文件保留原文供修复。
 * @param {string} content 原始文件内容。
 * @returns {object|null} 补齐后的对象，无需写回时返回 null。
 */
export function upgradeLocalSettingsDocument(content) {
  if (stripJsonComments(content) !== content) return null;
  const current = JSON.parse(content);
  if (!isRecord(current)) return null;
  const defaults = getLocalSettingsSnapshot({ includeDeviceLocal: true });
  let changed = false;
  /** 为缺失的设置补充默认值。 */
  function fillMissing(target, source) {
    for (const [key, value] of Object.entries(source)) {
      if (Object.hasOwn(target, key)) continue;
      target[key] = value;
      changed = true;
    }
  }
  fillMissing(current, defaults);
  if (isRecord(current.inlineCompletion))
    fillMissing(current.inlineCompletion, defaults.inlineCompletion);
  if (isRecord(current.editorState)) fillMissing(current.editorState, defaults.editorState);
  return changed ? current : null;
}
