/**
 * 将平台语言代码归一为应用支持的中文或英文。
 *
 * @param {unknown} value 原始区域语言值。
 * @param {'zh' | 'en'} [fallback='en'] 未提供语言时使用的默认值。
 * @returns {'zh' | 'en'}
 */
export function normalizeLanguage(value, fallback = 'en') {
  if (value == null || value === '') return fallback;
  return /^zh/i.test(String(value)) ? 'zh' : 'en';
}

/**
 * 让 React、配置存储和 Monaco 使用相同的启动语言。
 * 优先读取应用设置，再尝试兼容旧版 i18next 缓存，最后读取平台语言。
 *
 * @param {object} [options]
 * @param {Storage | null} [options.storage]
 * @param {string} [options.navigatorLanguage]
 * @returns {'zh' | 'en'}
 */
export function readInitialLanguage(options = {}) {
  const storage = options.storage === undefined
    ? (typeof localStorage !== 'undefined' ? localStorage : null)
    : options.storage;
  const navigatorLanguage = options.navigatorLanguage === undefined
    ? (typeof navigator !== 'undefined' ? navigator.language : '')
    : options.navigatorLanguage;

  if (storage) {
    try {
      const configLanguage = JSON.parse(storage.getItem('mokidown-config') || 'null')
        ?.state?.language;
      if (configLanguage) return normalizeLanguage(configLanguage);
    } catch {
      // 配置损坏时仍可尝试读取旧版本缓存。
    }

    try {
      const cachedLanguage = storage.getItem('i18nextLng');
      if (cachedLanguage) return normalizeLanguage(cachedLanguage);
    } catch {
      // 无法使用本地存储时回退到系统语言。
    }
  }

  return normalizeLanguage(navigatorLanguage);
}
