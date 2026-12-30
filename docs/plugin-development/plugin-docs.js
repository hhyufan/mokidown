(() => {
  const index = JSON.parse('__SEARCH_INDEX__');
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const page = document.body.dataset.page;
  const params = new URLSearchParams(location.search);
  const embedded = window.parent !== window;
  if (params.get('transparent') === '1') root.dataset.embedded = 'true';
  function localUrl(href) {
    const url = new URL(href, location.href);
    for (const key of ['theme', 'transparent'])
      if (params.has(key)) url.searchParams.set(key, params.get(key));
    return url.href;
  }
  // 兼容旧的章节书签、方法重载和组件分享链接。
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
  function theme(value) {
    const dark = value === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    themeButton.setAttribute('aria-pressed', String(dark));
    if (embedded)
      window.parent.postMessage(
        { type: 'mokidown:preview-scheme', theme: root.dataset.theme, scheme: root.dataset.theme },
        '*',
      );
  }
  let initial = params.get('theme');
  try {
    initial ||= localStorage.getItem('mokidown-home-theme');
  } catch {
    /* 内嵌页可能没有本地存储权限。 */
  }
  theme(initial || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  themeButton.onclick = () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    theme(next);
    try {
      localStorage.setItem('mokidown-home-theme', next);
    } catch {
      /* 内嵌页可能没有本地存储权限。 */
    }
    if (params.has('theme')) {
      params.set('theme', next);
      preservePreferences();
    }
  };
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
  function menu(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('scrim').hidden = !open;
    $('menu-toggle').setAttribute('aria-expanded', String(open));
  }
  $('menu-toggle').onclick = () => menu($('scrim').hidden);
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
  const dialog = $('search-dialog'),
    search = $('docs-search'),
    results = $('search-results');
  let selected = 0;
  function choose(position) {
    const items = results.querySelectorAll('a');
    if (!items.length) return;
    selected = (position + items.length) % items.length;
    items.forEach((a, i) => a.classList.toggle('chosen', i === selected));
    items[selected].scrollIntoView?.({ block: 'nearest' });
  }
  function searchDocs() {
    const words = search.value.toLowerCase().trim().split(/\s+/);
    const score = ([group, label, , note]) =>
      words.reduce((sum, q) => {
        const value = label.toLowerCase();
        return (
          sum +
          (value === q
            ? 9
            : value.startsWith(q)
              ? 6
              : value.includes(q)
                ? 4
                : (group + ' ' + note).toLowerCase().includes(q)
                  ? 1
                  : -Infinity)
        );
      }, 0);
    const matches = index
      .filter((item) => score(item) > 0)
      .sort((a, b) => score(b) - score(a))
      .slice(0, 12);
    results.replaceChildren();
    for (const [group, label, href] of matches) {
      const a = document.createElement('a'),
        type = document.createElement('small');
      type.textContent = group;
      a.append(type, document.createTextNode(label));
      a.href = localUrl(href);
      a.onclick = () => dialog.close();
      results.append(a);
    }
    if (!matches.length)
      results.textContent = '没有找到结果。试试「权限」、Button 或 editor.read。';
    choose(0);
  }
  function openSearch() {
    menu(false);
    dialog.showModal();
    search.focus();
    search.select();
    searchDocs();
  }
  $('search-open').onclick = openSearch;
  if (/Mac|iPhone/.test(navigator.platform))
    $('search-open').querySelector('kbd').textContent = '⌘ K';
  $('search-close').onclick = () => dialog.close();
  dialog.onclick = (event) => {
    if (event.target === dialog) dialog.close();
  };
  search.oninput = searchDocs;
  search.onkeydown = (event) => {
    if (event.key === 'Enter') {
      results.querySelector('.chosen')?.click();
      event.preventDefault();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      choose(selected + (event.key === 'ArrowDown' ? 1 : -1));
      event.preventDefault();
    }
  };
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') menu(false);
    if (event.target.isContentEditable || /input|textarea|select/i.test(event.target.tagName))
      return;
    if (
      event.key === '/' ||
      ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')
    ) {
      event.preventDefault();
      openSearch();
    }
  });
  const controlSearch = $('control-search');
  if (controlSearch)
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
  const atBottom = () =>
    content.scrollTop > 0 && content.scrollTop + content.clientHeight >= content.scrollHeight - 1;
  const links = [...(apiNav || outline).querySelectorAll('a')];
  const targetOf = (link) => $(link.hash.slice(1));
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
        link.title = row.querySelector('summary code').textContent;
        link.textContent = row.dataset.member.split('.').at(-1);
        const variants = rows.filter((other) => other.dataset.member === row.dataset.member);
        if (variants.length > 1) link.textContent += ' · ' + (variants.indexOf(row) + 1);
        outline.append(link);
      }
    }
  }
  let pending;
  let currentGroup;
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
  const schedule = () => {
    pending ??= requestAnimationFrame(update);
  };
  content.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  new ResizeObserver(schedule).observe(content.querySelector('article, #catalog-entry'));
  schedule();
  const filter = $('api-filter');
  if (filter && apiNav) {
    filter.oninput = () => {
      const q = filter.value.trim().toLowerCase();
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
      schedule();
    };
  }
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
  for (const tabs of document.querySelectorAll('.command-tabs')) {
    for (const button of tabs.querySelectorAll('[data-tab]'))
      button.onclick = () => {
        tabs
          .querySelectorAll('[data-tab]')
          .forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        tabs
          .querySelectorAll('pre')
          .forEach((block, i) => (block.hidden = i !== Number(button.dataset.tab)));
      };
  }
  for (const button of document.querySelectorAll('[data-copy]')) {
    const label = button.getAttribute('aria-label');
    let timer;
    button.onclick = async () => {
      const url = button.dataset.copy;
      const code = button.closest('.code-block')?.querySelector('pre:not([hidden]) code');
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(url || code.textContent);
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
