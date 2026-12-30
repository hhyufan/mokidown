const LANG_DISPLAY = {
  html: 'HTML',
  xml: 'XML',
  sql: 'SQL',
  css: 'CSS',
  cpp: 'C++',
  js: 'JavaScript',
  javascript: 'JavaScript',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  py: 'Python',
  python: 'Python',
  php: 'PHP',
  md: 'Markdown',
  yml: 'YAML',
  yaml: 'YAML',
  json: 'JSON',
  rb: 'Ruby',
  java: 'Java',
  c: 'C',
  go: 'Go',
  rust: 'Rust',
  kotlin: 'Kotlin',
  swift: 'Swift',
  scss: 'SCSS',
  sass: 'Sass',
  bash: 'Bash',
  shell: 'Shell',
  sh: 'Shell',
  mermaid: 'Mermaid',
  jsx: 'JSX',
  tsx: 'TSX',
  vue: 'Vue',
  toml: 'TOML',
  ini: 'INI',
  lua: 'Lua',
  r: 'R',
  dart: 'Dart',
  cs: 'C#',
  csharp: 'C#',
  'c#': 'C#',
};

/**
 * 将代码块语言标识转换为界面展示名称。
 *
 * @param {string} raw 原始语言标识。
 * @returns {string} 供界面显示的语言名称。
 */
export function getLangDisplay(raw) {
  const key = (raw || '').toLowerCase();
  return Object.hasOwn(LANG_DISPLAY, key)
    ? LANG_DISPLAY[key]
    : key.charAt(0).toUpperCase() + key.slice(1);
}
