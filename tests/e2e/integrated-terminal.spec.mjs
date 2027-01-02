import { expect, test } from '@playwright/test';
import app from '../../src-tauri/tauri.conf.json' with { type: 'json' };

test('the source console sends terminal keystrokes, resizes, and keeps the session when hidden', async ({ page }) => {
  await page.goto('/tests/terminal-harness.html');
  const terminal = page.locator('.integrated-terminal');
  const input = terminal.locator('.xterm-helper-textarea');
  /** 收集发送给终端后端的命令请求。 */
  const requests = (command) => page.evaluate((command) =>
    window.terminalTrial?.commands.filter((entry) => entry.command === command) ?? [], command);

  await expect(terminal.getByRole('status')).toHaveText('Local terminal');
  expect(await requests('terminal_start')).toEqual([expect.objectContaining({ cwd: 'C:\\work' })]);
  await expect(terminal.locator('.xterm-rows')).toContainText('ready>');
  await input.press('a');
  await input.press('ArrowUp');
  await input.press('Control+c');
  await expect.poll(async () => (await requests('terminal_write')).map(({ data }) => data).join('')).toBe('\x1b[1;1Ra\x1b[A\x03');

  const resize = page.getByRole('separator');
  await resize.press('ArrowUp');
  await resize.press('ArrowUp');
  await expect.poll(async () => (await requests('terminal_resize')).length).toBeGreaterThan(0);

  await input.press('Control+j');
  await expect(terminal).toBeHidden();
  await page.evaluate(() => window.terminalTrial.emit('while hidden'));
  await page.keyboard.press('Control+j');
  await expect(terminal.locator('.xterm-rows')).toContainText('while hidden');
  expect(await requests('terminal_start')).toHaveLength(1);
  expect(await requests('terminal_close')).toHaveLength(0);

  await terminal.getByRole('button', { name: 'Terminate terminal' }).click();
  await expect(terminal.getByRole('status')).toHaveText('Terminal exited (0)');
  await terminal.getByRole('button', { name: 'New terminal' }).click();
  await expect(terminal.getByRole('status')).toHaveText('Local terminal');
  expect(await requests('terminal_start')).toHaveLength(2);
});

test('the terminal follows the open folder and preserves each session without a source tab', async ({ page }) => {
  await page.goto('/tests/terminal-harness.html');
  const terminal = page.locator('#terminal-panel');
  await expect(terminal.getByRole('status')).toHaveText('Local terminal');
  const first = await page.evaluate(() => window.terminalTrial.commands.find((row) => row.command === 'terminal_start').id);
  await page.evaluate(() => {
    window.terminalTrial.openFolder('C:\\another');
    window.terminalTrial.closeFiles();
  });
  await expect(terminal.getByRole('status')).toHaveText('Local terminal');
  await expect.poll(() => page.evaluate(() => window.terminalTrial.commands.filter((row) => row.command === 'terminal_start').map((row) => row.cwd)))
    .toEqual(['C:\\work', 'C:\\another']);
  await page.evaluate((id) => {
    window.terminalTrial.emit('original shell still running', id);
    window.terminalTrial.openFolder('C:\\work');
  }, first);
  await expect(terminal.locator('.xterm-rows')).toContainText('original shell still running');
  expect(await page.evaluate(() => window.terminalTrial.commands.filter((row) => row.command === 'terminal_close').length)).toBe(0);
});

