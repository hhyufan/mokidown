import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { SDK_VERSION } from '../../shared/plugin-api.mjs';

const color = stdout.isTTY && !('NO_COLOR' in process.env) && process.env.TERM !== 'dumb';
/** 应用终端配色。 */
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const blue = paint('1;38;2;102;151;255');
const lilac = paint('38;2;174;150;250');
const mint = paint('38;2;80;192;170');
const muted = paint(2);
const warn = paint('38;2;239;144;111');
/** 输出一行向导内容。 */
const line = (text = '') => stdout.write(text + '\n');
/** 中止向导并恢复终端。 */
const cancel = () => Object.assign(new Error('已取消，未创建项目。'), { code: 'CANCELLED' });

/** 菜单只更新自己的几行。退出时归还终端模式和光标。 */
async function select(choices) {
  let index = 0;
  let rows = 0;
  const raw = stdin.isRaw;
  /** 重绘当前选择列表。 */
  const draw = () => {
    const detail = (stdout.columns ?? 80) >= 68;
    if (rows) stdout.write(`\x1b[${rows}A\r\x1b[J`);
    for (const [i, item] of choices.entries()) {
      const active = i === index;
      const marker = active ? blue('  ›  ● ') : muted('     ○ ');
      const label = active ? blue(item.title) : item.title;
      const tag = item.recommended ? mint('  推荐') : '';
      line(marker + label + tag + (detail ? muted('    ' + item.hint) : ''));
    }
    line(muted('     ↑ ↓ 选择   Enter 确认   Esc 退出'));
    rows = choices.length + 1;
  };
  emitKeypressEvents(stdin);
  let handle;
  try {
    stdin.setRawMode(true);
    stdin.resume();
    stdout.write('\x1b[?25l');
    draw();
    return await new Promise((resolve, reject) => {
      /** 处理按键并更新选择。 */
      handle = (char, key) => {
        if (!key) return;
        if (key.name === 'escape' || (key.ctrl && ['c', 'd'].includes(key.name))) reject(cancel());
        else if (key.name === 'return' || key.name === 'enter') resolve(choices[index]);
        else {
          if (key.name === 'up' || char === 'k')
            index = (index + choices.length - 1) % choices.length;
          else if (key.name === 'down' || key.name === 'tab' || char === 'j')
            index = (index + 1) % choices.length;
          else if (/^[1-9]$/.test(char) && Number(char) <= choices.length) index = Number(char) - 1;
          else return;
          draw();
        }
      };
      stdin.on('keypress', handle);
    });
  } finally {
    if (handle) stdin.off('keypress', handle);
    stdin.setRawMode(raw);
    stdin.pause();
    stdout.write(`\x1b[${rows}A\r\x1b[J\x1b[?25h`);
  }
}

/** 普通文本输入使用系统行编辑器，保留输入法、粘贴和光标编辑。 */
export async function wizard(templates, defaults, validate) {
  const specified = templates.find((item) => item.key === defaults.template);
  const languages = [
    { key: 'ts', title: 'TypeScript', hint: 'TSX · 类型检查', recommended: true },
    { key: 'js', title: 'JavaScript', hint: 'JSX · 无需类型编译' },
  ];
  let language = defaults.language ?? specified?.language;
  if (!language) {
    line(blue('  ◆ ') + '选择开发语言');
    language = (await select(languages)).key;
  }
  line(mint('  ✓  ') + languages.find((item) => item.key === language).title);
  let choice = specified;
  if (!choice) {
    const implementation = language === 'js' ? 'jimple' : 'nest';
    let di = defaults.di;
    if (di == null) {
      line(blue('  ◆ ') + '是否开启依赖注入（DI）？');
      const answer = await select([
        { key: false, title: '否', hint: '组合函数 · 直接注册服务与视图' },
        {
          key: true,
          title: '是',
          hint: language === 'js' ? 'Jimple · 服务工厂' : '装饰器 · 构造器注入',
        },
      ]);
      di = answer.key;
    }
    choice = templates.find((item) => item.key === (di ? implementation : 'starter'));
  }
  const template = choice.key;
  line(mint('  ✓  ') + choice.title + muted('  ' + choice.hint));
  const rl = createInterface({ input: stdin, output: stdout });
  const controller = new AbortController();
  rl.on('SIGINT', () => controller.abort());
  rl.on('close', () => controller.abort());
  /** 读取用户输入并校验结果。 */
  async function ask(label, fallback, check) {
    for (;;) {
      const value =
        (
          await rl.question(blue('  ◇  ') + label + muted('  (' + fallback + ')') + '  ', {
            signal: controller.signal,
          })
        ).trim() || fallback;
      const error = check?.(value);
      if (!error) return value;
      line(warn('     ' + error));
    }
  }
  try {
    const directory =
      defaults.directory || (await ask('项目目录', 'my-moki-plugin', validate.folder));
    const id = defaults.id || (await ask('插件标识', validate.suggest(directory), validate.id));
    const name = defaults.name || (await ask('显示名称', choice.name, validate.name));
    return { directory, id, name, template, language, di: defaults.di };
  } catch (error) {
    if (controller.signal.aborted) throw cancel();
    throw error;
  } finally {
    rl.close();
  }
}

/** 展示工坊标识和本地工具使用的 SDK 版本。 */
export function intro() {
  line();
  line(blue('  ✦  Moki') + lilac('Down') + '  ' + muted('插件工坊  /  SDK ' + SDK_VERSION));
  line(muted('  │'));
}

/** 根据生成的项目路径及模板列出下一步开发命令。 */
export function done(path, manifest, template) {
  line(mint('  ✓  ') + manifest.name + muted('  ·  ' + manifest.id));
  line(muted('     ') + path);
  line();
  line(blue('  ◇  ') + '开始开发');
  const cd = "cd '" + path.replaceAll("'", "''") + "'";
  for (const step of [cd, 'npm install', 'npm run check', 'npm run dev'])
    line(muted('  │  ') + step);
  line();
  line(lilac('  ✦  ') + '设置 → 插件 → 插件开发，连接终端输出的本机地址。');
  if (['express', 'nest', 'jimple', 'starter', 'legacy'].includes(template))
    line('     打开 example.mnote，编辑文字即可看到实时统计。');
  line(muted('     npm run check:ui 检查当前 SDK 支持的界面，dev 和 build 自动执行。'));
  line(muted('     npm run build 生成可安装的插件包。'));
}

/** 展示实际监听的本机地址与开发会话操作方法。 */
export function development(url) {
  intro();
  line(mint('  ✓  ') + '开发服务已启动');
  line(muted('  │  ') + blue(url));
  line();
  line(lilac('  ✦  ') + '设置 → 插件 → 插件开发，连接上面的本机地址。');
  line(muted('     保存代码自动重载，按 Ctrl+C 退出。'));
}

/** 将首轮打包和热更新结果显示在同一终端。 */
export function buildStatus({ manifest, error, duration }) {
  if (error) {
    line(warn('  ×  构建失败  ') + error);
    return;
  }
  line(
    mint('  ✓  ') + manifest.name + muted('  v' + manifest.version + '  ·  ' + duration + ' ms'),
  );
}
