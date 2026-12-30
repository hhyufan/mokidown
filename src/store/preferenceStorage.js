import { createJSONStorage } from 'zustand/middleware';

/** 比较持久化偏好是否发生变化。 */
function samePreferences(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]))
  );
}

/**
 * 给一个 Zustand 仓库创建同步偏好存储。只用于 partialize 返回普通对象且按
 * 不可变方式更新的仓库。运行状态变化时比较被选字段，跳过整份 JSON 序列化。
 * 保留原有版本和键名，真正的设置修改仍同步写入。读取、清除或写入失败后，
 * 下次更新重新尝试，不能把失败的写入当作已保存。
 */
export function createPreferenceStorage() {
  const storage = createJSONStorage(() => window.localStorage);
  if (!storage) return undefined;

  let last;
  return {
    /** 读取可用的偏好快照。 */
    getItem(name) {
      last = undefined;
      return storage.getItem(name);
    },
    /** 移除对应偏好记录。 */
    removeItem(name) {
      last = undefined;
      return storage.removeItem(name);
    },
    /** 按写入顺序保存偏好。 */
    setItem(name, value) {
      if (
        last &&
        last.name === name &&
        last.value.version === value.version &&
        samePreferences(last.value.state, value.state)
      )
        return;
      last = undefined;
      storage.setItem(name, value);
      last = { name, value };
    },
  };
}
