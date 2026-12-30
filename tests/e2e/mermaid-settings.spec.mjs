import { test, expect } from '@playwright/test';
import { diagrams as chartSamples } from '../fixtures/mermaid-diagrams.mjs';

const flowchart = 'flowchart LR\n  A[Open] --> B{Unsaved changes?}\n  B -->|Yes| C[Save]';
/** 构造包含测试图表的代码围栏。 */
const diagramFence = (source) => `\`\`\`mermaid\n${source}\n\`\`\``;

/** 切换应用主题并等待图表样式同步。 */
async function setAppTheme(page, theme) {
  await page.evaluate(async (value) => {
    const { default: themeStore } = await import('/src/store/useThemeStore.js');
    themeStore.getState().setTheme(value);
  }, theme);
}

/** 在图表设置中选择指定选项。 */
async function selectOption(page, field, option) {
  await page.getByRole('combobox', { name: field }).fill(option);
  await page.locator('.moki-ui-select-dropdown:not(.moki-ui-select-dropdown-hidden)')
    .getByText(option, { exact: true }).click();
}

/** 核对预览连线与参考路径的一致性。 */
async function expectReferenceRoute(svg) {
  const bypass = svg.locator('path.edge[data-from="B"][data-to="D"]');
  await expect(bypass).toHaveAttribute('d', /^M[^Q]+Q[^Q]+Q[^Q]+Q[^Q]+Q[^Q]+H/);
  const yes = await svg.locator('.edge-label[data-to="C"] rect:not(.edge-label-halo)').boundingBox();
  const no = await svg.locator('.edge-label[data-to="D"] rect:not(.edge-label-halo)').boundingBox();
  expect(Math.abs(yes.x + yes.width / 2 - no.x - no.width / 2)).toBeLessThan(1);
  expect(no.y).toBeGreaterThan(yes.y + yes.height);

  const saveCenterY = await svg.locator('.node[data-id="C"]').evaluate((node) => {
    const box = node.querySelector(':scope > rect');
    const center = box
      ? Number(box.getAttribute('y')) + Number(box.getAttribute('height')) / 2
      : Number(node.querySelector('text[y]').getAttribute('y'));
    return new DOMPoint(0, center).matrixTransform(node.getScreenCTM()).y;
  });
  const ports = await svg.locator('path.edge[data-to="C"], path.edge[data-from="C"]').evaluateAll(
    (paths) => paths.map((path) => {
      const length = path.dataset.to === 'C' ? path.getTotalLength() : 0;
      return path.getPointAtLength(length).matrixTransform(path.getScreenCTM()).y;
    }),
  );
  expect(ports).toHaveLength(2);
  for (const y of ports) expect(Math.abs(y - saveCenterY)).toBeLessThan(0.5);
}

/** 检查图表边界是否完整落入画布。 */
async function expectFullCanvas(preview) {
  const canvas = preview.locator('.snapshot-modal__canvas-scroll');
  await expect.poll(() => canvas.evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeLessThanOrEqual(1);
}

/** 验证同一预览没有重复叠加背板。 */
async function expectOneBackdrop(surface, diagram, pattern) {
  await expect(surface).toHaveAttribute('data-mermaid-backdrop', pattern);
  const background = { none: 'none', dots: /^radial-gradient/, blueprint: /^linear-gradient/ }[pattern];
  await expect(surface).toHaveCSS('background-image', background);
  await expect.poll(() => surface.evaluate((node) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = getComputedStyle(node).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const alpha = ctx.getImageData(0, 0, 1, 1).data[3];
    return alpha > 0 && alpha < 255;
  })).toBe(true);
  await expect(diagram.locator('svg > [data-backdrop]')).toHaveCount(0);
  await expect(diagram.locator(':scope > svg')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(diagram).toHaveCSS('background-image', 'none');
  await expect(diagram).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
}

/** 检查图表笔画与当前明暗主题的对比度。 */
async function expectThemeInk(surface, dark) {
  await expect.poll(() => surface.evaluate((node) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = getComputedStyle(node).getPropertyValue('--mermaid-ink');
    ctx.fillRect(0, 0, 1, 1);
    const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data;
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 128;
  })).toBe(dark);
}

