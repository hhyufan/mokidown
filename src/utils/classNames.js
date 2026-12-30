/** @file 拼接组件的基础类名和条件类名。 */

/**
 * 过滤假值后按顺序用单个空格连接，不展开数组或对象，也不去重。
 * @param {...(string|false|null|undefined)} classes 类名或条件表达式的返回值。
 * @returns {string} 可直接传入 className 的字符串。
 */
export function cn(...classes) {
  return classes.filter(Boolean).join(' ');
}