test('terminal lets the wallpaper through and follows the editor cursor colors', async ({ page }) => {
  await page.goto('/tests/terminal-harness.html');
  const terminal = page.locator('.integrated-terminal');
  await expect(terminal.getByRole('status')).toHaveText('Local terminal');
  for (const [theme, foreground, cursor, command, args] of [
    ['light', 'rgb(44, 44, 46)', 'rgb(82, 111, 255)', 'rgb(138, 89, 0)', 'rgb(75, 82, 96)'],
    ['dark', 'rgb(245, 245, 247)', 'rgb(82, 139, 255)', 'rgb(255, 215, 135)', 'rgb(212, 216, 223)'],
  ]) {
    await page.evaluate((theme) => window.terminalTrial.theme(theme), theme);
    await expect(terminal.locator('.xterm-viewport')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(terminal.locator('.xterm-rows').getByText('ready>', { exact: false }).first()).toHaveCSS('color', foreground);
    await expect(terminal.locator('.xterm-rows').getByText('npm', { exact: true })).toHaveCSS('color', command);
    await expect.poll(() => terminal.locator('.xterm-rows .xterm-fg-7').evaluateAll((cells) => ({
      text: cells.map((cell) => cell.textContent).join('').trim().replace(/\s+/g, ' '),
      colors: [...new Set(cells.map((cell) => getComputedStyle(cell).color))],
    }))).toEqual({ text: 'run dev', colors: [args] });
    await expect.poll(() => terminal.locator('.xterm-cursor-bar').evaluate((element) =>
      getComputedStyle(element).boxShadow)).toContain(cursor);
  }
});

test('terminal scrollback uses the shared thumb and keeps xterm drag behavior', async ({ page }) => {
  await page.goto('/tests/terminal-harness.html');
  const viewport = page.locator('#terminal-panel .xterm-scrollable-element');
  const bar = viewport.locator('> .scrollbar.vertical');
  const thumb = bar.locator('> .slider');
  await expect(page.locator('#terminal-panel').getByRole('status')).toHaveText('Local terminal');
  await viewport.hover();
  await expect(bar).toHaveCSS('opacity', '0');
  await page.evaluate(() => window.terminalTrial.emit('line\r\n'.repeat(200)));
  await expect(bar).toHaveCSS('opacity', '1');
  await expect(bar).toHaveCSS('width', '6px');
  await expect(thumb).toHaveCSS('width', '6px');
  await expect(thumb).toHaveCSS('border-radius', '3px');

  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => window.terminalTrial.theme(theme), theme);
    await viewport.hover();
    const [base, hover, active] = await viewport.evaluate((element) => {
      const style = getComputedStyle(element);
      return ['', '-hover', '-active'].map((suffix) =>
        style.getPropertyValue('--moki-scrollbar-thumb' + suffix).trim());
    });
    await expect(thumb).toHaveCSS('background-color', base);
    await thumb.hover();
    await expect(thumb).toHaveCSS('background-color', hover);
    const start = await thumb.boundingBox();
    await page.mouse.down();
    try {
      await expect(thumb).toHaveCSS('background-color', active);
      await page.mouse.move(start.x + start.width / 2, start.y - 15, { steps: 4 });
      await expect.poll(async () => (await thumb.boundingBox()).y).toBeLessThan(start.y);
    } finally {
      await page.mouse.up();
    }
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(-10, -10);
  await expect(bar).toHaveCSS('opacity', '0');
  await expect(bar).toHaveCSS('transition-duration', '0s');
});

test('terminal URL text and OSC 8 links support browser, menu and modifier actions', async ({ page }) => {
  await page.goto('/tests/terminal-harness.html');
  const terminal = page.locator('#terminal-panel');
  await expect(terminal.getByRole('status')).toHaveText('Local terminal');
  await page.evaluate(() => window.terminalTrial.openFolder('C:\\work'));
  await page.evaluate(() => window.terminalTrial.emit('\r\nhttp://localhost:5173/test\r\n\x1b]8;;https://example.com/docs\x1b\\Documentation\x1b]8;;\x1b\\\r\n'));
  for (const [text, url] of [['http://localhost:5173/test', 'http://localhost:5173/test'], ['Documentation', 'https://example.com/docs']]) {
    const link = terminal.locator('.xterm-rows > div').filter({ hasText: text });
    await expect(link).toBeVisible();
    const rect = await link.boundingBox();
    const point = { x: rect.x + 4, y: rect.y + rect.height / 2 };
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    await expect.poll(() => page.evaluate(() => window.terminalTrial.commands.filter(({ command }) => command === 'open_external').at(-1)?.url)).toBe(url);

    if (text === 'Documentation') continue;
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await expect(page.getByRole('menuitem')).toHaveCount(5);
    await page.keyboard.press('Escape');
    for (const [keys, webTabs, active, split] of [
      [['Control'], 1, false, false], [['Control', 'Shift'], 1, true, false], [['Control', 'Alt'], 0, false, true],
    ]) {
      for (const key of keys) await page.keyboard.down(key);
      await page.mouse.click(point.x, point.y);
      for (const key of keys.toReversed()) await page.keyboard.up(key);
      await expect.poll(() => page.evaluate(async () => {
        const state = (await import('/src/store/useEditorStore.js')).default.getState();
        return {
          webTabs: state.tabs.filter((tab) => tab.builtin === 'web').length,
          active: state.activeTabId.startsWith('web:'),
          split: Boolean(state.webSplitUrl),
        };
      })).toEqual({ webTabs, active, split });
    }
  }
  expect(await page.evaluate(() => window.terminalTrial.commands.filter(({ command }) => command === 'open_external').length)).toBe(2);
});

