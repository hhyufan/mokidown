import useEditorStore, { SETTINGS_TAB_ID } from '@store/useEditorStore';
import { playTool } from './toolPlayback';
import { openToolbar, playWash } from './toolbarPlayback';
import { playSidebar } from './sidebarPlayback';
import { playAppearance } from './appearancePlayback';
import { flushEditorBuffer } from '@utils/editorBuffer';
import { applyRegisteredEdits, sourceCaret } from '@/services/pluginEditor';
import { playSearch } from './searchPlayback';
import { demoTimeline } from './demoTimeline';
import { getDemoDocument, getReadingList } from './demoDocument';

const editor = useEditorStore.getState;

/** 一次导览仅使用内存中的示例标签，切换视图不会改变原工作区的布局偏好。 */
export function startDemo(language) {
  const note = getDemoDocument(language);
  let original = editor().activeTabId;
  const draft = { name: note.name, content: '', id: null };
  const reading = { name: note.readingName, content: getReadingList(language, note), id: null };
  let current = draft;
  const timeline = demoTimeline(note);
  const final = timeline.split.at(-1).content;
  const before = {
    writing: '',
    toolbar: timeline.writing.at(-1).content,
    wash: timeline.writing.at(-1).content,
    tasks: timeline.wash[0].content,
    mode: timeline.tasks.at(-1).content,
    split: timeline.mode.findLast((frame) => frame.content).content,
    terminal: final,
    console: final,
    sidebar: final,
    files: final,
    search: final,
  };
  const progress = {};
  let ownsSettings = false;
  let showingSettings = false;
  let stopped = false;
  activate(draft);

  /** 每次写入和清理前都同步编辑器，不能只看有延迟的脏标记。 */
  function untouched({ id, content } = current) {
    flushEditorBuffer(id);
    const tab = editor().tabs.find((item) => item.id === id);
    return tab?.tour && !tab.modified && !tab.path && editor().getTabContent(id) === content;
  }

  /** 复用已打开的示例。用户改写或保存过的标签留在工作区，后续演示另开一份。 */
  function activate(sample) {
    current = sample;
    if (sample.id && untouched(sample)) {
      editor().setActiveTab(sample.id);
    } else {
      if (sample.id) editor().releaseTourTab(sample.id);
      const { name, content } = sample;
      sample.id = editor().createUntitledTab({ name, content }, { tour: true });
    }
    return sample.id;
  }

  /** 文件列表和最近记录只切换本次导览的两篇笔记。 */
  function openNote(name) {
    if (!presenting() || !untouched()) return;
    if (name === reading.name) return activate(reading);
    if (name === draft.name) return activate(draft);
  }

  /** 进入相关步骤时展示真实视图。编辑器一旦被接手就不再写入，也不在别的标签上切换模式。 */
  function show(step) {
    if (stopped) return;
    if (showingSettings && step === 'preferences' && editor().activeTabId === SETTINGS_TAB_ID)
      return;
    if (showingSettings && editor().activeTabId === SETTINGS_TAB_ID)
      editor().setActiveTab(current.id);
    showingSettings = false;
    if (editor().activeTabId !== current.id || !untouched()) return;
    if (step === 'preferences') {
      showingSettings = true;
      if (editor().tabs.some((tab) => tab.id === SETTINGS_TAB_ID))
        editor().setActiveTab(SETTINGS_TAB_ID);
      else {
        ownsSettings = true;
        editor().openSettingsTab({ tour: { returnTabId: original } });
      }
      return;
    }
    editor().setViewMode(['split', 'terminal', 'console'].includes(step) ? 'split' : 'preview');
  }

  /** 实际设置页按需打开，留给演示动作决定切换时刻。 */
  function openSettings() {
    show('preferences');
  }

  /** 同步执行最小差异。只将精确匹配演示结果的正文设为新基线。 */
  function write(content) {
    let from = 0;
    while (from < current.content.length && current.content[from] === content[from]) from++;
    let end = 0;
    while (
      end < Math.min(current.content.length, content.length) - from &&
      current.content[current.content.length - end - 1] === content[content.length - end - 1]
    )
      end++;
    const edit = {
      from,
      to: current.content.length - end,
      text: content.slice(from, content.length - end),
    };
    const applied = applyRegisteredEdits(current.id, [edit], current.content);
    if (applied === null) return false;
    if (applied !== content || editor().getTabContent(current.id) !== content) {
      takeOver();
      return false;
    }
    current.content = content;
    editor().markTabSaved(current.id, content);
    return true;
  }

  /** 第三个 # 和第二个勾选标记都在真实源码位置演示。 */
  function editCaret(step) {
    const marker =
      step === 'mode' ? current.content.match(/^#{2,3} /m) : current.content.match(/- \[ \]/);
    if (!marker) return null;
    return sourceCaret(current.id, marker.index + marker[0].length - 1);
  }

  /** 跳步或重播都使用该步的起始正文。手工修改过的文档原样留在原标签。 */
  function prepare(step) {
    const baseline = before[step];
    const target = ['project', 'outline', 'recent'].includes(step) ? reading : draft;
    if (!presenting() || !untouched()) {
      dispose();
      original = editor().activeTabId;
      draft.id = reading.id = null;
      draft.content = baseline ?? final;
      stopped = showingSettings = ownsSettings = false;
    }
    if (current !== target || !target.id) activate(target);
    if (step !== 'wash' && editor().getActiveTab()?.tour?.toolbarVisible) editor().toggleToolbar();
    if (baseline === undefined) return;
    progress[step] = 0;
    // 后退和重播也从操作前的状态开始，避免在已经改成 ### 的标题上只讲解不演示。
    if (current.content.trimEnd() !== baseline.trimEnd()) {
      try {
        // 在源码与预览实例交接的间隙跳步时，新的编辑器将从示例标签读取正文。
        if (!write(baseline) && presenting() && untouched()) {
          if (editor().replaceTabContent(current.id, { content: baseline }))
            current.content = baseline;
        }
      } catch {
        takeOver();
        return;
      }
    }
    if (step in timeline || step === 'toolbar') editor().setViewMode('preview');
  }

  /** 只在当前示例标签上播放。收起后保存帧序号，回来继续，不重放已完成的步骤。 */
  function play(step, { point, typed, spotlight, done, fast = false } = {}) {
    if (presenting() && untouched()) {
      const controls = { point, done, fast };
      const sample = current.id;
      /** 切换文档或接手后不再触碰示例的选区和工具栏。 */
      const valid = () => sample === current.id && presenting() && untouched();
      if (step === 'toolbar') return openToolbar(controls, valid);
      const animateWash = step === 'wash' && !fast && !progress.wash;
      if (step === 'wash' && animateWash !== !!editor().getActiveTab()?.tour?.toolbarVisible)
        editor().toggleToolbar();
      if (animateWash) {
        return playWash(note.washText, controls, {
          valid,
          spotlight,
          /** 只认领实际薄涂命令产生的原文。序列化器可以在文末补换行。 */
          commit() {
            flushEditorBuffer(sample);
            const value = editor().getTabContent(sample);
            if (value.trimEnd() !== timeline.wash[0].content) return false;
            current.content = value;
            editor().markTabSaved(sample, value);
            progress.wash = 1;
            return true;
          },
          /** 动画中断时仅收起示例自己的工具栏。 */
          fold() {
            if (editor().getActiveTab()?.tour?.toolbarVisible) editor().toggleToolbar();
          },
        });
      }
      if (['theme', 'settings', 'preferences'].includes(step)) {
        if (step !== 'preferences') show(step);
        return playAppearance(step, controls, { openSettings });
      }
      if (!timeline[step]) show(step);
      if (step === 'search') return playSearch(current.id, note, { ...controls, spotlight });
      if (step === 'terminal' || step === 'console') return playTool(step, controls, language);
      if (['sidebar', 'files', 'project', 'outline', 'recent'].includes(step)) {
        return playSidebar(step, { ...controls, openNote }, language);
      }
    }
    const frames = timeline[step];
    if (!frames || !presenting() || progress[step] >= frames.length) {
      show(step);
      done?.();
      return;
    }
    let timer;
    let attempts = 0;
    let index = progress[step] ?? 0;
    if (fast || !frames.some((frame) => frame.view)) show(step);
    if (fast) index = frames.findLastIndex((frame) => frame.content != null);

    /** 等待真实编辑器挂载完成，在当前帧产生的内容上继续输入。 */
    function tick() {
      if (stopped || editor().activeTabId !== current.id || !untouched()) {
        done?.();
        return;
      }
      const frame = frames[index];
      try {
        if (frame.view) editor().setViewMode(frame.view);
        if (frame.point && !fast) {
          const source = ['hash', 'taskMarker'].includes(frame.point);
          const target = source ? editCaret(step) : frame.point;
          const limit = frame.point === 'start' ? 250 : source ? 25 : 75;
          if ((!target || point?.(target) === false) && attempts++ < limit) {
            timer = setTimeout(tick, 80);
            return;
          }
        }
        if (frame.content != null && !write(frame.content)) {
          if (!stopped && attempts++ < (step === 'writing' ? 200 : 80))
            timer = setTimeout(tick, 100);
          else done?.();
          return;
        }
        if (frame.type && !fast) {
          if (frame.cue) spotlight?.(true);
          typed?.();
        }
        if (frame.caret && !fast) typed?.(editCaret(step));
      } catch {
        // 真实视图被替换或已开始输入法合成时仅停止代演。
        takeOver();
        done?.();
        return;
      }
      // 每帧独立等待。首次挂载耗时不应缩短下一次切换视图的等待时间。
      attempts = 0;
      progress[step] = ++index;
      if (fast) progress[step] = frames.length;
      if (!fast && index < frames.length) {
        timer = setTimeout(tick, frames[index].delay);
      } else {
        timer = setTimeout(() => done?.(), fast ? 0 : 550);
      }
    }
    timer = setTimeout(tick, fast ? 0 : frames[index].delay);
    return () => clearTimeout(timer);
  }

  /** 接手编辑时不再自动改写示例，用户可以继续阅读其他说明。 */
  function takeOver() {
    stopped = true;
  }

  /** 编辑器切换造成的控件暂时消失，不应改变演示的顺序。 */
  function presenting() {
    const tab = editor().tabs.find((item) => item.id === current.id);
    return (
      !stopped &&
      tab?.tour &&
      !tab.modified &&
      !tab.path &&
      (editor().activeTabId === current.id ||
        (showingSettings && editor().activeTabId === SETTINGS_TAB_ID))
    );
  }

  /** 用户编辑过的笔记按普通未保存草稿保留，不抢回用户主动切换到的其他标签。 */
  function dispose() {
    stopped = true;
    if (showingSettings && editor().activeTabId === SETTINGS_TAB_ID)
      editor().setActiveTab(current.id);
    if (ownsSettings && editor().tabs.some((tab) => tab.id === SETTINGS_TAB_ID && tab.tour)) {
      editor().closeTab(SETTINGS_TAB_ID);
    }
    const closing = [];
    for (const sample of [draft, reading]) {
      if (!sample.id) continue;
      if (untouched(sample)) closing.push(sample.id);
      else editor().releaseTourTab(sample.id);
    }
    if (closing.includes(editor().activeTabId) && original) editor().setActiveTab(original);
    editor().closeTabs(closing);
  }

  return {
    /** 接手草稿后，向后续动作提供新建示例的标识。 */
    get id() {
      return current.id;
    },
    prepare,
    show,
    play,
    takeOver,
    dispose,
    presenting,
  };
}
