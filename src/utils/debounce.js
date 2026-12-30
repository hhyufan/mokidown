/** @file 为频繁触发的操作提供共享计时和按键独立计时两种防抖方式。 */

/**
 * 等待连续调用停止后，仅用最后一次的参数执行回调。
 * @param {Function} fn 要延后执行的函数。
 * @param {number} delay 从最近一次调用开始计算的等待毫秒数。
 * @returns {Function & {cancel:()=>void}} 防抖函数。调用 cancel() 可丢弃尚未执行的任务。
 */
export function debounce(fn, delay) {
  let timer = null;
  /** 推迟执行回调并以最后一次调用的参数为准。 */
  const debounced = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      fn(...args);
      timer = null;
    }, delay);
  };
  /** 取消尚未到期的防抖回调。 */
  debounced.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return debounced;
}

/**
 * 为每个键独立计时，适用于多文档自动保存。编辑其他文件不会取消当前文件的保存。
 * @param {Function} fn 接收键和该键最后一次调用时附带的参数。
 * @param {number} delay 同一个键的等待毫秒数。
 * @param {number} [maxWait] 从本轮首次调用起的最长等待时间，省略时只在停止调用后执行。
 * @returns {Function & {cancel:Function}} cancel(key) 取消指定键的任务，cancel() 取消全部。
 */
export function debounceByKey(fn, delay, maxWait = Infinity) {
  const timers = new Map();
  /** 按文档键重排独立计时器，连续输入时仍遵守最长等待时间。 */
  const debounced = (key, ...args) => {
    const previous = timers.get(key);
    const now = performance.now();
    const deadline = previous?.deadline ?? now + Math.max(delay, maxWait);
    clearTimeout(previous?.timer);
    const timer = setTimeout(() => {
      timers.delete(key);
      fn(key, ...args);
    }, Math.min(delay, Math.max(0, deadline - now)));
    timers.set(key, { timer, deadline });
  };
  /** 取消给定键的待执行任务，省略参数时清空全部计时器。 */
  debounced.cancel = (...keys) => {
    for (const key of keys.length ? keys : timers.keys()) {
      clearTimeout(timers.get(key)?.timer);
      timers.delete(key);
    }
  };
  return debounced;
}