test('Mermaid settings dropdowns use the editor scrollbar in both themes', async ({ page }) => {
  await page.goto('/tests/settings-harness.html');
  await page.getByRole('button', { name: '笔记', exact: true }).click();

  for (const theme of ['light', 'dark']) {
    await setAppTheme(page, theme);
    for (const label of ['绘制风格', '配色覆盖', 'Mermaid 13 回退主题']) {
      const field = page.getByRole('combobox', { name: label });
      await field.press('ArrowDown');
      const menu = page.locator('.moki-ui-select-dropdown:visible');
      const list = menu.locator('.rc-virtual-list-holder');
      await list.hover();
      await expect(list).toHaveCSS('overflow-y', 'auto');
      await expect.poll(() => list.evaluate((node) => {
        const holder = getComputedStyle(node);
        const thumb = getComputedStyle(node, '::-webkit-scrollbar-thumb');
        const colors = ['--moki-scrollbar-thumb', '--moki-scrollbar-thumb-hover']
          .map((token) => holder.getPropertyValue(token).trim());
        return {
          width: getComputedStyle(node, '::-webkit-scrollbar').width,
          radius: thumb.borderRadius,
          themed: colors.includes(thumb.backgroundColor),
        };
      })).toEqual({ width: '6px', radius: '3px', themed: true });
      await page.mouse.wheel(0, 150);
      await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      await field.press('Escape');
      await expect(menu).toHaveCount(0);
    }
  }
});

test('Notes shows the reference diagram and previews each persisted Mermaid setting', async ({ page }) => {
  await page.goto('/tests/settings-harness.html');
  await page.getByRole('button', { name: '笔记', exact: true }).click();

  const preview = page.locator('.mermaid-settings__preview');
  const surface = preview.locator('.mermaid-settings__stage');
  const backdropRow = page.locator('.mermaid-settings__backdrop');
  const backdropGroup = page.getByRole('radiogroup', { name: '背板图案' });
  /** 定位指定图案的背板选项。 */
  const backdropOption = (name) => backdropGroup.getByRole('radio', { name, exact: true });
  const diagram = preview.locator('.md-preview__mermaid');
  const svg = diagram.locator('svg');
  await expect(diagram).toHaveAttribute('data-mermaid-engine', 'agentic', { timeout: 15_000 });
  await expect(svg.locator('[data-id="B"] > rect')).toHaveAttribute('stroke-dasharray', '2.5 2');
  await expect(svg.locator('.edge-label text').first()).toHaveText('有');
  await expect(svg.locator('marker > polyline').first()).toHaveAttribute('points', '1 0.5, 5 3, 1 5.5');
  await expectReferenceRoute(svg);
  await expectFullCanvas(preview);
  await expectOneBackdrop(surface, diagram, 'none');
  await expect(backdropOption('关闭')).toBeChecked();
  const title = await backdropRow.locator('.setting-row__label').boundingBox();
  const rail = await backdropGroup.boundingBox();
  expect(rail.x).toBeGreaterThan(title.x + title.width);
  expect(rail.y).toBeLessThan(title.y + title.height);
  await backdropOption('蓝图').click();
  await expect(backdropOption('蓝图')).toBeChecked();
  await expectOneBackdrop(surface, diagram, 'blueprint');
  await backdropOption('关闭').click();
  await expect(backdropOption('关闭')).toBeChecked();
  await page.mouse.move(rail.x + rail.width / 6, rail.y + rail.height / 2);
  await page.mouse.down();
  await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(backdropOption('圆点')).toBeChecked();
  await expectOneBackdrop(surface, diagram, 'dots');

  const drawingStyle = page.getByRole('combobox', { name: '绘制风格' });
  await drawingStyle.fill('Blueprint');
  await expect(page.locator('.moki-ui-select-dropdown:visible').getByText('Blueprint', { exact: true })).toHaveCount(0);
  await selectOption(page, '绘制风格', 'Excalidraw');
  await expect(svg.locator('.node[data-id="B"] > path[stroke-dasharray="2.5 2"]')).toBeAttached();
  await expect(svg.locator('[data-id="B"]')).toHaveAttribute('data-shape', 'rounded');
  await expectReferenceRoute(svg);
  const originalStyle = await svg.getAttribute('style');
  await selectOption(page, '配色覆盖', 'Tokyo Night Light');
  await expect(svg).not.toHaveAttribute('style', originalStyle);
  await expectReferenceRoute(svg);
  await expectFullCanvas(preview);
  await expectOneBackdrop(surface, diagram, 'dots');
  await backdropOption('圆点').focus();
  await page.keyboard.press('ArrowRight');
  await expect(backdropOption('蓝图')).toBeChecked();
  await expectOneBackdrop(surface, diagram, 'blueprint');
  await expectThemeInk(surface, false);
  await setAppTheme(page, 'dark');
  await expectThemeInk(surface, true);
  await expectOneBackdrop(surface, diagram, 'blueprint');

  await selectOption(page, 'Mermaid 13 回退主题', 'Neo Dark');
  await expect(diagram).toHaveAttribute('data-mermaid-tone', 'dark');
  await expect(svg).toHaveAttribute('data-mermaid-version', /^13\./);
  await expect(svg).toContainText('打开文档');
  await expectOneBackdrop(surface, diagram, 'blueprint');
  await backdropOption('蓝图').focus();
  await page.keyboard.press('Home');
  await expect(backdropOption('关闭')).toBeChecked();
  await expectOneBackdrop(surface, diagram, 'none');
  await expect(diagram).toHaveAttribute('data-mermaid-engine', 'official');
  await setAppTheme(page, 'light');
  await expect(diagram).toHaveAttribute('data-mermaid-tone', 'light');
  await expectThemeInk(surface, false);
  await page.keyboard.press('End');
  await expect(backdropOption('蓝图')).toBeChecked();
  await preview.getByRole('button', { name: '放大', exact: true }).click();
  await expect(preview.getByText('125%')).toBeVisible();
  await expectFullCanvas(preview);
  await preview.getByRole('button', { name: '适应画布' }).click();
  await expect(preview.getByText('100%')).toBeVisible();

  await page.reload();
  await expect(page.locator('.mermaid-settings__controls')).toContainText('Excalidraw');
  await expect(page.locator('.mermaid-settings__controls')).toContainText('Tokyo Night Light');
  await expect(page.locator('.mermaid-settings__controls')).toContainText('Neo Dark');
  await expect(backdropOption('蓝图')).toBeChecked();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(diagram).toHaveAttribute('data-mermaid-engine', 'agentic');
  await preview.getByRole('button', { name: '放大', exact: true }).click();
  await expect(preview.getByText('125%')).toBeVisible();
  await expectReferenceRoute(svg);
  await expectFullCanvas(preview);
});

