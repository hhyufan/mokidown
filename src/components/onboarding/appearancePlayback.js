import { useAppearancePreview } from '@store/useAppearancePreview';
import useThemeStore from '@store/useThemeStore';
import { startThemeTransition } from '@utils/themeTransition';

const themeButton = '[data-tour="theme"]';
const settingsButton = '[data-tour="settings"]';
const sections = ['appearance', 'editor', 'shortcuts'];

/** 在真实工作区短暂预览另一种配色，不经由写入用户偏好的主题切换命令。 */
function playTheme({ point, done, fast }) {
  if (fast) {
    done();
    return;
  }
  const alternate = useThemeStore.getState().theme === 'dark' ? 'light' : 'dark';
  let timer;
  let transition;
  let stopped = false;
  /** 立即还原当前用户主题，包括演示期间在其他窗口做出的修改。 */
  function clear() {
    clearTimeout(timer);
    stopped = true;
    transition?.skipTransition();
    unsubscribe();
    if (!useAppearancePreview.getState().theme) return;
    document.documentElement.dataset.theme = useThemeStore.getState().theme;
    useAppearancePreview.setState({ theme: null });
  }
  const unsubscribe = useThemeStore.subscribe(() => {
    clear();
    done();
  });
  /** 两次点击都从按钮中心展开与正常切换相同的径向动画。 */
  function click(theme) {
    point(themeButton);
    timer = setTimeout(() => {
      transition = startThemeTransition(document.querySelector(themeButton), () => {
        if (stopped) return;
        document.documentElement.dataset.theme = theme ?? useThemeStore.getState().theme;
        useAppearancePreview.setState({ theme });
      });
      timer = setTimeout(theme ? () => click(null) : done, theme ? 1100 : 650);
    }, 430);
  }
  timer = setTimeout(() => click(alternate), 80);
  return clear;
}

/** 打开设置的通用页，再用实际导航依次展示外观、编辑器和快捷键。 */
export function playAppearance(step, controls, { openSettings }) {
  if (step === 'theme') return playTheme(controls);
  const { point, done, fast } = controls;
  const preferences = step === 'preferences';
  let timer;
  let attempts = 0;
  /** 引导不会抢回用户已经接手的设置导航。 */
  function changeSection(index) {
    if (!useAppearancePreview.getState().settingsPage || index === sections.length) {
      done();
      return;
    }
    const key = sections[index];
    if (!point(`.settings-nav [data-settings-section="${key}"]`)) {
      if (++attempts < 30) timer = setTimeout(() => changeSection(index), 80);
      else done();
      return;
    }
    timer = setTimeout(() => {
      if (!useAppearancePreview.getState().settingsPage) {
        done();
        return;
      }
      useAppearancePreview.setState({ settingsPage: key });
      timer = setTimeout(() => changeSection(index + 1), 820);
    }, 430);
  }
  /** 先指定临时分区再打开标签，避免显示或滚动到原先保存的搜索结果。 */
  function open() {
    useAppearancePreview.setState({
      settingsPage: fast && preferences ? sections.at(-1) : 'general',
    });
    openSettings();
    if (fast) done();
    else if (preferences) timer = setTimeout(() => changeSection(0), 220);
    else timer = setTimeout(done, 560);
  }
  if (fast || preferences) open();
  else {
    point(settingsButton);
    timer = setTimeout(open, 430);
  }
  return () => {
    clearTimeout(timer);
    useAppearancePreview.setState({ settingsPage: null });
  };
}
