// 运行时会独立预加载，避免这里引入应用状态或 React 入口。
const configured = new WeakSet();

/**
 * 让插件接管脚本、HTML 和样式语言的语义服务，避免重复的补全和诊断。
 * 按服务配置对象去重，多个编辑器共享同一 Monaco 实例时只需禁用一次。
 */
export function disableBundledLanguageServices(monaco) {
  const { typescript, html, css } = monaco.languages;
  const defaults = [typescript?.javascriptDefaults, typescript?.typescriptDefaults,
    html?.htmlDefaults, css?.cssDefaults, css?.scssDefaults, css?.lessDefaults];
  for (const service of defaults.filter(Boolean)) {
    if (configured.has(service)) continue;
    configured.add(service);
    // 保留已启用的链接识别，未安装语言服务时仍能按住 Ctrl 点击 HTML 网址。
    service.setModeConfiguration(Object.fromEntries(Object.entries(service.modeConfiguration)
      .map(([feature, enabled]) => [feature, feature === 'links' && enabled])));
    if (service.getDiagnosticsOptions) service.setDiagnosticsOptions({ ...service.getDiagnosticsOptions(),
      noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true });
  }
}