test('Milkdown reacts to Mermaid preferences and falls back for unsupported diagrams', async ({ page }) => {
  const markdown = [...[flowchart, 'info'].map(diagramFence), '```text\nA plain code block\n```'].join('\n\n');
  await page.goto(`/tests/milkdown-flow-harness.html?content=${encodeURIComponent(markdown)}`);
  const embeds = page.locator('.md-preview__milkdown-mermaid-inline .md-preview__mermaid');
  await expect(embeds).toHaveCount(2);
  const main = embeds.nth(0);
  const fallback = embeds.nth(1);
  await expect(main).toHaveAttribute('data-mermaid-engine', 'agentic');
  await expect(fallback.locator('svg')).toHaveAttribute('data-mermaid-version', /^13\./);
  await expect(main.locator('[data-id="B"] > rect')).toBeVisible();
  const block = page.locator('.milkdown-code-block').filter({
    has: page.locator('.md-preview__mermaid[data-mermaid-engine="agentic"]'),
  });
  const plainCodeBlock = page.locator('.milkdown-code-block').filter({ hasText: 'A plain code block' });
  await expect(block).toHaveCSS('background-color', await plainCodeBlock.evaluate((node) => getComputedStyle(node).backgroundColor));
  await expectOneBackdrop(block, main, 'none');

  await page.evaluate(async () => {
    document.body.classList.add('moki-has-background');
    const { default: store } = await import('/src/store/useConfigStore.js');
    store.getState().setConfig('mermaid', {
      drawingStyle: 'excalidraw', palette: 'paper', fallbackTheme: 'classic-dark', backdrop: 'blueprint',
    });
  });
  await expect(main.locator('[data-id="B"] > path[stroke-dasharray="2.5 2"]')).toBeAttached();
  await expect(main.locator('[data-id="B"]')).toHaveAttribute('data-shape', 'rounded');
  await expect(main.locator('svg')).toContainText('Open');
  await expectOneBackdrop(block, main, 'blueprint');
  await expectThemeInk(block, false);
  await setAppTheme(page, 'dark');
  await expect(fallback).toHaveAttribute('data-mermaid-tone', 'dark');
  await expectThemeInk(block, true);
  await expectOneBackdrop(block, main, 'blueprint');
  await expect(block).toHaveCSS('background-color', await plainCodeBlock.evaluate((node) => getComputedStyle(node).backgroundColor));
  await setAppTheme(page, 'light');
  await expectThemeInk(block, false);
});

