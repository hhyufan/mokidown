import { saveInlineAi, useInlineAi } from './inlineCompletion';

let timer;
let pending;
let writing = Promise.resolve(true);

/** 在输入停顿时合并同一轮修改。密钥只随当前地址暂存，绝不发布给设置订阅者。 */
export function editInlineSetting(name, value) {
  const { config, draft } = useInlineAi.getState();
  const fields = { ...draft };
  let key = pending?.key ?? '';
  if (name === 'key') key = value;
  else {
    if (name === 'endpoint') key = '';
    fields[name] = value ?? config[name];
  }
  pending = { fields, key, endpoint: fields.endpoint ?? config.endpoint };
  useInlineAi.setState({ draft: fields, saveError: '', error: '' });
  clearTimeout(timer);
  if (name === 'enabled') void flushInlineSettings();
  else timer = setTimeout(flushInlineSettings, 450);
}

/** 按编辑顺序落盘，旧请求完成时保留用户在等待期间的新输入。测试和离开页面前共用同一份待写任务。 */
export function flushInlineSettings() {
  clearTimeout(timer);
  if (!pending) return writing;
  const { fields, key, endpoint } = pending;
  pending = null;
  writing = writing.then(async () => {
    try {
      const { writeCompletionSettings } = await import('./settingsDocuments');
      const config = { ...useInlineAi.getState().config, ...fields };
      if (key && endpoint !== config.endpoint) throw new Error('endpoint');
      await saveInlineAi(config, key, false, writeCompletionSettings);
      if (useInlineAi.getState().draft === fields)
        useInlineAi.setState({ draft: null, saveError: '' });
      return true;
    } catch (error) {
      if (useInlineAi.getState().draft === fields)
        useInlineAi.setState({ saveError: error.message });
      return false;
    }
  });
  return writing;
}
