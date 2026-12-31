import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { projectSources, expandSources } from './lib/plugin-docs-sources.mjs';
import Prism from 'prismjs';
import loadLanguages from 'prismjs/components/index.js';
import { codeIcons } from '../docs/plugin-development/code-icons.js';
import { categories as widgets, guides } from '../docs/plugin-development/component-guides.js';
import { drawings } from '../docs/plugin-development/drawing-guides.js';

const categories = { ...widgets, 宿主绘制: { ...widgets.宿主绘制, ...drawings } };
import { SDK_VERSION } from '../shared/plugin-api.mjs';
import { SITE_URL } from '../src/configs/repository.js';

loadLanguages(['bash', 'json', 'typescript', 'jsx', 'tsx', 'markdown']);
const signatureGrammar = Prism.languages.extend('typescript', {
  'sdk-type': /\b[A-Z]\w*\b/,
  'sdk-root': /^sdk\b/,
});
const icons = {
  menu: 'M3 6h18M3 12h18M3 18h18',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  close: 'M6 6 18 18M18 6 6 18',
  enter: 'M20 5v8a2 2 0 0 1-2 2H4m6-6-6 6 6 6',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  moon: 'M21 13a9 9 0 0 1-10-10A9.3 9.3 0 1 0 21 13Z',
  github:
    'M12 1C5.9 1 1 6 1 12.1c0 4.9 3.1 9 7.5 10.5.55.1.75-.24.75-.53v-2.06c-3.07.67-3.72-1.3-3.72-1.3-.5-1.3-1.22-1.64-1.22-1.64-1-.68.08-.67.08-.67 1.1.08 1.69 1.14 1.69 1.14.98 1.7 2.58 1.21 3.21.92.1-.72.39-1.21.7-1.5-2.45-.28-5.02-1.24-5.02-5.5 0-1.22.43-2.22 1.14-3-.11-.28-.49-1.42.11-2.96 0 0 .93-.3 3.03 1.14a10.27 10.27 0 0 1 5.51 0c2.1-1.44 3.03-1.14 3.03-1.14.6 1.54.22 2.68.11 2.96.72.78 1.14 1.78 1.14 3 0 4.27-2.58 5.21-5.03 5.49.4.34.75 1.02.75 2.06v3.06c0 .3.2.64.76.53A11.09 11.09 0 0 0 23 12.1C23 6 18.1 1 12 1Z',
  package: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm0 20V12M3 7l9 5 9-5M7.5 4.5l9 5',
  toc: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  terminal: 'm4 5 7 7-7 7m9 0h7',
  external: 'M6 18 18 6M7 6h11v11',
  next: 'm9 6 6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  start: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14',
  build: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  layout: 'M3 4h18v16H3zM3 9h18M10 9v11',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
  ...codeIcons,
};
/** 按标识生成文档矢量图标。 */
function icon(name) {
  return (
    '<svg aria-hidden="true" class="glyph glyph-' +
    name +
    '" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" ' +
    (name === 'github'
      ? 'fill="currentColor"'
      : 'fill="none" stroke="currentColor" stroke-width="1.8"') +
    '><path d="' +
    icons[name] +
    '"/></svg>'
  );
}
const groups = [
  [
    '开始使用',
    'start',
    [
      ['index', '创建第一个插件'],
      ['scaffold', '脚手架与模板'],
      ['structure', '项目结构'],
      ['manifest', '清单与权限'],
    ],
  ],
  [
    '插件开发',
    'build',
    [
      ['commands', '命令与事件'],
      ['editor', '文档与选区'],
      ['inline-completion', '内联补全与设置'],
      ['ui', '状态栏与差异操作'],
      ['lifecycle', '生命周期'],
      ['resources', '目录、存储与请求'],
      ['integrations', '图片、任务与版本'],
      ['bridge', '视图通信与兼容'],
    ],
  ],
  [
    '界面与样式',
    'layout',
    [
      ['views', '自定义视图'],
      ['file-view', '从扩展名到预览'],
      ['presentation', '文件筛选与行尾'],
      ['locations', '工作台插槽'],
      ['agent', '编写侧栏助手'],
      ['drawing', '薄涂、蒙版与高亮'],
      ['syntax', 'Markdown 语法与分析'],
      ['blocks', '文档界面块'],
      ['styles', 'Markdown 样式'],
    ],
  ],
  [
    '发布与维护',
    'package',
    [
      ['distribution', '打包与分发'],
      ['troubleshooting', '排查问题'],
    ],
  ],
];
const guidePages = groups.flatMap(([group, , items]) =>
  items.map(([slug, title]) => ({ slug, title, group })),
);
/** 生成站内页面链接。 */
const htmlLink = (slug, title, active) =>
  '<a href="./' + slug + '.html"' + (active ? ' aria-current="page"' : '') + '>' + title + '</a>';
