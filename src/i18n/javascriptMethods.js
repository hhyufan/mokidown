import phrases from './locales/javascriptMethods.zh_cn.json';

// 中文模式下按需加载内置类型词典，英文和未匹配的项目方法沿用服务返回的原文。
const { shared, summaries, params } = phrases;

/** 仅从已登记的标准类型中查词条，未知方法保留服务原文。 */
export function methodSummary(type, name) {
  const group = summaries[type];
  if (group && Object.hasOwn(group, name)) return group[name];
  return Object.hasOwn(shared, name) ? shared[name] : null;
}

/** 只为确认的内置方法翻译参数，复用相同参数名的用户函数不受影响。 */
export function parameterSummary(name) {
  return Object.hasOwn(params, name) ? params[name] : null;
}
