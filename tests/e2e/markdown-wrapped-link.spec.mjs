import { test, expect } from '@playwright/test';

const intro = '请参阅这是一段介绍文字让链接从右侧换行';
const label = '跨行链接每一行都要显示完整底线';
const url = 'https://example.org/notes';

/** 按文字的实际排版分行，避开链接自身的内边距。 */
async function textRows(link) {
  return link.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()].map(({ left, right, top, bottom, width }) => ({
      left,
      right,
      top,
      bottom,
      width,
    }));
  });
}

/** 解码真实截图，逐行统计文字下方三排像素，验证底线的厚度、连续性和横向边界。 */
async function readLines(page, link, rows) {
  const screenshot = await page.screenshot({ scale: 'css' });
  return link.evaluate(
    async (element, { png, rows }) => {
      const bitmap = await createImageBitmap(
        await (await fetch('data:image/png;base64,' + png)).blob(),
      );
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      ctx.fillStyle = getComputedStyle(element).color;
      ctx.fillRect(0, 0, 1, 1);
      const color = ctx.getImageData(0, 0, 1, 1).data;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return rows.map(({ left, right, bottom }) => {
        const start = Math.floor(left) - 4;
        const width = Math.ceil(right) + 4 - start;
        const pixels = ctx.getImageData(start, Math.round(bottom), width, 3).data;
        const counts = [0, 0, 0];
        const xs = [];
        for (let i = 0; i < pixels.length; i += 4) {
          if (!color.every((channel, k) => Math.abs(pixels[i + k] - channel) <= 4)) continue;
          const y = Math.floor(i / 4 / width);
          counts[y]++;
          if (y === 1) xs.push(start + ((i / 4) % width));
        }
        return { counts, left: xs[0], right: xs.at(-1) + 1 };
      });
    },
    { png: screenshot.toString('base64'), rows },
  );
}

/** 将浏览器原生底线过渡停在中途，逐行核对伸缩比例，再完成动画检查终点。 */
async function checkSlide(page, link, rows, expanded) {
  const motion = await link.evaluateHandle((element) => {
    const transition = element
      .getAnimations({ subtree: true })
      .find((item) => ['background-size', 'width'].includes(item.transitionProperty));
    if (!transition) throw new Error('链接未触发底线过渡');
    transition.pause();
    transition.currentTime = transition.effect.getTiming().duration / 2;
    return transition;
  });
  const halfway = await readLines(page, link, rows);
  const ratios = halfway.map(({ counts }, i) => counts[1] / rows[i].width);
  expect(Math.min(...ratios)).toBeGreaterThan(0.2);
  expect(Math.max(...ratios)).toBeLessThan(0.8);
  expect(Math.max(...ratios) - Math.min(...ratios)).toBeLessThan(0.05);
  await motion.evaluate((animation) => animation.finish());
  await motion.dispose();
  expect(await textRows(link)).toEqual(rows);
  const lines = await readLines(page, link, rows);
  for (const [i, { counts, left, right }] of lines.entries()) {
    if (!expanded) {
      expect(counts).toEqual([0, 0, 0]);
      continue;
    }
    expect(Math.abs(left - rows[i].left)).toBeLessThan(1);
    expect(Math.abs(right - rows[i].right)).toBeLessThan(1);
    expect(counts).toEqual([0, right - left, 0]);
  }
}