test('Markdown preview keeps source-authored styling and falls back for an unsupported shape', async ({ page }) => {
  const styled = `${flowchart}\n  style B fill:#ff8800`;
  const folder = 'flowchart LR\n  A@{ shape: folder, label: "Folder" } --> B';
  const defaultClass = `${flowchart}\n  classDef default fill:#ff8800`;
  const markdown = [styled, folder, defaultClass].map(diagramFence).join('\n\n');
  await page.goto(`/tests/preview-harness.html?content=${encodeURIComponent(markdown)}`);
  const charts = page.locator('.md-preview__mermaid');
  await expect(charts).toHaveCount(3);
  await expect(page.locator('pre .md-preview__mermaid')).toHaveCount(0);
  await expect(charts.nth(0)).toHaveAttribute('data-mermaid-backdrop', 'none');
  await expect(charts.nth(0).locator('[data-id="B"] > polygon')).toHaveAttribute('fill', '#ff8800');
  await expect(charts.nth(1).locator('svg')).toHaveAttribute('data-mermaid-version', /^13\./);
  await expect(charts.nth(2).locator('svg')).toHaveAttribute('data-mermaid-version', /^13\./);
  await expectThemeInk(charts.nth(0), false);
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useConfigStore.js');
    const config = store.getState();
    config.setConfig('mermaid', { ...config.mermaid, backdrop: 'dots' });
  });
  await expect(charts.nth(0)).toHaveCSS('background-image', /^radial-gradient/);
  await expect(charts.nth(1)).toHaveCSS('background-image', /^radial-gradient/);
  await setAppTheme(page, 'dark');
  await expectThemeInk(charts.nth(0), true);
  await expectThemeInk(charts.nth(1), true);
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useConfigStore.js');
    const config = store.getState();
    config.setConfig('mermaid', { ...config.mermaid, backdrop: 'blueprint' });
  });
  await expect(charts.nth(0)).toHaveCSS('background-image', /^linear-gradient/);
  await expect(charts.nth(1)).toHaveCSS('background-image', /^linear-gradient/);
  await expect(charts.nth(0).locator('svg')).toHaveCSS('background-image', 'none');
});

test('JSON, YAML and all five C4 families follow drawing styles in both tones', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/tests/milkdown-flow-harness.html');
  const diagrams = [
    'C4Context\nPerson(u,"Reader")\nSystem(app,"Notebook")\nRel(u,app,"Uses")',
    'C4Container\nContainer(app,"Client","Web")\nContainerDb(db,"Store","SQL")\nRel(app,db,"Reads")',
    'C4Component\nComponent(app,"Notes","TS")\nComponentQueue(q,"Jobs","Queue")\nRel(app,q,"Writes")',
    'C4Dynamic\nPerson(u,"Reader")\nContainer(app,"Client","Web")\nRel(u,app,"Open")',
    'C4Deployment\nDeployment_Node(n,"Server","Linux"){\nContainer(app,"Client","Web")\n}',
  ];
  const issues = await page.evaluate(async (sources) => {
    const { renderMermaid } = await import('/src/utils/renderMermaid.js');
    const { MERMAID_DRAWING_STYLES, MERMAID_PALETTES } = await import('/src/utils/mermaidPreferences.js');
    const issues = [];
    const parser = new DOMParser();
    /** 绘制测试图表并返回可测量的结果。 */
    const draw = async (source, drawingStyle, isDark, palette = 'style') => {
      const result = await renderMermaid(source, { isDark, preferences: { drawingStyle, palette, fallbackTheme: 'classic-dark' } });
      return parser.parseFromString(result.svg, 'image/svg+xml').documentElement;
    };
    const json = 'json\n{"name":"Notebook","files":[{"path":"notes.md","pinned":true}]}';
    const yaml = 'yaml\nname: Notebook\nfiles:\n  - path: notes.md\n    pinned: true';
    for (const isDark of [true, false]) {
      for (const [style] of Object.values(MERMAID_DRAWING_STYLES).flat()) {
        const a = await draw(json, style, isDark);
        const b = await draw(yaml, style, isDark);
        for (const selector of ['.json-box-outline', '.json-header-bkg', '.json-key', '.json-boolean']) {
          const fill = a.querySelector(selector)?.getAttribute('fill');
          if (!fill || fill !== b.querySelector(selector)?.getAttribute('fill') || ['#1f2020', '#474949'].includes(fill))
            issues.push([style, isDark, selector, fill]);
        }
        for (const source of sources) {
          const root = await draw(source, style, isDark);
          const title = root.querySelector('.node[data-c4-kind] text tspan');
          if (title?.getAttribute('font-weight') !== '700' || /NaN|undefined/.test(root.outerHTML))
            issues.push([style, isDark, source.split('\n')[0]]);
          if (style === 'moki' && root.querySelector('[data-id="app"] rect')?.getAttribute('rx') !== '12')
            issues.push(['card', source]);
        }
      }
    }
    for (const [tone, palettes] of Object.entries(MERMAID_PALETTES)) {
      for (const [palette] of palettes) {
        const c4 = await draw(sources[0], 'moki', tone === 'dark', palette);
        const structure = await draw(json, 'moki', tone === 'dark', palette);
        if (structure.querySelector('.json-header')?.getAttribute('fill') !== c4.querySelector('.node text')?.getAttribute('fill'))
          issues.push(['palette', palette]);
      }
    }
    const custom = await draw(sources[0] + '\nUpdateElementStyle(app, $bgColor="red")', 'moki', true);
    if (custom.querySelector('[data-id="app"] rect')?.getAttribute('fill') !== 'red') issues.push('authored style');
    const branches = await draw('json\n{"name":"A","list":[{"a":1},{"b":2}],"meta":{"foo":3}}', 'moki', true);
    const ports = [...branches.querySelectorAll('.json-box[data-id="$"] .json-port')];
    if (new Set(ports.map(p => p.getAttribute('cy'))).size !== 2) issues.push('merged field ports');
    const chain = await draw('json\n{"a":{"b":{"c":1}}}', 'moki', false);
    if (chain.querySelectorAll('.json-edge').length !== 2 || chain.querySelector('.json-edge[d*="V"]'))
      issues.push('chain not aligned');
    return issues;
  }, diagrams);
  expect(issues).toEqual([]);
});