test('dragging the bottom panel follows the pointer without a height transition or repeated store updates', async ({ page }) => {
  await page.goto('/tests/terminal-harness.html');
  await expect(page.locator('#terminal-panel').getByRole('status')).toHaveText('Local terminal');
  const panel = page.locator('.output-console');
  const handle = page.getByRole('separator');
  const rect = await handle.boundingBox();
  const initial = await panel.evaluate((element) => element.getBoundingClientRect().height);
  const stored = await page.evaluate(async () => (await import('/src/store/useScriptStore.js')).default.getState().height);
  await page.mouse.move(rect.x + rect.width / 2, rect.y + 3);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + 43, { steps: 5 });
  await expect(panel).toHaveCSS('transition-duration', '0s');
  await expect.poll(() => panel.evaluate((element) => element.getBoundingClientRect().height)).toBeCloseTo(initial - 40, 0);
  expect(await page.evaluate(async () => (await import('/src/store/useScriptStore.js')).default.getState().height)).toBe(stored);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(async () => (await import('/src/store/useScriptStore.js')).default.getState().height)).toBeCloseTo(initial - 40, 0);
  await expect(panel).not.toHaveAttribute('data-resizing');
});

test('tour command playback never writes to the live xterm and restores its original shell', async ({ page }) => {
  await page.goto('/tests/terminal-harness.html');
  const rows = page.locator('#terminal-panel .xterm-rows');
  await expect(rows).toContainText('ready>');
  await expect.poll(() => page.evaluate(() => window.terminalTrial.commands.some(({ command }) => command === 'terminal_write'))).toBe(true);
  await page.evaluate(async () => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const { playTool } = await import('/src/components/onboarding/toolPlayback.js');
    window.terminalTrial.commands.length = 0;
    window.demoTab = editor.getState().createUntitledTab({name: 'Tour notes.md'}, {tour: true});
    editor.getState().setViewMode('split');
    window.stopTourTool = playTool('terminal', {
      /** 记录动画指针所指的控件。 */
      point: (selector) => { window.terminalTrial.pointer = selector; },
      /** 标记这一轮动画已经结束。 */
      done: () => { window.terminalTrial.finished = true; },
    }, 'en');
  });
  await expect(page.locator('.output-console[data-tour-tool="terminal"]')).toBeVisible();
  await expect(rows).toContainText('echo MokiDown');
  await expect(rows).toContainText(/echo MokiDown\s*MokiDown\s*MokiDown >/);
  await expect.poll(() => page.evaluate(() => window.terminalTrial.finished)).toBe(true);
  expect(await page.evaluate(() => window.terminalTrial.pointer)).toBe('[data-tour="terminal"]');
  await page.locator('#terminal-panel .xterm-helper-textarea').press('q');
  await page.evaluate(() => {
    window.terminalTrial.emit('live background text');
    window.stopTourTool();
  });
  await expect(page.locator('.output-console[data-tour-tool]')).toHaveCount(0);
  await page.evaluate(async () => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    editor.getState().closeTab(window.demoTab);
  });
  await expect(rows).toContainText('live background text');
  await expect(rows).not.toContainText('echo MokiDown');
  expect(await page.evaluate(() => window.terminalTrial.commands.filter(({command}) =>
    ['terminal_start','terminal_close','terminal_write'].includes(command)))).toEqual([]);
});

