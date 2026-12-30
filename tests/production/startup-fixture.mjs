/**
 * 在独立的 Playwright 页面模拟桌面启动。欢迎页无历史会话，恢复场景只允许读取
 * 内置的两篇 Markdown。该函数以源码形式注入页面，不能引用模块作用域变量。
 */
export function installStartupFixture({ mode, startupAnimation, theme, fence = 'js' }) {
  const paths = ['/inactive.md', '/startup.md'];
  localStorage.setItem(
    'mokidown-config',
    JSON.stringify({
      state: {
        autoSave: false,
        startupAnimation,
        backgroundEnabled: true,
        defaultBackgroundEnabled: true,
        backgroundImage: 'old-custom-image',
      },
      version: 0,
    }),
  );
  localStorage.setItem('mokidown-theme', JSON.stringify({ state: { theme }, version: 0 }));
  localStorage.setItem(
    'mokidown-editor',
    JSON.stringify({
      state: {
        viewMode: mode === 'welcome' ? 'preview' : mode,
        sidebarVisible: true,
      },
      version: 0,
    }),
  );
  if (mode !== 'welcome')
    localStorage.setItem(
      'mokidown-session',
      JSON.stringify({
        version: 1,
        activeTabId: paths[1],
        tabs: paths.map((id) => ({ id, path: id, name: id.slice(1), ext: 'md' })),
      }),
    );
  const reads = [];
  const decodedWallpapers = new Set();
  const decode = HTMLImageElement.prototype.decode;
  /** 控制图片解码完成时机以验证界面加载顺序。 */
  HTMLImageElement.prototype.decode = async function () {
    await decode.call(this);
    if (/mokidown-(light|dark)-[^/]+\.webp$/.test(this.src)) decodedWallpapers.add(this.src);
  };
  let splashRequested = false;
  let callbackId = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    /** 接收原生事件解绑请求，避免测试访问真实窗口。 */
    unregisterListener() {},
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    /** 为桌面桥模拟事件回调的注册与编号。 */
    transformCallback: () => ++callbackId,
    /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
    unregisterCallback() {},
    /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
    invoke: async (command, args = {}) => {
      if (command === 'request_startup_splash') splashRequested = true;
      if (command === 'read_file_content') {
        reads.push(args.path);
        if (!paths.includes(args.path)) return { success: false };
        return {
          success: true,
          content: '# Startup note\n\n- [x] restored\n\n```' + fence + '\nconst ready = true;\n```',
        };
      }
      if (command === 'git_file_history') return { revisions: [] };
      if (command === 'main_window_ready') {
        window.measureStartupHandover?.();
        const preview = document.querySelector('.md-preview');
        const task = preview?.querySelector(
          '[role="checkbox"], input[type="checkbox"], [data-checked]',
        );
        // 标题或普通文本也会包含 mtk 样式，仅检查代码行内真实渲染的语法颜色。
        const codeLine = [
          ...document.querySelectorAll('.monaco-editor .view-lines .view-line'),
        ].find((line) => line.textContent.includes('ready'));
        const colors = new Set(
          [...(codeLine?.querySelectorAll('[class^="mtk"]') ?? [])].map(
            (el) => getComputedStyle(el).color,
          ),
        );
        window.workspaceAtHandover = {
          firstRead: reads[0],
          splashRequested,
          heading: preview?.querySelector('h1')?.textContent,
          rendered: Boolean(preview?.getBoundingClientRect().height),
          codeHighlighted: Boolean(preview?.querySelector('pre .token.keyword, .cm-line span')),
          checked:
            task?.checked === true ||
            task?.getAttribute('aria-checked') === 'true' ||
            task?.getAttribute('data-checked') === 'true',
          sourceHighlighted: colors.size > 1,
          fontsReady: document.fonts.status === 'loaded',
          wallpaperReady:
            document.querySelector('.app--background') !== null &&
            [...decodedWallpapers].some((url) => url.includes(`mokidown-${theme}-`)),
          wallpaperOpacity: getComputedStyle(document.documentElement)
            .getPropertyValue('--moki-background-opacity')
            .trim(),
        };
      }
      if (command.startsWith('plugin:event|')) return ++callbackId;
      if (command.startsWith('is_')) return false;
      if (
        ['reader_bootstrap', 'read_recovery_snapshot', 'git_repository', 'git_status'].includes(
          command,
        )
      )
        return null;
      if (
        [
          'get_cli_args',
          'history_list',
          'list_language_plugins',
          'read_runtime_logs',
          'reader_editor_handover',
        ].includes(command)
      )
        return [];
      return true;
    },
  };
}