test('late Mermaid rendering preserves the paragraph reached by scrolling', async ({ page }) => {
  let resume;
  const delayed = new Promise((resolve) => { resume = resolve; });
  await page.route('**/agentic-mermaid_browser_lazy.js*', async (route) => {
    await delayed;
    await route.continue();
  });
  const markdown = [diagramFence('flowchart TD\n A --> B --> C --> D'),
    ...Array.from({ length: 60 }, (_, i) => `Paragraph ${i}`)].join('\n\n');
  await page.goto(`/tests/milkdown-flow-harness.html?content=${encodeURIComponent(markdown)}`);
  const block = page.locator('.milkdown-code-block');
  await expect(block.locator('.md-preview__mermaid[data-startup-pending]')).toBeAttached();
  await page.mouse.move(480, 420);
  await page.mouse.wheel(0, 800);
  const anchor = page.getByText('Paragraph 22', { exact: true });
  await expect(anchor).toBeInViewport();
  /** 读取第一个滚动场景的元素顶部位置。 */
  const top = () => anchor.evaluate((element) => element.getBoundingClientRect().top);
  const before = await top();
  resume();
  await expect(block.locator('.md-preview__mermaid svg')).toBeAttached();
  await expect.poll(async () => Math.abs(await top() - before)).toBeLessThan(3);
  await expect(block.locator('.milkdown-code-block-placeholder')).toBeAttached({ timeout: 9000 });
  expect(Math.abs(await top() - before)).toBeLessThan(3);
});

for (const action of ['fast wheel', 'outline jump', 'wheel after jump']) {
  test(`multiple late diagrams preserve the reading position after ${action}`, async ({ page }) => {
    let resume;
    const delayed = new Promise((resolve) => { resume = resolve; });
    await page.route('**/agentic-mermaid_browser_lazy.js*', async (route) => {
      await delayed;
      await route.continue();
    });
    const charts = Array.from({ length: 5 }, (_, i) =>
      diagramFence(`flowchart TD\n A${i} --> B --> C --> D`));
    const markdown = [...charts, ...Array(16).fill('Before'), '## Destination',
      ...Array.from({ length: 80 }, (_, i) => `Paragraph ${i}`)].join('\n\n');
    await page.goto(`/tests/milkdown-flow-harness.html?content=${encodeURIComponent(markdown)}`);
    const pane = page.locator('.md-preview--milkdown');
    await expect(pane.locator('.md-preview__mermaid[data-startup-pending]')).toHaveCount(5);
    const heading = pane.locator('h2');
    if (action !== 'fast wheel') {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('outline:jump', {
        detail: { type: 'heading', text: 'Destination', line: 58 },
      })));
      await expect(heading).toBeInViewport();
      await expect.poll(() => heading.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const pane = el.closest('.md-preview').getBoundingClientRect();
        return Math.abs(rect.top + rect.height / 2 - pane.top - pane.height / 2);
      })).toBeLessThan(24);
    }
    if (action !== 'outline jump') {
      await page.mouse.move(480, 420);
      for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 220);
      await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(1050);
    }
    /** 检查另一组预览内容的纵向定位。 */
    const top = () => heading.evaluate((el) => el.getBoundingClientRect().top);
    const before = await top();
    resume();
    await expect(pane.locator('.md-preview__mermaid > svg')).toHaveCount(5);
    await page.waitForTimeout(300);
    expect(Math.abs(await top() - before)).toBeLessThan(4);
  });
}