/** 为开发指南组织侧栏章节。 */
function guideNav(current) {
  return (
    '<nav class="side-nav">' +
    groups
      .map(
        ([group, key, items]) =>
          '<div class="nav-group">' +
          icon(key) +
          group +
          '</div>' +
          items.map(([slug, title]) => htmlLink(slug, title, current === slug)).join(''),
      )
      .join('') +
    '</nav>'
  );
}
// 仅在这里编排 API 导航顺序。标题、锚点和成员数直接取自 SDK 生成的正文。
/** 为接口参考单独生成导航。 */
function apiNav(article, escape) {
  const categories = [
    [
      '文档与编辑',
      'build',
      [
        'editor.documents',
        'editor.inlineCompletion',
        'editor.selection',
        'editor.edit',
        'editor.diff',
        'markdown.syntax',
        'languages.register',
        'ui.customEditors',
      ],
    ],
    [
      '文件与数据',
      'folder',
      [
        'workspace.files',
        'workspace.moves',
        'workspace.write',
        'storage.manage',
        'network.request',
        'clipboard.write',
      ],
    ],
    [
      '命令与界面',
      'layout',
      [
        'commands.register',
        'ui.status',
        'ui.slots',
        'ui.filePresentation',
        'ui.files',
        'ui.notifications',
        'styles.markdown',
      ],
    ],
    ['宿主与配置', 'package', ['host.theme', 'configuration.read']],
  ];
  const list = article.querySelector('#api-list');
  const cards = new Map(Array.from(list.children, (card) => [card.dataset.capability, card]));
  const sections = categories.map(([title, key, ids]) => {
    const links = ids.map((id) => {
      const card = cards.get(id);
      if (!card) throw new Error('API 导航重复或引用了未知能力 ' + id);
      cards.delete(id);
      list.append(card);
      const label = escape(card.querySelector('h3').textContent);
      const count = card.querySelectorAll('.api-member').length;
      return (
        '<a href="#' +
        escape(card.id) +
        '">' +
        label +
        '<span aria-hidden="true">' +
        count +
        '</span></a>'
      );
    });
    return (
      '<section><div class="nav-group">' +
      icon(key) +
      title +
      '</div>' +
      links.join('') +
      '</section>'
    );
  });
  if (cards.size) throw new Error('API 导航遗漏能力 ' + [...cards.keys()].join('、'));
  return (
    '<nav class="side-nav" id="api-nav" aria-label="API 参考">' +
    sections.join('') +
    '</nav><p id="api-nav-empty" hidden>没有匹配的接口。<a class="text-link" href="#api-filter">修改筛选条件</a></p>'
  );
}
/** 按分组列出组件入口。 */
function componentNav(current) {
  return (
    '<label class="search-box">' +
    icon('search') +
    '<input id="control-search" type="search" aria-label="搜索组件" placeholder="搜索组件"></label><nav class="side-nav" id="component-nav">' +
    Object.entries(categories)
      .map(
        ([title, items]) =>
          '<div class="nav-group">' +
          title +
          '</div>' +
          Object.entries(items)
            .map(([key, g]) =>
              htmlLink(
                'component-' + key,
                g.title + ' <span>' + (g.name || key) + '</span>',
                current === key,
              ),
            )
            .join(''),
      )
      .join('') +
    '</nav><p id="no-controls" hidden>没有匹配的组件</p>'
  );
}
/** 生成相邻章节的翻页链接。 */
function pager(slug) {
  const index = guidePages.findIndex((p) => p.slug === slug);
  if (index < 0) return '';
  return (
    '<nav class="pager" aria-label="章节翻页">' +
    [-1, 1]
      .map((offset) => {
        const next = guidePages[index + offset];
        if (!next) return '<span></span>';
        return (
          '<a href="./' +
          next.slug +
          '.html">' +
          icon('arrow') +
          '<span><small>' +
          (offset === 1 ? '下一章' : '上一章') +
          '</small>' +
          next.title +
          '</span></a>'
        );
      })
      .join('') +
    '</nav>'
  );
}
/** 单个文件显示路径，多文件或多种启动命令共用一组可切换的标签。 */
function addFiles(head, files) {
  const group = head.ownerDocument.createElement('span');
  const arch = files[0].dataset.arch;
  if (arch) group.dataset.arch = arch;
  head.append(group);
  if (files.length === 1) {
    group.className = 'code-path';
    group.textContent = files[0].dataset.file;
    return;
  }
  group.className = 'file-tabs';
  for (const [i, file] of files.entries()) {
    file.hidden = !!i;
    const button = head.ownerDocument.createElement('button');
    button.type = 'button';
    button.dataset.tab = i;
    button.textContent = file.dataset.file.split('/').pop();
    button.setAttribute('aria-pressed', String(!i));
    if (arch) {
      button.setAttribute('aria-label', file.dataset.file);
      button.setAttribute('data-tooltip', '');
    }
    group.append(button);
  }
}

