(() => {
  const index = JSON.parse('__SEARCH_INDEX__');
  /** 按标识查找文档控件。 */
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const page = document.body.dataset.page;
  const params = new URLSearchParams(location.search);
  // 新页沿用上次选择，点击只更新当前代码块，便于并排阅读两种架构。
  for (const block of document.querySelectorAll('.code-block')) {
    const choices = block.querySelectorAll('[data-choose]');
    if (!choices.length) continue;
    /** 在本块内同步文件名、命令参数和选中状态，保留各文件标签的选择。 */
    function selectSource(source) {
      block.dataset.source = source;
      for (const button of choices)
        button.setAttribute('aria-pressed', String(button.dataset.choose === source));
    }
    selectSource(root.dataset.source || 'di');
    for (const button of choices)
      button.addEventListener('click', () => {
        selectSource(button.dataset.choose);
        try {
          localStorage.setItem('mokidown-docs-source', button.dataset.choose);
        } catch {
          // 浏览器禁用存储时仍允许切换当前代码块。
        }
      });
  }
  const embedded = window.parent !== window;
  /** 在站内跳转时保留宿主显示参数。 */
  function localUrl(href) {
    const url = new URL(href, location.href);
    for (const key of ['theme', 'transparent'])
      if (params.has(key)) url.searchParams.set(key, params.get(key));
    return url.href;
  }
  // 兼容旧的章节书签、方法重载和组件分享链接。
  /** 将旧版锚点映射到独立章节。 */
  function legacy() {
    const hash = location.hash.slice(1);
    if (page === 'components' && hash) {
      const link = index.find(([, , href]) => href === './component-' + hash + '.html');
      if (link) {
        location.replace(localUrl(link[2]));
        return true;
      }
    }
    if (page !== 'index') return false;
    const chapter = [
      'structure',
      'manifest',
      'editor',
      'ui',
      'blocks',
      'styles',
      'lifecycle',
      'distribution',
      'troubleshooting',
      'api',
    ].find((id) => id === hash);
    const target = chapter
      ? chapter + '.html'
      : hash === 'components'
        ? 'views.html'
        : /^(api-|cap-)/.test(hash)
          ? 'api.html#' + hash
          : hash.startsWith('block-')
            ? 'blocks.html#' + hash
            : '';
    if (target) {
      location.replace(localUrl('./' + target));
      return true;
    }
    return false;
  }
  if (legacy()) return;

  const themeButton = $('theme-toggle');
  themeButton.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
  /** 切换文档配色并更新主题偏好。 */
  themeButton.onclick = () => {
    if (root.dataset.mokiPreviewTheme) return;
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    themeButton.setAttribute('aria-pressed', String(next === 'dark'));
    try {
      localStorage.setItem('mokidown-home-theme', next);
    } catch {
      /* 浏览器可能限制本地存储。 */
    }
    if (params.has('theme')) {
      params.set('theme', next);
      preservePreferences();
      const address = new URL(location.href);
      address.searchParams.set('theme', next);
      history.replaceState(history.state, '', address.href);
    }
  };
  /** 把当前阅读偏好带到目标链接。 */
  function preservePreferences() {
    if (!params.has('theme') && !params.has('transparent')) return;
    for (const a of document.querySelectorAll('a[href*=".html"]')) {
      const url = new URL(a.href, location.href);
      if (
        url.origin === location.origin &&
        url.pathname.startsWith(new URL('./', location.href).pathname)
      )
        a.href = localUrl(a.href);
    }
  }
  preservePreferences();
  /** 切换窄屏目录和遮罩。 */
  function menu(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('scrim').hidden = !open;
    $('menu-toggle').setAttribute('aria-expanded', String(open));
  }
  /** 反转移动目录的展开状态。 */
  $('menu-toggle').onclick = () => menu($('scrim').hidden);
  /** 点按遮罩关闭侧栏。 */
  $('scrim').onclick = () => menu(false);
  document.addEventListener('click', (event) => {
    const a = event.target.closest('a[href]');
    if (!a) return;
    menu(false);
    const url = new URL(a.href, location.href);
    // 站内章节留在当前文档标签，外部链接仍由编辑器的链接偏好处理。
    if (
      embedded &&
      url.origin === location.origin &&
      url.pathname.startsWith(new URL('./', location.href).pathname) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey
    )
      event.stopPropagation();
    if (a.getAttribute('href').startsWith('./') && url.pathname.endsWith('.html'))
      a.href = localUrl(a.href);
  });
  const active = $('sidebar').querySelector('.side-nav [aria-current]');
  if (active)
    $('sidebar').scrollTop = Math.max(0, active.offsetTop - $('sidebar').clientHeight + 105);

  // 同页切换只移动一根滑条，首次展开、字体加载和容器宽度变化时重新测量。
  for (const strip of document.querySelectorAll('.file-tabs, .search-scopes')) {
    const marker = document.createElement('span');
    marker.className = 'tab-marker';
    marker.setAttribute('aria-hidden', 'true');
    strip.append(marker);
    /** 将导航指示条对齐当前选项。 */
    function align() {
      const button = strip.querySelector('[aria-pressed="true"]');
      if (!button?.offsetWidth) return;
      marker.style.transform = 'translateX(' + button.offsetLeft + 'px)';
      marker.style.width = button.offsetWidth + 'px';
      if (!marker.classList.contains('is-ready')) {
        marker.getBoundingClientRect();
        marker.classList.add('is-ready');
      }
    }
    const observer = new ResizeObserver(align);
    for (const button of strip.querySelectorAll('button[aria-pressed]')) observer.observe(button);
    new MutationObserver(align).observe(strip, {
      subtree: true,
      attributeFilter: ['aria-pressed'],
    });
    observer.observe(strip);
    align();
  }

  // 静态章节复用宿主 Tooltip 的样式和箭头，整页只挂载一个提示节点。
  /** 为文档操作统一绑定提示气泡。 */
  function setupTooltips() {
    const tip = document.createElement('div');
    const arrow = document.createElement('div');
    const label = document.createElement('div');
    tip.id = 'docs-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    arrow.className = 'moki-ui-tooltip-arrow';
    label.className = 'moki-ui-tooltip-inner';
    tip.append(arrow, label);
    document.body.append(tip);
    let owner, delay;
    const observer = new MutationObserver(place);

    /** 撤下气泡并取消待显示的提示。 */
    function hide() {
      clearTimeout(delay);
      observer.disconnect();
      owner?.removeAttribute('aria-describedby');
      owner = null;
      tip.hidden = true;
    }

    /** 根据目标边界为气泡选择可见位置。 */
    function place() {
      if (!owner?.getClientRects().length) return hide();
      label.textContent = owner.dataset.tooltip || owner.getAttribute('aria-label');
      const rect = owner.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      tip.className = 'moki-ui-tooltip';
      tip.hidden = false;
      const above = rect.top >= tip.offsetHeight + 14;
      const x = Math.max(
        8,
        Math.min(center - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 8),
      );
      tip.classList.add('moki-ui-tooltip-placement-' + (above ? 'top' : 'bottom'));
      tip.style.left = x + 'px';
      tip.style.top = (above ? rect.top - tip.offsetHeight - 9 : rect.bottom + 9) + 'px';
      arrow.style.left = Math.max(9, Math.min(center - x, tip.offsetWidth - 9)) + 'px';
      owner.setAttribute('aria-describedby', tip.id);
    }

    /** 展示当前控件的操作说明。 */
    function show(event) {
      if (event.pointerType === 'touch') return;
      const target = event.target.closest('[data-tooltip]');
      if (!target || target === owner) return;
      hide();
      owner = target;
      delay = setTimeout(() => {
        observer.observe(owner, { attributeFilter: ['aria-label', 'data-tooltip'] });
        place();
      }, 100);
    }
    document.addEventListener('pointerover', show);
    document.addEventListener('pointerout', (event) => {
      if (owner?.contains(event.target) && !owner.contains(event.relatedTarget)) hide();
    });
    document.addEventListener('focusin', (event) => {
      if (event.target.matches(':focus-visible')) show(event);
    });
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hide();
    });
    document.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('pagehide', hide);
  }
  setupTooltips();

  /** 连接搜索框、分类筛选和键盘导航。 */
  function setupSearch() {
    const box = $('doc-search'),
      field = $('docs-search'),
      panel = $('search-panel');
    const results = $('search-results'),
      trigger = $('search-open'),
      clear = $('search-clear');
    const scopes = box.querySelectorAll('[data-scope]');
    const kinds = {
      guide: ['指南', 'start'],
      component: ['组件', 'package'],
      api: ['API', 'build'],
    };
    const entries = index.map(([group, label, href, note]) => {
      const kind = href.startsWith('./api.html')
        ? 'api'
        : href.startsWith('./component-')
          ? 'component'
          : 'guide';
      const title = label.toLowerCase();
      return {
        group,
        label,
        href,
        note,
        kind,
        title,
        text: (group + ' ' + note + ' ' + kinds[kind][0]).toLowerCase(),
      };
    });
    let selected = -1;
    let scope = 'all';

    /** 移动选中项并确保结果可见。 */
    function choose(position, scroll = true) {
      const items = results.children;
      if (!items.length) return;
      items[selected]?.setAttribute('aria-selected', 'false');
      selected = (position + items.length) % items.length;
      const current = items[selected];
      current.setAttribute('aria-selected', 'true');
      field.setAttribute('aria-activedescendant', current.id);
      if (scroll) current.scrollIntoView?.({ block: 'nearest' });
    }

    const glyphs = [...$('search-icons').content.children];
    /** 为搜索分类选择对应的图形。 */
    function icon(name) {
      return glyphs.find((svg) => svg.classList.contains('glyph-' + name)).cloneNode(true);
    }

    // 用文本节点分段标记命中词，查询内容不作为 HTML 或正则表达式执行。
    /** 标记搜索结果中的命中片段。 */
    function highlight(element, text, words) {
      const lower = text.toLowerCase();
      let offset = 0;
      while (offset < text.length) {
        let position = text.length,
          length = 0;
        for (const word of words) {
          const next = lower.indexOf(word, offset);
          if (next >= 0 && (next < position || (next === position && word.length > length))) {
            position = next;
            length = word.length;
          }
        }
        element.append(text.slice(offset, position));
        if (!length) break;
        const mark = document.createElement('mark');
        mark.textContent = text.slice(position, position + length);
        element.append(mark);
        offset = position + length;
      }
    }

    /** 按关键词和分类重建结果列表。 */
    function render() {
      const query = field.value.trim().toLowerCase();
      const words = query ? query.split(/\s+/) : [];
      const matches = [];
      for (const entry of entries) {
        if (scope !== 'all' && scope !== entry.kind) continue;
        const { title, text, href } = entry;
        if (
          !query &&
          scope === 'all' &&
          ![
            './index.html',
            './scaffold.html',
            './manifest.html',
            './component-Button.html',
            './api.html',
          ].includes(href)
        )
          continue;
        if (!query && scope !== 'all' && href.includes('#') && !href.includes('#api-')) continue;
        let score = 0;
        for (const word of words) {
          if (title === word) score += 20;
          else if (title.startsWith(word) || title.includes('.' + word)) score += 12;
          else if (title.includes(word)) score += 8;
          else if (text.includes(word)) score += 2;
          else {
            score = -1;
            break;
          }
        }
        if (score >= 0) matches.push({ entry, score });
      }
      matches.sort((a, b) => b.score - a.score);
      selected = -1;
      field.removeAttribute('aria-activedescendant');
      results.replaceChildren();
      results.scrollTop = 0;
      clear.hidden = !field.value;
      $('search-count').textContent =
        !query && scope === 'all' ? '快速访问' : matches.length + ' 条结果';
      $('search-empty').hidden = matches.length !== 0;
      for (const [i, { entry }] of matches.entries()) {
        const { label, group, href, note, kind } = entry;
        const row = document.createElement('a');
        row.href = localUrl(href);
        row.id = 'search-hit-' + i;
        row.tabIndex = -1;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        row.dataset.kind = kind;
        const body = document.createElement('span'),
          name = document.createElement('strong');
        const description = document.createElement('small');
        highlight(name, label, words);
        const context = group === 'API' ? note : [group, note].filter(Boolean).join(' · ');
        const start = Math.max(
          0,
          context
            .toLowerCase()
            .indexOf(words.find((word) => context.toLowerCase().includes(word)) || '') - 16,
        );
        highlight(description, (start ? '…' : '') + context.slice(start, start + 110), words);
        body.append(name, description);
        const category = document.createElement('span');
        category.className = 'search-kind';
        category.textContent = kinds[kind][0];
        row.append(icon(kinds[kind][1]), body, category, icon('enter'));
        /** 随指针移动切换当前候选项。 */
        row.onpointermove = (event) => {
          if (event.pointerType === 'mouse' && selected !== i) choose(i, false);
        };
        /** 打开命中的文档位置。 */
        row.onclick = () => close();
        results.append(row);
      }
      choose(0, false);
    }

    /** 展开搜索列表并同步候选项。 */
    function open() {
      if (!panel.hidden) return;
      menu(false);
      box.classList.add('is-open');
      panel.hidden = false;
      for (const control of [field, trigger]) control.setAttribute('aria-expanded', 'true');
      render();
    }
    /** 收起搜索列表并清理选中状态。 */
    function close(restore = false) {
      if (panel.hidden) return;
      panel.hidden = true;
      box.classList.remove('is-open');
      for (const control of [field, trigger]) control.setAttribute('aria-expanded', 'false');
      field.removeAttribute('aria-activedescendant');
      if (box.contains(document.activeElement)) document.activeElement.blur();
      if (restore && trigger.getClientRects().length) trigger.focus();
    }
    /** 将焦点转到搜索输入框。 */
    function focus() {
      open();
      field.focus({ preventScroll: true });
      field.select();
    }
    if (/Mac|iPhone/.test(navigator.platform)) box.querySelector('kbd').textContent = '⌘ K';
    trigger.onclick = focus;
    /** 从顶栏入口展开文档搜索。 */
    box.querySelector('.search-input').onclick = (event) => {
      if (!event.target.closest('button')) field.focus();
    };
    /** 从窄屏搜索返回文档。 */
    $('search-close').onclick = () => close(true);
    /** 清空搜索词后刷新列表。 */
    clear.onclick = () => {
      field.value = '';
      field.focus();
      render();
    };
    field.onfocus = field.onclick = open;
    /** 输入变化时重新匹配文档。 */
    field.oninput = () => (panel.hidden ? open() : render());
    for (const button of scopes)
      /** 切换检索范围并刷新选中样式。 */
      button.onclick = () => {
        scope = button.dataset.scope;
        for (const item of scopes) item.setAttribute('aria-pressed', String(button === item));
        field.focus({ preventScroll: true });
        render();
      };
    /** 在面板内操作时保持搜索焦点。 */
    panel.onmousedown = (event) => {
      if (!event.target.closest('button')) event.preventDefault();
    };
    document.addEventListener('pointerdown', (event) => {
      if (!box.contains(event.target)) close();
    });
    box.addEventListener('focusout', () => {
      requestAnimationFrame(() => {
        if (!box.contains(document.activeElement)) close();
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        menu(false);
        if (!panel.hidden) {
          event.preventDefault();
          close(true);
        }
        return;
      }
      if (event.target === field && !panel.hidden) {
        if (event.key === 'Enter') {
          event.preventDefault();
          results.children[selected]?.click();
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          choose(selected + (event.key === 'ArrowDown' ? 1 : -1));
          return;
        }
      }
      if (
        event.target.isContentEditable ||
        (event.target !== field && /input|textarea|select/i.test(event.target.tagName))
      )
        return;
      if (
        (event.key === '/' && event.target !== field) ||
        ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')
      ) {
        event.preventDefault();
        focus();
      }
    });
  }
  setupSearch();
  const controlSearch = $('control-search');
  if (controlSearch)
    /** 按控件名称筛选组件目录。 */
    controlSearch.oninput = () => {
      const nav = $('component-nav');
      const query = controlSearch.value.trim().toLowerCase();
      for (const link of nav.querySelectorAll('a'))
        link.hidden = !link.textContent.toLowerCase().includes(query);
      for (const heading of nav.querySelectorAll('.nav-group')) {
        let item = heading.nextElementSibling;
        while (item?.hidden && item.matches('a')) item = item.nextElementSibling;
        heading.hidden = !item?.matches('a');
      }
      $('no-controls').hidden = !nav.querySelector('a:not([hidden])');
      for (const row of document.querySelectorAll('.component-row'))
        row.hidden = !row.querySelector('strong').textContent.toLowerCase().includes(query);
      for (const section of document.querySelectorAll('.guide section'))
        section.hidden = !section.querySelector('.component-row:not([hidden])');
    };
  const apiNav = $('api-nav');
  const outline = $('page-outline');
  const content = $('content');
  /** 判断正文容器是否滚动到底部。 */
  const atBottom = () =>
    content.scrollTop > 0 && content.scrollTop + content.clientHeight >= content.scrollHeight - 1;
  const links = [...(apiNav || outline).querySelectorAll('a')];
  /** 解析页内链接对应的正文节点。 */
  const targetOf = (link) => $(link.hash.slice(1));
  /** 同步目录项的当前位置标记。 */
  function markCurrent(container, link, scroller = container) {
    const previous = container.querySelector('[aria-current]');
    if (previous === link) return;
    previous?.removeAttribute('aria-current');
    if (!link) return;
    link.setAttribute('aria-current', 'location');
    // 只滚动目录自身，避免正文随高亮跳动。
    const box = scroller.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.bottom > box.bottom) scroller.scrollTop += item.bottom - box.bottom + 16;
    else if (item.top < box.top) scroller.scrollTop += item.top - box.top - 16;
  }
  /** 根据视口中的章节定位活动链接。 */
  function currentLink(items, fallback) {
    const bottom = atBottom();
    const threshold = content.getBoundingClientRect().top + 72;
    const hashTarget = bottom && $(location.hash.slice(1));
    const atAnchor =
      hashTarget && !hashTarget.closest('[hidden]') && hashTarget.getBoundingClientRect().top >= 0;
    let current;
    for (const link of items) {
      const target = targetOf(link);
      if (!target || link.hidden) continue;
      const top = target.getBoundingClientRect().top;
      if (atAnchor && target.contains(hashTarget)) return link;
      if (top < threshold || (bottom && !atAnchor) || (fallback && !current)) current = link;
    }
    return current;
  }
  // 同一权限下可以有多个 SDK 命名空间。每个签名保留自己的深链接。
  /** 列出当前接口分组的方法入口。 */
  function renderMembers(card) {
    outline.replaceChildren();
    outline.previousElementSibling.hidden = !card;
    if (!card) return;
    for (const section of card.querySelectorAll('.api-methods:not([hidden])')) {
      const name = document.createElement('strong');
      name.textContent = section.querySelector('.api-namespace code')?.textContent || 'sdk';
      outline.append(name);
      const rows = [...section.querySelectorAll('.api-member')];
      for (const row of rows) {
        if (row.hidden) continue;
        const link = document.createElement('a');
        link.href = '#' + row.id;
        link.dataset.tooltip = row.querySelector('summary code').textContent;
        link.textContent = row.dataset.member.split('.').at(-1);
        const variants = rows.filter((other) => other.dataset.member === row.dataset.member);
        if (variants.length > 1) link.textContent += ' · ' + (variants.indexOf(row) + 1);
        outline.append(link);
      }
    }
  }
  let pending;
  let currentGroup;
  /** 按正文滚动位置同步两侧目录。 */
  function update() {
    pending = null;
    if (!apiNav) {
      for (const link of links) link.hidden = !!targetOf(link)?.closest('[hidden]');
      markCurrent(outline, currentLink(links, true));
      return;
    }
    const current = currentLink(links, true);
    if (current !== currentGroup) {
      currentGroup = current;
      renderMembers(current && targetOf(current));
    }
    markCurrent(apiNav, current, $('sidebar'));
    markCurrent(outline, currentLink(outline.querySelectorAll('a'), false));
  }
  /** 将连续的滚动更新合并到下一帧。 */
  const schedule = () => {
    pending ??= requestAnimationFrame(update);
  };
  content.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  new ResizeObserver(schedule).observe(content.querySelector('article, #catalog-entry'));
  schedule();
  const filter = $('api-filter');
  if (filter && apiNav) {
    /** 按输入内容过滤方法列表。 */
    filter.oninput = () => {
      const q = filter.value.trim().toLowerCase();
      /** 检查接口条目能否匹配检索词。 */
      const matches = (text) => text.toLowerCase().includes(q);
      for (const link of links) {
        const card = targetOf(link);
        const all = matches(
          card.dataset.capability +
            ' ' +
            card.querySelector('.api-card-header').textContent +
            ' ' +
            card.querySelector('p').textContent,
        );
        for (const section of card.querySelectorAll('.api-methods')) {
          const group = all || matches(section.querySelector('.api-namespace')?.textContent || '');
          for (const row of section.querySelectorAll('.api-member'))
            row.hidden = !group && !matches(row.textContent);
          section.hidden = !section.querySelector('.api-member:not([hidden])');
        }
        const count = card.querySelectorAll('.api-member:not([hidden])').length;
        card.hidden = link.hidden = count === 0;
        link.querySelector('span').textContent = count;
      }
      for (const group of apiNav.querySelectorAll('section'))
        group.hidden = !group.querySelector('a:not([hidden])');
      const hasResults = links.some((link) => !link.hidden);
      apiNav.hidden = !hasResults;
      $('api-empty').hidden = $('api-nav-empty').hidden = hasResults;
      currentGroup = null;
      // 两栏同步换组，避免筛选后仍能点到上一组的方法。
      if (pending != null) cancelAnimationFrame(pending);
      update();
    };
  }
  /** 展开目标签名并滚动到对应位置。 */
  function jump() {
    if (legacy()) return;
    const target = $(location.hash.slice(1));
    if (!target) return;
    if (target.matches('.api-member, .api-card')) {
      if (target.closest('[hidden]') && filter?.oninput) {
        filter.value = '';
        filter.oninput();
      }
      if (target.matches('.api-member')) target.open = true;
      target.scrollIntoView({ behavior: 'instant' });
      schedule();
    }
  }
  if (apiNav)
    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[href]');
      if (link && link.hash && link.href === location.href && !event.ctrlKey && !event.metaKey)
        jump();
    });
  jump();
  // 首次定位到页尾时，字体加载可能让正文重新换行，浏览器不再停在底部。
  // 仅在原锚点未变且用户没有滚走时校正一次。
  if (apiNav && location.hash && document.fonts) {
    const anchor = $(location.hash.slice(1));
    if (anchor && atBottom()) {
      const initialTop = anchor.getBoundingClientRect().top;
      document.fonts.ready.then(() => {
        if (
          anchor.id === location.hash.slice(1) &&
          Math.abs(anchor.getBoundingClientRect().top - initialTop) < 32
        )
          anchor.scrollIntoView({ behavior: 'instant' });
      });
    }
  }
  window.addEventListener('hashchange', jump);
  window.addEventListener('pageshow', () => {
    filter?.oninput?.();
    schedule();
  });
  for (const tabs of document.querySelectorAll('.file-tabs')) {
    for (const button of tabs.querySelectorAll('[data-tab]'))
      /** 切换代码示例的可见面板。 */
      button.onclick = () => {
        tabs
          .querySelectorAll('[data-tab]')
          .forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        tabs
          .closest('.code-block')
          .querySelectorAll(tabs.dataset.arch ? 'pre[data-arch=js]' : 'pre')
          .forEach((block, i) => (block.hidden = i !== Number(button.dataset.tab)));
      };
  }
  for (const button of document.querySelectorAll('[data-copy]')) {
    const label = button.getAttribute('aria-label');
    let timer;
    /** 复制链接或当前面板中的源码。 */
    button.onclick = async () => {
      const url = button.dataset.copy;
      const block = button.closest('.code-block');
      const panel =
        block?.querySelector('pre[data-arch="' + block.dataset.source + '"]:not([hidden])') ||
        block?.querySelector('pre:not([hidden])');
      const code = panel?.querySelector('code');
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(url || code.innerText);
        button.classList.add('copied');
        button.setAttribute('aria-label', url ? '已复制链接' : '已复制');
      } catch {
        if (url) {
          const input = document.createElement('input');
          input.readOnly = true;
          input.value = url;
          input.setAttribute('aria-label', '接口链接，按复制快捷键复制');
          const signature = button.previousElementSibling;
          signature.replaceWith(input);
          /** 失去焦点后恢复输入框的展示状态。 */
          input.onblur = () => input.replaceWith(signature);
          input.select();
          return;
        }
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        button.setAttribute('aria-label', '已选中代码');
      }
      timer = setTimeout(() => {
        button.classList.remove('copied');
        button.setAttribute('aria-label', label);
      }, 1600);
    };
  }
})();