test('Ctrl wheel over Mermaid scales the diagram in preview and split panes', async ({ page }) => {
  test.setTimeout(80000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const content = [diagramFence(flowchart), diagramFence('info'), ...Array(45).fill('Text')].join('\n\n');
  await page.evaluate(async (content) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('previewZoomSync', false);
    store.getState().openFile({ path: '/zoom.md', name: 'zoom.md', content });
    store.getState().setViewMode('preview');
  }, content);
  for (const mode of ['preview', 'split']) {
    if (mode === 'split') await page.evaluate(async () => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      store.getState().setViewMode('split');
    });
    const pane = page.locator(mode === 'preview' ? '.md-preview--milkdown' : '.editor-content__split-surfaces .md-preview');
    await expect(pane).toBeVisible({ timeout: 20000 });
    const charts = pane.locator('.md-preview__mermaid > svg');
    await expect(charts).toHaveCount(2);
    await expect(charts.first()).toBeVisible();
    await expect(charts.last()).toBeVisible();
    /** 取得图表在不同模式下的实际尺寸。 */
    const sizes = () => charts.evaluateAll((nodes) => nodes.map((svg) => svg.getBoundingClientRect().width));
    const before = await sizes();
    await charts.first().hover();
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    // The split pane's em-based folding gutter also grows with the preview font.
    await expect.poll(async () => (await sizes()).map((w, i) => w > before[i] * 1.05)).toEqual([true, true]);
    await page.mouse.wheel(0, 120);
    await page.keyboard.up('Control');
    await expect.poll(sizes).toEqual(before);
  }
});

