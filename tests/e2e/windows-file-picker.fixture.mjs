import { expect } from '@playwright/test';

/** 使用真实编辑器主题和 Windows API 的内存文件列表，测试不触碰用户文件。 */
export async function setup(page, prepare) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await prepare?.(page);
  await page.evaluate(async () => {
    const { default: i18n } = await import('/src/i18n/index.js');
    await i18n.changeLanguage('zh');
    const { open, save } = await import('/src/services/fileDialog.js');
    const base = 'C:\\Code\\MokiDown';
    const dirs = {
      'C:\\': ['Code/'], 'C:\\Code': ['MokiDown/'],
      [base]: ['.github/', 'design/', 'docs/', 'plugins/', 'src/', 'src-tauri/', 'tests/', 'package.json', 'README.md', 'README_EN.md', 'vite.config.js', 'App.xaml', 'main.rs', 'theme.scss', 'logo.png'],
      [base + '\\src']: ['data.json', 'notes.md'],
    };
    window.pickerTest = { open, save, base, results: [], calls: [], quick: [
      { name: '桌面', path: 'C:\\Users\\Moki\\desktop', pinned: true },
      { name: 'My Project', path: base, pinned: true },
      { name: 'src', path: base + '\\src', pinned: false },
    ] };
    window.__TAURI_INTERNALS__ = {
      /** 模拟系统目录、单层枚举、重名确认及实际选择记录。 */
      async invoke(command, args) {
        const { calls } = window.pickerTest;
        calls.push([command, args]);
        if (command === 'picker_quick_access') return window.pickerTest.quick;
        if (command === 'picker_thumbnail') {
          return new Uint8Array([2, 0, 0, 0, 1, 0, 0, 0, 41, 97, 211, 255, 255, 244, 41, 255]).buffer;
        }
        if (command === 'picker_locations') return {
          folders: ['home', 'desktop', 'downloads', 'documents', 'pictures', 'music', 'videos'].map((key) =>
            [key, key === 'documents' ? base : 'C:\\Users\\Moki\\' + key]),
          drives: ['C:\\', 'D:\\'],
        };
        if (command === 'picker_list') {
          if (!dirs[args.directory]) throw new Error('unavailable');
          const paths = args.query ? Object.keys(dirs).filter((path) => path.startsWith(args.directory)) : [args.directory];
          return { entries: paths.flatMap((path) => dirs[path].map((entry, index) => {
            const name = entry.replace(/\/$/, '');
            return { name, path: path.replace(/\\$/, '') + '\\' + name, is_dir: entry.endsWith('/'),
              size: (index + 1) * 1207, modified: 1780198201 + index * 9203 };
          })).filter((item) => item.name.toLowerCase().includes(args.query.toLowerCase())) };
        }
        if (command === 'picker_create_folder') {
          dirs[args.directory + '\\' + args.name] = [];
          dirs[args.directory].push(args.name + '/');
        }
        if (command === 'write_file_content' && args.createOnly) dirs[base].push(args.path.split('\\').at(-1));
        if (command === 'rename_file') {
          const index = dirs[base].indexOf(args.oldPath.split('\\').at(-1));
          if (index < 0) return { success: false };
          dirs[base][index] = args.newPath.split('\\').at(-1);
          return { success: true };
        }
        if (command === 'delete_file') {
          dirs[base] = dirs[base].filter((name) => name !== args.path.split('\\').at(-1));
          return { success: true };
        }
        if (command === 'picker_shell') return 'cancel';
        if (command === 'picker_accept' && args.mode === 'save' && args.paths[0].endsWith('README.md') && !args.overwrite) throw 'overwrite';
      },
    };
  });
}

/** 发起异步选择，保持测试进程可操作弹窗。 */
export async function choose(page, method, options = {}) {
  await page.evaluate(({ method, options }) => {
    const store = window.pickerTest;
    store[method](options).then((result) => store.results.push(result));
  }, { method, options });
  const dialog = page.locator('dialog.moki-picker');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('option').first()).toBeVisible();
  return dialog;
}
