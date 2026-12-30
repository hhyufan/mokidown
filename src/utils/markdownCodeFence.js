export const CODE_FENCE_LANGUAGE_EVENT = 'moki:code-fence-language';

export const markdownFenceLanguages = [
  ['javascript', 'JavaScript', 'js', 'jsx'], ['typescript', 'TypeScript', 'ts', 'tsx'], ['python', 'Python', 'py'],
  ['json', 'JSON'], ['html', 'HTML'], ['xml', 'XML'], ['css', 'CSS'], ['scss', 'SCSS', 'sass'],
  ['csharp', 'C#', 'cs', 'c#'], ['c', 'C'], ['cpp', 'C++', 'c++'], ['java', 'Java'], ['kotlin', 'Kotlin', 'kt'],
  ['go', 'Go'], ['rust', 'Rust', 'rs'], ['ruby', 'Ruby', 'rb'], ['dart', 'Dart'], ['shell', 'Shell', 'sh', 'bash', 'powershell'],
  ['sql', 'SQL'], ['yaml', 'YAML', 'yml'], ['toml', 'TOML'], ['mermaid', 'Mermaid'],
];

/** 识别正在输入的反引号围栏起始行，保留最多三个前导空格、原围栏和可选的语言前缀。 */
export function readMarkdownFence(line) {
  const match = /^( {0,3})(`{3,})[ \t]*([\w+.#-]*)[ \t]*$/.exec(line);
  return match ? { indent: match[1], fence: match[2], language: match[3] } : null;
}

/** 仅当输入已是完整语言标识且不会继续补成其他语言或别名时返回小写标识，否则等待用户确认。 */
export function completedFenceLanguage(value) {
  const language = value.toLowerCase();
  // 例如 c 仍可能补成 cpp，不能提前结束输入。
  if (markdownFenceLanguages.some(([id]) => id === language)
    && !markdownFenceLanguages.some(([id, , ...aliases]) => [id, ...aliases].some(
      (name) => name !== language && name.startsWith(language),
    ))) return language;
  return null;
}