test('Mermaid diagrams render with shared frames and aligned labels across all presets and tones', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/tests/milkdown-flow-harness.html');
  const failures = await page.evaluate(async (samples) => {
    const { renderMermaid } = await import('/src/utils/renderMermaid.js');
    const { MERMAID_DRAWING_STYLES } = await import('/src/utils/mermaidPreferences.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:0;left:0;width:1000px;visibility:hidden';
    document.body.append(host);
    const problems = [];
    const selectors = {
      railroad: '.railroad-terminal rect[rx]', tree: '.tree-view path', usecase: '.usecase-actor-stick',
      xy: 'path.xychart-bar', block: '.block-node rect[rx]', arch: '.architecture-service-card[rx]',
      er: '.entity rect[rx]', swimlane: '.swimlane-body', treemap: '[data-role="node"] [data-role="bar"]', wardley: '.wardley-axes g rect',
    };
    /** 计算图表相对预览视口的中心位置。 */
    const center = box => box.top + box.height / 2;
    for (const [style] of Object.values(MERMAID_DRAWING_STYLES).flat()) {
      for (const [key, source] of Object.entries(samples)) {
        const paints = [];
        for (const isDark of [false, true]) {
          /** 记录绘制方案、主题及图表类型对应的问题。 */
          const fail = issue => problems.push([style, isDark, key, issue]);
          const { svg } = await renderMermaid(source, { isDark, preferences: { drawingStyle: style } });
          host.innerHTML = svg;
          const root = host.querySelector('svg');
          if (!root?.getBBox().width || /NaN|undefined/.test(svg)) fail('empty or invalid SVG');
          if (key === 'info') {
            const version = 'v' + root.dataset.mermaidVersion;
            const glyphs = root.querySelectorAll('g.version path');
            if (root.getAttribute('aria-label') !== version || glyphs.length !== version.length) fail('version glyphs');
            const box = root.querySelector('g.version')?.getBoundingClientRect();
            const frame = root.getBoundingClientRect();
            if (!box || box.height < 48 || Math.abs(center(box) - center(frame)) > .5
              || Math.abs(box.left + box.width / 2 - frame.left - frame.width / 2) > .5) fail('version alignment');
            paints.push(glyphs[1]?.getAttribute('fill'));
          }
          if (key.startsWith('gantt')) {
            if (root.querySelector('[data-id^="section-band:"]:not([fill="none"])')) fail('opaque section');
            const expected = {
              ganttPrefix: 'feat fix test docs release', ganttTypes: 'style refactor perf wip delete',
              ganttBuild: 'build ci security revert chore', ganttAliases: 'fix fix docs test build',
            }[key];
            const icons = [...root.querySelectorAll('[data-commit-icon]:not(.gantt-bar-icon)')];
            const barIcons = [...root.querySelectorAll('.gantt-bar-icon')];
            if (icons.map(g => g.dataset.commitIcon).join(' ') !== (expected ?? '')) fail('task icons');
            if (barIcons.map(g => g.dataset.commitIcon).join(' ') !== (expected ?? '')) fail('bar icons');
            const marks = [...root.querySelectorAll('[data-role][data-commit-prefix]')];
            if (marks.length !== icons.length) fail('unmatched task');
            icons.forEach((icon, i) => {
              const mark = marks[i];
              const color = icon.querySelector('path').getAttribute('stroke');
              if (mark?.dataset.commitPrefix !== icon.dataset.commitIcon
                || !['fill', 'stroke'].some(k => mark.getAttribute(k) === color)) fail('task color');
              if (!mark || !barIcons[i]) return;
              const task = mark.getBoundingClientRect(), glyph = barIcons[i].getBoundingClientRect();
              if (glyph.width < 1 || glyph.left < task.left - 1 || glyph.right > task.right + 1
                || glyph.top < task.top - 1 || glyph.bottom > task.bottom + 1) fail('bar icon bounds');
            });
            if (style === 'moki' && expected) {
              if (root.querySelectorAll('.gantt-bar-hint').length !== (key === 'ganttAliases' ? 1 : 0))
                fail('unexpected generic hint');
              const states = [...root.querySelectorAll('.gantt-bar-status')];
              if (states.length !== ({ ganttPrefix: 2, ganttBuild: 1 }[key] ?? 0)) fail('task status');
              for (const state of states) {
                if (state.getBoundingClientRect().left <= state.nextElementSibling.getBoundingClientRect().right)
                  fail('status overlaps type');
              }
            }
            if (key === 'ganttPrefix' && !root.querySelector('[data-id="task:sync"]')) fail('schedule lost');
          }
          if (['gitCommits', 'gitOps', 'gitMore'].includes(key) && root.querySelectorAll('[data-commit-icon]').length !== 5)
            fail('commit icons');
          if (key === 'gitPick' && !root.querySelector('.type-cherry_pick .git-tag')) fail('cherry-pick');
          if (['treemap', 'wardley', 'swimlane'].includes(key)) {
            const frame = root.querySelector('.panel-outline');
            if (!frame || +frame.getAttribute('rx') <= 0 || root.querySelectorAll('.panel-outline').length !== 1)
              fail('missing common frame');
            for (const rect of root.querySelectorAll('.swimlane-body, .swimlane-title, rect[data-role="bar"], .wardley-axes g rect')) {
              if (+rect.getAttribute('rx')) fail('rounded internal corner');
            }
          }
          if (key === 'json' || key === 'yaml') {
            const [a, b] = [...root.querySelectorAll('.json-box-outline')].map(r => r.getBoundingClientRect());
            const port = root.querySelector('.json-port').getBoundingClientRect();
            if (Math.abs(center(port) - center(a)) > .5 || Math.abs(center(a) - center(b)) > .5) fail('port');
          }
          if (['context', 'component', 'dynamic', 'deployment'].includes(key)) {
            const badge = root.querySelector('.edge-label rect').getBoundingClientRect();
            const edge = root.querySelector('.edge').getBoundingClientRect();
            if (Math.abs(badge.left + badge.width / 2 - edge.left - edge.width / 2) > 1
              || Math.abs(center(badge) - center(edge)) > 1) fail('relationship label');
          }
          if (style !== 'moki') continue;
          if (['event', 'gantt', 'xy', 'pie', 'container'].includes(key)
            && root.querySelector('linearGradient, radialGradient, [filter]')) fail('unexpected lighting');
          if (key === 'event' && new Set([...root.querySelectorAll('[data-parent] rect')]
            .map(r => r.getAttribute('fill'))).size !== 3) fail('event roles');
          if (key === 'container' && !root.querySelector('[data-c4-shape="database"] ellipse')) fail('cylinder');
          if (key === 'pie') {
            const slices = [...root.querySelectorAll('.pie-slice')];
            const legend = root.querySelectorAll('.pie-legend-swatch');
            if (slices.some((slice, i) => slice.getAttribute('fill') !== legend[i]?.getAttribute('fill'))) fail('legend');
          }
          if (key === 'sankey') {
            const fills = new Map([...root.querySelectorAll('.sankey-node')].map(n => [n.dataset.label, n.getAttribute('fill')]));
            for (const link of root.querySelectorAll('.sankey-link')) {
              const gradient = document.getElementById(link.getAttribute('stroke').slice(5, -1));
              if (gradient?.firstElementChild.getAttribute('stop-color') !== fills.get(link.dataset.source)
                || gradient?.lastElementChild.getAttribute('stop-color') !== fills.get(link.dataset.target)) fail('gradient');
            }
          }
          if (key === 'treemap') {
            for (const cell of root.querySelectorAll('[data-role="node"]')) {
              const [box, name, value] = [...cell.querySelectorAll('rect, text')].map(r => r.getBoundingClientRect());
              if (cell.querySelector('text[textLength]') || name.bottom > value.top
                || Math.abs((name.top + value.bottom) / 2 - center(box)) > 5) fail('leaf text');
            }
          }
          if (!selectors[key]) continue;
          const mark = root.querySelector(selectors[key]);
          if (!mark || (selectors[key].includes('[rx]') && !+mark.getAttribute('rx'))) fail('missing mark');
          paints.push(mark?.getAttribute('fill'));
        }
        if (paints.length && paints[0] === paints[1]) problems.push(['tone', key]);
      }
    }
    host.remove();
    return problems;
  }, chartSamples);
  expect(failures).toEqual([]);
});