test('the desktop tour explains terminal and console while typing without restarting the countdown', async ({ page }) => {
  test.setTimeout(60000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((version) => {
    localStorage.setItem('mokidown:onboarding', 'completed');
    window.tourCommands = [];
    let next = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      /** 不向真实窗口注册事件。 */
      unregisterListener() {},
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      /** 为桌面桥分配测试回调编号。 */
      transformCallback: () => ++next,
      /** 回调没有原生资源需要清理。 */
      unregisterCallback() {},
      /** 启用桌面版的真实工具入口，同时记录可能误发给终端或脚本后端的请求。 */
      async invoke(command) {
        if (/^(terminal_|start_script|stop_script|write_script_input)/.test(command))
          window.tourCommands.push(command);
        if (command.startsWith('plugin:event|')) return ++next;
        if (command.startsWith('is_') || command === 'plugin:window|is_always_on_top') return false;
        if (command === 'plugin:app|version') return version;
        if (['reader_bootstrap', 'read_recovery_snapshot', 'plugin:updater|check'].includes(command)) return null;
        if (['get_cli_args', 'list_language_plugins', 'history_list', 'read_runtime_logs', 'reader_editor_handover'].includes(command)) return [];
        return true;
      },
    };
  }, app.version);
  await page.goto('/');
  await expect(page.locator('.moki-welcome')).toBeVisible({ timeout: 30000 });
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  const next = tour.locator('.moki-ui-btn-primary');
  for (const step of ['writing', 'toolbar', 'wash', 'tasks', 'mode', 'split']) {
    await expect(tour).toHaveAttribute('data-step', step);
    await expect(tour).toHaveAttribute('data-positioned', 'true', { timeout: 15000 });
    if (step !== 'split') await next.click();
  }

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const step of ['terminal', 'console']) {
    await next.click();
    await expect(tour).toHaveAttribute('data-step', step);
    const tool = step === 'terminal' ? 'terminal' : 'output';
    const panel = page.locator(`.output-console[data-tour-tool="${step}"]`);
    // 每帧观察尚未输完的命令或价格，避免结束后才出现的讲解框也通过测试。
    await page.waitForFunction((tool) => {
      const bubble = document.querySelector('.moki-tour[data-positioned="animating"] .moki-tour__bubble');
      if (!bubble?.checkVisibility() || !/^[1-5]s$/.test(bubble.querySelector('.moki-tour__countdown')?.textContent)) return false;
      if (tool === 'output') {
        const prices = document.querySelector('.output-console__footer input')?.value;
        return !!prices && '12 8 5'.startsWith(prices) && prices !== '12 8 5';
      }
      const text = document.querySelector('#terminal-panel .xterm-rows')?.textContent.replace(/\s+/g, ' ');
      return text?.includes('> ec') && !text.includes('echo MokiDown');
    }, tool, { timeout: 6000 });
    await expect(panel.locator(`#${tool}-tab`)).toHaveAttribute('aria-selected', 'true');
    await expect(panel.locator(`#${tool}-panel`)).toBeVisible();
    await expect(tour.locator('.moki-tour__bubble p')).toBeVisible();
    await expect(tour.locator('.moki-tour__frame')).toBeVisible();
    await expect(tour).toHaveAttribute('data-positioned', 'animating');
    const timer = tour.locator('.moki-tour__bubble .moki-tour__countdown');
    await expect(timer).toBeVisible();
    const during = await timer.textContent();
    expect(during).toMatch(/^[1-5]s$/);
    await expect(tour).toHaveAttribute('data-positioned', 'true');
    const after = await timer.textContent();
    expect(after).toMatch(/^[1-4]s$/);
    expect(parseInt(after, 10)).toBeLessThan(parseInt(during, 10));
    if (tool === 'terminal') await expect(panel.locator('.xterm-rows')).toContainText(/echo MokiDown\s*MokiDown\s*MokiDown >/);
    else await expect(panel.locator('#output-panel')).toContainText(/12 8 5\s*25/);
  }
  await tour.locator('.moki-tour__close').click();
  expect(await page.evaluate(() => window.tourCommands)).toEqual([]);
});
