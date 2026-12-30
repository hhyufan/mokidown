/** 校验状态栏操作标识。 */
const validId = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{1,80}$/i.test(value);

/**
 * 校验单个状态栏项的动作列表，按 JSON 往返复制命令参数，只保留宿主识别的字段。
 * @returns {object[]} 规范化的动作。最多 256 项，标识须唯一，参数序列化后的 UTF-8 总量不得超过 128 KiB。
 * @throws {Error} 字段不合法、参数序列化失败或超限时拒绝整组。
 */
export function validateStatusActions(actions = []) {
  if (!Array.isArray(actions) || actions.length > 256) throw new Error('A status item supports up to 256 actions');
  const ids = new Set();
  let bytes = 0;
  return actions.map((action) => {
    if (!validId(action.id) || ids.has(action.id) || !validId(action.command) || typeof action.title !== 'string' || !action.title.trim() || action.title.length > 80 || action.group !== undefined && (typeof action.group !== 'string' || action.group.length > 240)) throw new Error('Invalid status action');
    ids.add(action.id);
    const args = action.args === undefined ? undefined : JSON.stringify(action.args);
    bytes += new TextEncoder().encode(args || '').length;
    if (bytes > 128 * 1024) throw new Error('Status action arguments exceed 128 KiB');
    return { id: action.id, command: action.command, title: action.title, group: action.group || '', disabled: action.disabled === true, args: args === undefined ? undefined : JSON.parse(args) };
  });
}
