// WebView2 在跨域文档创建时注入此脚本，由每个预览页面单独启用。
(() => {
  const native = window.parent === window && window.__mokiNativePreview === true;
  if (window.__mokiPreviewBridge || (window.parent === window && !native)) return;
  window.__mokiPreviewBridge = true;

  const marker = 'data-moki-preview-surface';
  const overlaySelector = [
    'dialog', '[popover]', '[aria-modal="true"]',
    '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]', '[role="tooltip"]',
    '.notif', '.monaco-context-menu', '.moki-ui-notification-notice', '.moki-ui-message-notice-content',
    '.moki-ui-modal-content', '.moki-ui-drawer-content', '.moki-ui-popover-inner', '.moki-ui-tooltip-inner',
    '.moki-ui-dropdown-menu', '.moki-ui-select-dropdown',
    '.search-overlay > .search-box', '.settings-overlay > .settings-card',
    '.search-dropdown__panel', '.search-dropdown__scope-menu', '.footer__dropdown', '.sort-dropdown',
  ].join(',');
  const backdropSelector = '.search-overlay, .settings-overlay, .moki-ui-modal-mask, .moki-ui-drawer-mask';
  const preference = matchMedia('(prefers-color-scheme: dark)');
  const pending = new Map();
  const scopes = new Map();
  const ids = new WeakMap();
  const floatingSurfaces = new WeakSet();
  let nextId = 0;
  let frame = 0;
  let settings;
  let reportedTheme;
  let colorContext;
  let reportedPage = '';
  let wallpaper;
  let wallpaperVersion = 0;

  /** 根据当前主题和壁纸定位更新预览背景。 */
  function updateWallpaper(theme) {
    if (!wallpaper) return;
    const { host, canvas, mask, placement } = wallpaper;
    host.hidden = !settings?.enabled || !placement || !canvas.width;
    if (host.hidden) { host.remove(); return; }
    if (!host.isConnected) document.documentElement.append(host);
    const scale = devicePixelRatio || 1;
    canvas.style.left = `${placement.x / scale}px`;
    canvas.style.top = `${placement.y / scale}px`;
    canvas.style.width = `${placement.width / scale}px`;
    canvas.style.height = `${placement.height / scale}px`;
    mask.style.backgroundColor = mix(theme === 'dark' ? '#181818' : '#fff', settings[theme]);
  }

  /** 为预览创建隔离的壁纸容器和绘制画布。 */
  function createWallpaper() {
    const host = document.createElement('div');
    host.inert = true;
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:-2147483647!important;overflow:hidden!important;pointer-events:none!important';
    const shadow = host.attachShadow({ mode: 'closed' });
    const canvas = document.createElement('canvas');
    canvas.width = 0;
    canvas.style.cssText = 'position:absolute;display:block';
    const mask = document.createElement('div');
    mask.style.cssText = 'position:absolute;inset:0';
    shadow.append(canvas, mask);
    return { host, canvas, mask };
  }

  /** 在嵌入模式下向父窗口发送预览事件。 */
  const send = (data) => { if (!native) window.parent.postMessage(data, '*'); };
  /** 只接受可用的网页链接地址。 */
  const httpUrl = (value) => {
    try {
      const url = new URL(value, document.baseURI);
      return ['http:', 'https:'].includes(url.protocol) ? url : null;
    } catch { return null; }
  };
  /** 按权重混合前景与背景分量。 */
  const mix = (color, percent) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
  /** 判定颜色是否为透明背景。 */
  const clearColor = (color) => color === 'transparent' || color === 'rgba(0, 0, 0, 0)';
  const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/;

  /** 提取用于亮度分析的颜色通道。 */
  function colorChannels(color) {
    const match = color.match(rgb);
    if (match) return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 1)];
    if (color === 'transparent') return [0, 0, 0, 0];
    // 网页样式还可能使用现代色彩空间，通过画布统一读取 RGBA 通道。
    colorContext ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!colorContext) return null;
    colorContext.globalCompositeOperation = 'copy';
    colorContext.fillStyle = color;
    colorContext.fillRect(0, 0, 1, 1);
    const [r, g, b, alpha] = colorContext.getImageData(0, 0, 1, 1).data;
    return [r, g, b, alpha / 255];
  }

  /** 由通道值估算页面背景明暗。 */
  function brightness(color, minAlpha = 0) {
    const channels = colorChannels(color);
    if (!channels || channels[3] < minAlpha) return null;
    const [r, g, b] = channels;
    return r * 0.2126 + g * 0.7152 + b * 0.0722;
  }

  // 与透明度处理分开。只同步通用的明暗模式，不改写站点自定义主题名或持久化偏好。
  /** 同步编辑器的主题设置到预览页面。 */
  function applyEditorTheme() {
    const theme = settings?.editorTheme;
    const html = document.documentElement;
    if (!html || (theme !== 'light' && theme !== 'dark')) return;
    html.dataset.mokiPreviewTheme = theme;
    html.style.colorScheme = theme;
    for (const element of [html, document.body]) {
      if (!element) continue;
      for (const attribute of ['data-theme', 'data-bs-theme', 'data-color-mode']) {
        const value = element.getAttribute(attribute);
        if ((element === html && attribute === 'data-theme' && value == null)
          || ['light', 'dark', 'auto', 'system'].includes(value)) {
          element.setAttribute(attribute, theme);
        }
      }
      if (element === html || element.classList.contains('dark') || element.classList.contains('light')) {
        element.classList.toggle('dark', theme === 'dark');
        element.classList.toggle('light', theme === 'light');
      }
    }
  }

  /** 页面只提供固定配色时保留正文与壁纸之间的对比度。 */
  function pageAppearance() {
    const html = document.documentElement;
    const root = getComputedStyle(html);
    const body = document.body ? getComputedStyle(document.body) : root;
    const supported = root.colorScheme.split(/\s+/)
      .filter((scheme) => scheme === 'light' || scheme === 'dark');
    const explicit = html.dataset.theme || document.body?.dataset.theme;
    const background = brightness(body.backgroundColor, 0.5) ?? brightness(root.backgroundColor, 0.5);
    const foreground = brightness(body.color);
    let theme;
    if (settings?.editorTheme && background !== null && foreground !== null
      && (background < 128) !== (foreground < 128)) theme = background < 128 ? 'dark' : 'light';
    else if (explicit === 'light' || explicit === 'dark') theme = explicit;
    else if (supported.length === 1) [theme] = supported;
    else if (background !== null) theme = background < 128 ? 'dark' : 'light';
    else if (foreground !== null) theme = foreground > 145 ? 'dark' : 'light';
    else theme = preference.matches && supported.includes('dark') ? 'dark' : 'light';

    // iframe 画布与宿主配色不一致时，浏览器会强制背景不透明。
    // 画布跟随宿主，站点的前景和背景色仍按自身样式采样。
    const editorTheme = settings?.editorTheme;
    const canvasScheme = !native && (editorTheme === 'light' || editorTheme === 'dark')
      ? editorTheme : '';
    const scheme = supported.length > 1 ? 'light dark' : supported[0] || 'light';
    return { theme, scheme, canvasScheme };
  }

  /** 为文档或影子根建立可复用的观察范围。 */
  function observeScope(root) {
    if (scopes.has(root)) return scopes.get(root);
    const sheet = new CSSStyleSheet();
    const scope = { sheet, rules: new Map(), dirty: false };
    scopes.set(root, scope);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    return scope;
  }

  /** 判断节点是否位于浮层内部。 */
  function insideOverlay(element) {
    for (let owner = element.parentElement || element.getRootNode().host; owner;
      owner = owner.parentElement || owner.getRootNode().host) {
      if (floatingSurfaces.has(owner) || owner.matches(overlaySelector)) return true;
    }
    return false;
  }

  /** 识别需要保留可读背景的悬浮面板。 */
  function isFloatingPanel(element, style) {
    if (style.boxShadow === 'none' && (style.backdropFilter === 'none' || style.borderRadius === '0px')) return false;
    /** 根据计算样式判断元素的定位方式。 */
    const positioned = (computed) => (computed.position === 'fixed' || computed.position === 'absolute')
      && Number(computed.zIndex) > 0;
    // 自定义弹窗常由全屏外层负责定位和层叠，内层卡片单独绘制阴影与背景。
    const parent = element.parentElement;
    if (!positioned(style) && !(parent && positioned(getComputedStyle(parent)))) return false;
    if (clearColor(style.backgroundColor) && style.backdropFilter === 'none') return false;
    const { width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && (width < innerWidth - 2 || height < innerHeight - 2);
  }

  /** 为浮层选取足以遮住底层文字的背景色。 */
  function opaqueOverlayColor(color, theme) {
    const channels = colorChannels(color);
    if (!channels || channels[3] === 1) return '';
    const base = theme === 'dark' ? 24 : 255;
    const alpha = channels[3];
    const opaque = channels.slice(0, 3).map((value) => Math.round(value * alpha + base * (1 - alpha)));
    return `rgb(${opaque.join(', ')})`;
  }

  /** 读取目标节点实际使用的样式与背景色。 */
  function sample(element, theme, canvasScheme) {
    if (!element.style || /^(SCRIPT|STYLE|LINK|META)$/.test(element.tagName)) return;
    const scope = observeScope(element.getRootNode());
    const style = getComputedStyle(element);
    const explicitOverlay = element.matches(overlaySelector);
    const inOverlay = !explicitOverlay && insideOverlay(element);
    const backdrop = element.matches(backdropSelector);
    const isOverlay = explicitOverlay || (!backdrop && !inOverlay && isFloatingPanel(element, style));
    if (isOverlay) floatingSurfaces.add(element);
    else floatingSurfaces.delete(element);
    if (backdrop || inOverlay) {
      if (scope.rules.delete(element)) {
        element.removeAttribute(marker);
        scope.dirty = true;
      }
      return;
    }
    const transition = style.transitionDuration === '0s' ? undefined
      : element.getAnimations?.().find((animation) => animation.transitionProperty === 'background-color');
    const color = transition?.effect?.getKeyframes().at(-1)?.backgroundColor || style.backgroundColor;
    const isRoot = element === document.documentElement;
    const isBody = element === document.body;
    /** 降低大块实色背景对壁纸的遮挡。 */
    const soften = (value) => mix(value, 38);
    const wash = native && isRoot && (!wallpaper || wallpaper.host.hidden)
      ? mix(theme === 'dark' ? '#181818' : '#fff', settings[theme]) : '';
    const paintedColor = isOverlay ? opaqueOverlayColor(color, theme)
      : wash ||
        (isRoot || isBody ? 'transparent' : clearColor(color) ? '' : soften(color));
    const image = style.backgroundImage;
    // 保留原图，只调整渐变色标的透明度。
    const paintedImage = !isOverlay && /gradient\(/.test(image) ? image.replace(
      /rgba?\([^)]*\)|color\([^)]*\)/g, soften,
    ) : '';
    let rule = '';
    if (paintedColor || paintedImage) {
      let id = ids.get(element);
      if (!id) { id = ++nextId; ids.set(element, id); }
      if (element.getAttribute(marker) !== String(id)) element.setAttribute(marker, id);
      const declarations = [isRoot && canvasScheme && `color-scheme:${canvasScheme} only!important`,
        paintedColor && `background-color:${paintedColor}!important`,
        paintedImage && `background-image:${paintedImage}!important`].filter(Boolean).join(';');
      // 互斥的 ID 选择器仅提高优先级，用于覆盖站点的 !important 规则，不会额外匹配元素。
      rule = `:is([${marker}="${id}"],#moki-preview-a#moki-preview-b#moki-preview-c){${declarations}}`;
    }
    if (rule === (scope.rules.get(element) || '')) return;
    if (rule) scope.rules.set(element, rule);
    else { scope.rules.delete(element); element.removeAttribute(marker); }
    scope.dirty = true;
  }

  /** 在动画帧中集中处理已标记的预览区域。 */
  function flush() {
    frame = 0;
    const work = pending.has(document) ? [[document, true]] : [...pending];
    pending.clear();
    if (!settings?.enabled || !document.documentElement) return;

    // 采样时先停用上一帧的覆盖样式，避免重复混合颜色。读取和更新均在本帧绘制前完成。
    for (const { sheet } of scopes.values()) sheet.disabled = true;
    const visited = new Set();
    try {
      const { theme, scheme, canvasScheme } = pageAppearance();
      updateWallpaper(theme);
      if (theme !== reportedTheme?.theme || scheme !== reportedTheme?.scheme) {
        reportedTheme = { theme, scheme };
        send({ type: 'mokidown:preview-scheme', theme, scheme });
      }
      /** 逐个采样未处理的元素并跳过壁纸容器。 */
      const visit = (element) => {
        if (element === wallpaper?.host || visited.has(element) || !element.isConnected) return;
        visited.add(element);
        sample(element, theme, canvasScheme);
        element.shadowRoot?.querySelectorAll('*').forEach(visit);
      };
      visit(document.documentElement);
      if (document.body) visit(document.body);
      for (const [root, deep] of work) {
        if (root.nodeType === 1) visit(root);
        if (deep) root.querySelectorAll?.('*').forEach(visit);
      }
    } finally {
      for (const [root, scope] of scopes) {
        const { sheet, rules } = scope;
        for (const element of rules.keys()) {
          if (element.isConnected && element.getRootNode() === root) continue;
          rules.delete(element);
          scope.dirty = true;
        }
        if (!root.host || root.host.isConnected) {
          if (scope.dirty) sheet.replaceSync([...rules.values()].join('\n'));
          sheet.disabled = false;
          scope.dirty = false;
          if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
        } else {
          root.adoptedStyleSheets = root.adoptedStyleSheets.filter((candidate) => candidate !== sheet);
          scopes.delete(root);
        }
      }
    }
  }

  /** 把变化区域加入待采样集合并预约刷新。 */
  function queue(root, deep = true) {
    if (!settings?.enabled || !root) return;
    pending.set(root, pending.get(root) || deep);
    if (!frame) frame = requestAnimationFrame(flush);
  }

  const observer = new MutationObserver((records) => {
    for (const { type, target, attributeName, addedNodes } of records) {
      if (attributeName === marker || target === wallpaper?.host) continue;
      const element = target.nodeType === 1 ? target : target.parentElement;
      if (element?.closest('head, style, link, meta')) queue(document);
      else if (type === 'attributes') queue(element);
      else if (type === 'childList') {
        queue(target, false);
        for (const node of addedNodes) if (node.nodeType === 1) queue(node);
      }
    }
  });

  /** 断开观察器并清除排队中的样式处理。 */
  function reset() {
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    pending.clear();
    for (const [root, { sheet, rules }] of scopes) {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((candidate) => candidate !== sheet);
      for (const element of rules.keys()) element.removeAttribute(marker);
    }
    scopes.clear();
  }

  // iframe 的右键菜单事件不会冒泡到宿主，需要显式转发坐标。
  document.addEventListener('contextmenu', (event) => {
    if (native) return;
    event.preventDefault();
    send({ type: 'mokidown:preview-contextmenu', x: event.clientX, y: event.clientY });
  }, true);

  /** 按网页是否自管背景决定是否启动颜色采样。 */
  function applySettings(next) {
    // 自管透明背景的页面不做逐元素采样，避免重建覆盖样式表时中断跨文档过渡。
    const sampleSurfaces = !next.selfStyled && typeof CSSStyleSheet.prototype.replaceSync === 'function';
    settings = sampleSurfaces ? next : { ...next, enabled: false };
    applyEditorTheme();
    reportedTheme = undefined;
    if (settings.enabled) {
      observeScope(document);
      queue(document);
    } else reset();
    document.querySelectorAll('iframe').forEach((iframe) => iframe.contentWindow?.postMessage(settings, '*'));
    reportPage(true);
  }
  if (native) {
    /** 从原生预览接收外观、位置和壁纸资源。 */
    window.__mokiSetNativePreview = async (appearance, placement, image) => {
      wallpaper ||= createWallpaper();
      wallpaper.placement = placement;
      if (image === undefined && settings?.enabled === appearance.enabled && settings?.editorTheme === appearance.editorTheme
        && settings?.light === appearance.light
        && settings?.dark === appearance.dark) {
        updateWallpaper(reportedTheme?.theme || 'light');
        return;
      }
      applySettings({ ...appearance, type: 'mokidown:preview-theme' });
      if (image !== undefined) {
        const version = ++wallpaperVersion;
        if (image) {
          const bytes = Uint8Array.from(atob(image), (character) => character.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes]));
          try {
            if (version === wallpaperVersion) {
              wallpaper.canvas.width = bitmap.width;
              wallpaper.canvas.height = bitmap.height;
              wallpaper.canvas.getContext('2d').drawImage(bitmap, 0, 0);
            }
          } finally { bitmap.close(); }
        } else wallpaper.canvas.width = 0;
        if (version !== wallpaperVersion) return;
        queue(document);
      }
      if (frame) {
        cancelAnimationFrame(frame);
        flush();
      }
      if (!settings.enabled) wallpaper.host.remove();
    };
    window.addEventListener('resize', () => updateWallpaper(reportedTheme?.theme || 'light'));
  } else window.addEventListener('message', (event) => {
    if (event.source === window.parent && event.data?.type === 'mokidown:preview-theme') applySettings(event.data);
  });

  /** 将页面标题和当前地址报告给宿主。 */
  function reportPage(force = false) {
    if (!settings) return;
    const links = [...(document.head?.querySelectorAll('link[rel][href]') || [])];
    const icons = ['icon', 'apple-touch-icon', 'mask-icon'].flatMap((rel) => links
      .filter((link) => link.rel.toLowerCase().split(/\s+/).includes(rel)).map((link) => link.href)).slice(0, 8);
    const url = location.href;
    const next = JSON.stringify([url, icons]);
    if (force || reportedPage !== next) send({ type: 'mokidown:preview-page', url, icons });
    reportedPage = next;
  }

  /** 把需要接管的页面链接交给应用导航。 */
  function followLink(event) {
    if (!settings?.captureLinks || !event.isTrusted || event.defaultPrevented || event.button > 1) return;
    const anchor = event.composedPath().find((element) => element.matches?.('a[href]'));
    if (!anchor || anchor.hasAttribute('download')) return;
    const href = anchor.getAttribute('href');
    const url = httpUrl(typeof anchor.href === 'string' ? anchor.href : href);
    if (!url) return;
    const target = (anchor.target || document.querySelector('base[target]')?.target || '_self').toLowerCase();
    const modifier = event.ctrlKey || event.metaKey;
    const mode = modifier && event.altKey ? 'split'
      : modifier || event.shiftKey || event.button === 1 || target !== '_self' ? 'tab' : 'current';
    if (mode === 'current' && (href.trim().startsWith('#')
      || (url.hash && url.href.split('#')[0] === location.href.split('#')[0]))) return;
    event.preventDefault();
    send({ type: 'mokidown:preview-link', url: url.href, mode, activate: !(modifier || event.button === 1) || event.shiftKey });
  }

  window.addEventListener('click', followLink);
  window.addEventListener('auxclick', followLink);
  window.addEventListener('hashchange', () => reportPage());
  window.addEventListener('popstate', () => reportPage());
  window.navigation?.addEventListener('currententrychange', () => reportPage());

  const openWindow = window.open;
  /** 拦截新窗口请求并转交可处理的目标地址。 */
  window.open = function (url, target, features) {
    const destination = typeof url === 'string' && url.trim() ? httpUrl(url) : null;
    if (settings?.captureLinks && destination && navigator.userActivation?.isActive
      && !['_self', '_parent', '_top'].includes(String(target).toLowerCase())) {
      send({ type: 'mokidown:preview-link', url: destination.href, mode: 'tab', activate: true });
      return null;
    }
    return openWindow.call(window, url, target, features);
  };

  for (const name of ['pointerover', 'pointerout', 'focusin', 'focusout']) document.addEventListener(name, (event) => {
    for (const node of event.composedPath()) if (node.nodeType === 1) queue(node, false);
  }, true);
  preference.addEventListener('change', () => queue(document));
  document.addEventListener('change', () => queue(document), true);
  document.addEventListener('load', (event) => {
    if (event.target?.tagName === 'LINK') queue(document);
    if (event.target?.tagName === 'IFRAME' && settings) event.target.contentWindow?.postMessage(settings, '*');
  }, true);

  /** 等到页面就绪后初始化预览桥接。 */
  const ready = () => send({ type: 'mokidown:preview-ready' });
  /** 监听站点图标变更以更新标签页。 */
  const observeIcons = () => {
    if (!document.head) return;
    new MutationObserver(() => reportPage()).observe(document.head, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'rel', 'sizes'],
    });
    reportPage();
  };
  window.addEventListener('DOMContentLoaded', () => { applyEditorTheme(); ready(); }, { once: true });
  window.addEventListener('pageshow', (event) => { if (event.persisted) ready(); });
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', observeIcons, { once: true });
  else observeIcons();
  ready();
})();
