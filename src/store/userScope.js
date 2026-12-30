/** @file 统一处理书签和最近文件的归属，兼容没有用户标识的旧记录。 */

/** 本地访客作用域，当前会话和未标明归属的历史记录共用此标识。 */
export const GUEST_USER_SCOPE = 'guest';

/**
 * 将记录归属转换为可比较的字符串。
 * @param {string|null|undefined} ownerUserId 持久化记录中的归属标识。
 * @returns {string} 归属标识，缺失或为空时使用访客作用域。
 */
export function normalizeOwnerUserId(ownerUserId) {
  return String(ownerUserId || GUEST_USER_SCOPE);
}

/**
 * 读取当前新增记录使用的作用域。
 * @returns {string} 当前实现固定使用本地访客作用域。
 */
export function getCurrentUserScopeId() {
  return GUEST_USER_SCOPE;
}

/**
 * 归一化两个标识后比较，兼容缺少归属字段的旧记录。
 * @param {string|null|undefined} ownerUserId 记录中的归属标识。
 * @param {string|null|undefined} userId 需要查询的作用域。
 * @returns {boolean} 记录是否属于该作用域。
 */
export function isOwnedByUser(ownerUserId, userId) {
  return normalizeOwnerUserId(ownerUserId) === normalizeOwnerUserId(userId);
}