/** 将代码转为带语法配色的标记。 */
function highlight(document) {
  for (const member of document.querySelectorAll('.api-member')) {
    for (const code of member.querySelectorAll('summary code, .api-signature code'))
      code.innerHTML = Prism.highlight(code.textContent, signatureGrammar, 'typescript');
    // 从内置文档复制的地址也能在其他设备上打开。
    const url = new URL('/docs/plugins/api.html', SITE_URL);
    url.hash = member.id;
    member
      .querySelector('.api-signature')
      .insertAdjacentHTML(
        'beforeend',
        '<button type="button" data-copy="' +
          url.href +
          '" aria-label="复制接口链接" data-tooltip>' +
          icon('link') +
          icon('check') +
          '</button>',
      );
  }
  for (const pre of document.querySelectorAll('pre[data-file]')) {
    const name = pre.dataset.file;
    const type =
      pre.dataset.lang ||
      (name === 'Terminal'
        ? 'bash'
        : name.includes('json') || name === 'Catalog entry'
          ? 'json'
          : name.endsWith('tsx')
            ? 'tsx'
            : name === 'Project'
              ? ''
              : 'typescript');
    const code = pre.textContent.trim();
    const output = type
      ? Prism.highlight(code, Prism.languages[type], type)
      : Prism.util.encode(code);
    const body = pre.hasAttribute('data-create')
      ? '<span data-arch="di">' +
        output +
        '</span><span data-arch="js">' +
        Prism.highlight(code.replace('-l ts --di', '-l js'), Prism.languages.bash, 'bash') +
        '</span>'
      : output;
    pre.innerHTML = '<code>' + body + '</code>';
  }

  // 每个示例只生成一条工具栏。连续的 JS 文件属于前一个 TS 示例。
  for (const pre of document.querySelectorAll('pre[data-file]')) {
    if (pre.closest('.code-block, .command-tabs')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    const head = document.createElement('div');
    head.className = 'code-header';
    pre.replaceWith(wrap);
    wrap.append(head, pre);
    if (pre.dataset.arch) {
      if (pre.dataset.arch !== 'di' || !wrap.nextElementSibling?.matches('pre[data-arch="js"]'))
        throw new Error('示例缺少配对的源码：' + pre.dataset.file);
      while (wrap.nextElementSibling?.matches('pre[data-arch="js"]'))
        wrap.append(wrap.nextElementSibling);
    }
    head.innerHTML = icon(pre.dataset.file === 'Terminal' ? 'terminal' : 'build');
    addFiles(head, [pre]);
    if (pre.dataset.arch) addFiles(head, wrap.querySelectorAll('pre[data-arch="js"]'));
  }
  for (const tabs of document.querySelectorAll('.command-tabs')) {
    const head = document.createElement('div');
    head.className = 'code-header';
    addFiles(head, tabs.querySelectorAll('pre'));
    tabs.classList.add('code-block');
    tabs.prepend(head);
  }
  for (const head of document.querySelectorAll('.code-header')) {
    if (head.parentElement.querySelector('pre[data-arch], pre[data-create]'))
      head.insertAdjacentHTML(
        'beforeend',
        '<div class="source-switch" role="group" aria-label="示例源码架构"><button type="button" data-choose="di" aria-pressed="true">TS + DI</button><button type="button" data-choose="js" aria-pressed="false">JavaScript</button></div>',
      );
    head.insertAdjacentHTML(
      'beforeend',
      '<button data-copy aria-label="复制代码" data-tooltip>' +
        icon('copy') +
        icon('check') +
        '</button>',
    );
  }
}

/** 为每章和每个宿主组件生成独立静态文档及共享的搜索索引。 */
export async function publishPages({ source, publish, rendered, escape }) {
  /** 确定当前章节的输出文件名。 */
  const file = (path) => readFile(resolve(source, path), 'utf8');
  const template = await file('index.template.html');
  const snippets = { ...rendered, ILLUSTRATION: await file('plugin-art.svg'), SDK_VERSION };
  for (const [key, text] of Object.entries(await projectSources()))
    snippets[key] = escape(text.trim());
  const search = [];
  const pages = [...guidePages, { slug: 'api', title: 'SDK 方法与权限', group: 'API 参考' }];
  for (const page of pages) {
    const text = (await file('chapters/' + page.slug + '.html')).replace(
      /__([A-Z_]+)__/g,
      (_, k) => snippets[k],
    );
    const { document } = new JSDOM('<article>' + text + '</article>').window;
    const article = document.querySelector('article');
    if (!article.querySelector('h1')) {
      const heading = document.createElement('h1');
      heading.textContent = page.title;
      article.prepend(heading);
    }
    for (const link of article.querySelectorAll('a[href^="https:"]')) {
      link.target = '_blank';
      link.rel = 'noopener';
    }
    article.className = 'guide';
    await expandSources(document);
    highlight(document);
    const sidebar = page.slug === 'api' ? apiNav(article, escape) : guideNav(page.slug);
    const headings = [...article.querySelectorAll('h2, .api-card, h3[id^="block-"]')];
    const outline = headings.map((node, i) => {
      if (!node.id) node.id = 'section-' + (i + 1);
      const label = (node.querySelector('h3') ?? node).textContent;
      return [node.id, label];
    });
    const url = './' + page.slug + '.html';
    const description = article.querySelector('p')?.textContent.trim().slice(0, 145) ?? page.title;
    search.push([page.group, page.title, url, description]);
    for (const [key, label] of outline) search.push([page.title, label, url + '#' + key, '']);
    for (const method of article.querySelectorAll('.api-member')) {
      search.push([
        'API',
        method.querySelector('summary code').textContent,
        url + '#' + method.id,
        [
          method.querySelector('.api-description p').textContent,
          method.closest('.api-methods').querySelector('.api-namespace')?.textContent,
        ]
          .filter(Boolean)
          .join(' '),
      ]);
    }
    await emit({
      ...page,
      article: article.outerHTML,
      description,
      sidebar,
      outline: page.slug === 'api' ? [] : outline,
    });
    document.defaultView.close();
  }
  const catalog = Object.entries(categories);
  const listing = catalog
    .map(
      ([group, items], i) =>
        '<section><h2 id="group-' +
        i +
        '">' +
        group +
        '</h2>' +
        Object.entries(items)
          .map(
            ([key, d]) =>
              '<a class="component-row" href="./component-' +
              key +
              '.html"><strong>' +
              d.title +
              ' <code>' +
              (d.name || key) +
              '</code></strong><span>' +
              escape(d.description.split('。')[0]) +
              '</span>' +
              icon('next') +
              '</a>',
          )
          .join('') +
        '</section>',
    )
    .join('');
  await emit({
    slug: 'components',
    group: '组件参考',
    title: '组件总览',
    article:
      '<article class="guide"><h1>组件总览</h1><p>插件可以使用 ' +
      Object.keys(guides).length +
      ' 个 JSX / TSX 组件和 ' +
      Object.keys(drawings).length +
      ' 个宿主绘制示例。选择一项查看实际效果、配置和交互数据。</p>' +
      listing +
      '</article>',
    outline: catalog.map(([group], i) => ['group-' + i, group]),
  });
  for (const [group, items] of catalog) {
    for (const [name, d] of Object.entries(items)) {
      const title = d.title + ' ' + (d.name || name);
      search.push([group, title, './component-' + name + '.html', d.description]);
      await emit({
        slug: 'component-' + name,
        component: name,
        title,
        group,
        description: d.description,
        article: '<div id="catalog-entry" data-name="' + name + '"></div>',
        outline: d.name
          ? [
              ['demo', '渲染预览'],
              ['props', '接入代码'],
              ['events', '使用说明'],
            ]
          : [
              ['demo', '交互示例'],
              ['props', '属性'],
              ['events', '操作回调'],
            ],
      });
    }
  }
  await publish('docs-theme.js', await file('docs-theme.js'));
  const script = await file('plugin-docs.js');
  await publish(
    'plugin-docs.js',
    script.replace("JSON.parse('__SEARCH_INDEX__')", () => JSON.stringify(search)),
  );
  /** 组装页面并交给发布步骤。 */
  async function emit({ slug, group, title, description, component, article, sidebar, outline }) {
    const section =
      component || slug === 'components' ? 'components' : slug === 'api' ? 'api' : 'index';
    const nav = [
      ['index', '开发指南'],
      ['components', '组件'],
      ['api', 'API 参考'],
    ]
      .map(([key, label]) =>
        htmlLink(
          key,
          label + (section === key ? '<span class="tab-marker" aria-hidden="true"></span>' : ''),
          section === key,
        ),
      )
      .join('');
    const parent =
      section === 'components'
        ? htmlLink('components', '组件参考')
        : section === 'api'
          ? htmlLink('api', 'API 参考')
          : htmlLink('index', '开发指南');
    const fields = {
      NAV: nav,
      PAGE: slug,
      TITLE: escape(title),
      DESCRIPTION: escape(description ?? title),
      ARTICLE: article,
      SDK_VERSION,
      EXTRA_HEAD: component
        ? '<link rel="stylesheet" href="./components.css"><script defer src="./components.js"></script>'
        : '',
      SIDEBAR: sidebar ?? componentNav(component),
      CRUMBS:
        parent + icon('next') + escape(slug === 'components' || section === 'api' ? title : group),
      OUTLINE_TITLE: section === 'api' ? '本组成员' : '本页目录',
      OUTLINE: outline
        .map(([id, label]) => '<a href="#' + id + '">' + escape(label) + '</a>')
        .join(''),
      PAGER: pager(slug),
    };
    await publish(
      slug + '.html',
      template
        .replace(/__([A-Z_]+|ICON_[a-z]+)__/g, (_, key) =>
          key.startsWith('ICON_') ? icon(key.slice(5)) : fields[key],
        )
        .replace(/^[ \t]+$/gm, ''),
    );
  }
}