const markdown = intro + '[' + label + '](' + url + ')后续正文';
const html = intro + '<a href="' + url + '">' + label + '</a>后续正文';
for (const [kind, harness, content] of [
  ['所见即所得 Markdown ', 'milkdown-flow', markdown],
  ['所见即所得行内 HTML ', 'milkdown-flow', html],
  ['所见即所得 HTML 首段内', 'milkdown-flow', '<p>' + html + '</p>'],
  ['分栏预览 Markdown ', 'preview', markdown],
  ['分栏预览行内 HTML ', 'preview', html],
]) {
  test(
    kind + '链接折到下一行后，悬停任一行均按每行文字宽度同步展开与收回底线',
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.setViewportSize({ width: 480, height: 400 });
      await page.goto(
        '/tests/' +
          harness +
          '-harness.html?content=' +
          encodeURIComponent('第一段\n\n' + content + '\n\n结束'),
      );
      const link = page.getByRole('link', { name: label });
      await expect(link).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // 拉长可采样时间，避免忙碌的 CI 机器在截取中间帧前已播放完过渡。
      await page.addStyleTag({ content: '.md-preview a { --md-duration: 3s; }' });
      const rows = await textRows(link);
      expect(rows).toHaveLength(2);
      expect(rows[0].left).toBeGreaterThan(rows[1].right);
      for (const row of rows) {
        await page.mouse.move(row.left + row.width / 2, (row.top + row.bottom) / 2);
        await checkSlide(page, link, rows, true);
        await page.mouse.move(0, 0);
        await checkSlide(page, link, rows, false);
      }
    },
  );
}

/** 执行与保存相同的编辑区刷新，从实际缓冲区读取序列化结果。 */
async function savedText(page) {
  return page.evaluate(async () => {
    const { flushEditorBuffer } = await import('/src/utils/editorBuffer.js');
    flushEditorBuffer('flow.md');
    return window.trial.buffer();
  });
}

test('行内 HTML 链接仅展示净化后的地址，跟随宿主点击设置，编辑撤销后保留原文', async ({ page }) => {
  const source =
    '甲<a href="https://example.org/?a=1&amp;b=2" onclick="ignored" target="_blank">链接文字</a>乙\n';
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(source));
  const link = page.getByRole('link', { name: '链接文字' });
  const address = 'https://example.org/?a=1&b=2';
  await expect(link).toHaveAttribute('href', address);
  await expect(link).not.toHaveAttribute('onclick');
  await expect(link).not.toHaveAttribute('target');
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('openLinksInEditor', false);
    window.openedLinks = [];
    /** 只记录浏览器收到的地址，避免真实打开外部站点。 */
    window.open = (url) => window.openedLinks.push(url);
  });
  await link.click();
  expect(await page.evaluate(() => window.openedLinks)).toEqual([address]);
  expect(await page.evaluate(() => window.trial.dirty())).toBe(false);
  expect(await savedText(page)).toBe(source);

  // 前缀和 HTML 开标签各占一个位置，将光标放到链接文字的第一个字之后。
  await page.evaluate(() => {
    window.trial.selectTextblock(0);
    window.trial.dispatch((state) =>
      state.tr.setSelection(state.selection.constructor.create(state.doc, 4)),
    );
  });
  await page.keyboard.insertText('改');
  expect(await savedText(page)).toBe(source.replace('链接文字', '链改接文字'));
  await expect(page.getByRole('link', { name: '链改接文字' })).toHaveAttribute('href', address);
  await page.keyboard.press('Control+z');
  expect(await savedText(page)).toBe(source);
  await expect(link).toHaveAttribute('href', address);
});

test('不生成不安全、未配对或嵌套的链接，保留相对路径和行内排版', async ({ page }) => {
  const source = [
    '甲<a href="jav&#x61;script:void(0)">一</a>和<a href="data:text/plain,hello">二</a>',
    '乙<a href="https://example.org/">未配对',
    '丙<a href="outer.md">[内层](inner.md)</a>',
    '丁<a href="./说明.md#步骤"><i>说明</i></a>',
  ].join('\n\n');
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(source));
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toContainText('甲一和二');
  await expect(editor.locator('a[href]')).toHaveCount(2);
  await expect(editor.getByRole('link', { name: '内层' })).toHaveAttribute('href', 'inner.md');
  await expect(editor.getByRole('link', { name: '说明' })).toHaveAttribute(
    'href',
    './说明.md#步骤',
  );
  await expect(editor.locator('i')).toHaveText('说明');
});