test('Gantt only uses the generic hint for untyped bars, even on a compressed schedule', async ({ page }) => {
  await page.goto('/tests/milkdown-flow-harness.html');
  const rows = await page.evaluate(async () => {
    const { renderMermaid } = await import('/src/utils/renderMermaid.js');
    const { svg } = await renderMermaid([
      'gantt', 'dateFormat YYYY-MM-DD', 'axisFormat %m-%d',
      'release: Candidate :a, 2026-01-01, 60d',
      'docs: Notes :b, 2026-01-01, 1d',
      '[other] Planning :c, 2026-01-01, 30d',
      'Review :d, 2026-01-01, 30d',
    ].join('\n'));
    const root = new DOMParser().parseFromString(svg, 'image/svg+xml');
    return [...root.querySelectorAll('[data-role="task"]')].map(bar => [
      bar.dataset.commitPrefix ?? null,
      bar.nextElementSibling?.dataset.commitIcon ?? null,
      bar.nextElementSibling?.classList.contains('gantt-bar-hint') ?? false,
    ]);
  });
  expect(rows).toEqual([
    ['release', 'release', false], ['docs', null, false],
    [null, null, true], [null, null, true],
  ]);
});

test('Gantt prefix escaping preserves dates, ordinary task names and directives', async ({ page }) => {
  await page.goto('/tests/milkdown-flow-harness.html');
  const prepared = await page.evaluate(async () => {
    const { prepareGantt } = await import('/src/utils/mermaidGantt.js');
    return prepareGantt([
      'gantt', 'dateFormat YYYY-MM-DD HH:mm', 'axisFormat %H:%M', 'section feat: UI',
      '  fix:2026-12-12 10:00, 1h', '  feat(ui)!: 保存 :a, 2026-12-12 11:00, 2h',
      '  普通任务 :b, after a, 3h', '  docs#58; 文档 :c, after b, 2h',
    ].join('\n')).split('\n');
  });
  expect(prepared).toEqual([
    'gantt', 'dateFormat YYYY-MM-DD HH:mm', 'axisFormat %H:%M', 'section feat: UI',
    '  fix:2026-12-12 10:00, 1h', '  feat(ui)!#58; 保存 :a, 2026-12-12 11:00, 2h',
    '  普通任务 :b, after a, 3h', '  docs#58; 文档 :c, after b, 2h',
  ]);
});
