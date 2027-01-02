import { useToolPreview } from '@components/editor/useToolPreview';
import i18n from '@/i18n';

const prompt = 'MokiDown > ';
const command = 'echo MokiDown';
const transcript = prompt + command + '\r\nMokiDown\r\n' + prompt;
const prices = '12 8 5';

/** 在导览自己的控制台演示交互式脚本。仅对三个示例数字求和，不求值文档中的代码。 */
function receipt(language) {
  const instruction = i18n.t('onboarding.sample.pricePrompt', { lng: language });
  const logs = [{ kind: 'stdout', text: 'receipt.js · ' + instruction + '\n' }];
  const total = prices.split(' ').reduce((sum, value) => sum + Number(value), 0);
  const result = [
    ...logs,
    { kind: 'stdin', text: prices + '\n' },
    { kind: 'stdout', text: total + '\n' },
  ];
  return { logs, result };
}

/** 演示命令回显或向脚本传入价格。用户接手和切步时取消剩余帧，只撤回本次面板。 */
export function playTool(step, { point, done, fast }, language) {
  const { logs, result } = receipt(language);
  const terminal = { toolTab: 'terminal', transcript };
  const output = { toolTab: 'output', logs: result, status: 'success', exitCode: 0 };
  const desktop = document.querySelector('[data-tour="terminal"]');
  let timer;
  let finished = false;
  /** 保留显示结果，等待导览切换到其他步骤。 */
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    done();
  }
  /** 仅移除当前回放拥有的临时面板。 */
  function clear() {
    clearTimeout(timer);
    if (useToolPreview.getState().preview?.clear === clear)
      useToolPreview.setState({ preview: null });
  }
  /** 交互仅改变本次展示，真实控制台的工具页和历史记录均不受影响。 */
  function choose(tab) {
    finish();
    show(tab === 'terminal' ? terminal : output);
  }
  /** 收起演示页时同步取消尚未完成的动画。 */
  function dismiss() {
    finish();
    clear();
  }
  /** 面板内容只驱动 React 和独立 xterm 的绘制。 */
  function show(frame) {
    useToolPreview.setState({ preview: { ...frame, step, clear, choose, dismiss } });
  }
  if (fast) {
    show(step === 'terminal' ? terminal : output);
    finish();
    return clear;
  }

  const frames = [];
  if (step === 'terminal') {
    frames.push(
      [100, '[data-tour="terminal"]'],
      [430, { toolTab: 'terminal', transcript: prompt }],
    );
    for (let i = 1; i <= command.length; i++) {
      frames.push([
        i === 1 ? 600 : 92,
        { toolTab: 'terminal', transcript: prompt + command.slice(0, i) },
      ]);
    }
    frames.push([410, terminal]);
  } else {
    // 桌面版从上一幕的回显切到输出；浏览器没有终端，直接从标签栏展开。
    if (desktop) show(terminal);
    const running = { toolTab: 'output', logs, status: 'running' };
    frames.push(
      [120, desktop ? '#output-tab' : '[data-tour="console"]'],
      [430, running],
      [420, '.output-console__footer input'],
    );
    for (let i = 1; i <= prices.length; i++) {
      frames.push([i === 1 ? 540 : 152, { ...running, input: prices.slice(0, i) }]);
    }
    frames.push([320, '.output-console__footer button[type="submit"]'], [430, output]);
  }
  /** 点击涟漪落下后才切换面板或显示结果。 */
  function next() {
    const frame = frames.shift();
    if (!frame) {
      timer = setTimeout(finish, 560);
      return;
    }
    const [delay, action] = frame;
    timer = setTimeout(() => {
      if (typeof action === 'string') point(action);
      else show(action);
      next();
    }, delay);
  }
  next();
  return clear;
}
