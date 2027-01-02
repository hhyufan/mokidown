import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button, Tooltip } from '@components/ui';
import { CloseOutlined, MinusOutlined, ReloadOutlined } from '@components/ui/icons';
import { Bounds, Positioned } from '@components/ui/Primitives';
import { layout } from '@components/ui/layout';
import useConfigStore from '@store/useConfigStore';
import useEditorStore, { getMarkdownToolbarVisible } from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import { useHotkeys } from '@hooks/useHotkeys';
import { formatKeybinding } from '@utils/keybinding';
import { isImeComposing } from '@utils/keyboard';
import { preloadMonacoEditor } from '@utils/monacoRuntimeBoot';
import { rememberOnboarding } from '@/services/onboarding';
import {
  stops,
  visibleSteps,
  findAnchor,
  pointerTarget,
  typingCaret,
  targetArea,
} from './tourTargets';
import { startDemo } from './demoSession';
import TourPointer from './TourPointer';
import TourGuide from './TourGuide';
import TourCountdown from './TourCountdown';
import { useTourCountdown } from './useTourCountdown';
import { paletteLayout, placeTour } from './placement';
import './onboarding.scss';

/** 打开一次性笔记。关闭时只回收未接手的演示，恢复原先的工作区。 */
export default function Onboarding({ automatic, preparing, onClose }) {
  const { i18n } = useTranslation();
  const [session, setSession] = useState(null);
  const initial = useRef({
    automatic,
    onClose,
    language: i18n.language,
    before: document.activeElement,
  });
  useLayoutEffect(() => {
    const options = initial.current;
    if (
      options.automatic &&
      (useEditorStore.getState().tabs.length || useFileStore.getState().currentDir)
    ) {
      options.onClose();
      return;
    }
    const { before } = options;
    const demo = startDemo(options.language);
    setSession(demo);
    return () => {
      const restoreFocus = document.activeElement?.closest('.moki-tour');
      demo.dispose();
      if (restoreFocus)
        requestAnimationFrame(() => {
          // 欢迎页和设置在切换标签时会卸载，重建后需要重新找到入口。
          const target = before?.matches('[data-tour-start]')
            ? document.querySelector('[data-tour-start]')
            : before;
          if (target?.isConnected && !target.closest('[inert], [data-inactive]'))
            target.focus({ preventScroll: true });
        });
    };
  }, []);
  // 等待渲染时若外部打开了文件，立即结束准备，保留用户选择的标签。
  useLayoutEffect(() => {
    if (!preparing || !session) return;
    return useEditorStore.subscribe((state, previous) => {
      if (previous.activeTabId === session.id && state.activeTabId !== session.id)
        initial.current.onClose();
    });
  }, [preparing, session]);
  return session && !preparing && <Tour session={session} onClose={onClose} />;
}

/** 在真实工作区上标记控件。尺寸变化和滚动时重算气泡方向，不拦截用户操作工作区。 */
function Tour({ session, onClose }) {
  const { t } = useTranslation();
  const { keybindingOf } = useHotkeys();
  const showMoki = useConfigStore((s) => s.mokiDisplay !== 'hidden');
  const activeTab = useEditorStore((s) => s.activeTabId);
  const toolbarVisible = useEditorStore(getMarkdownToolbarVisible);
  const [paused, setPaused] = useState(false);
  const [autoPaused, setAutoPaused] = useState(false);
  const sidebar = useEditorStore((s) => s.sidebarVisible);
  const bubble = useRef(null);
  const highlight = useRef(null);
  const [steps, setSteps] = useState([]);
  const [selected, setSelected] = useState(null);
  const [position, setPosition] = useState(null);
  const index = Math.max(
    0,
    steps.findIndex((item) => item.id === selected),
  );
  const step = steps[index];
  const last = index === steps.length - 1;
  const shortcut =
    step?.key &&
    formatKeybinding(keybindingOf(step.key), /Mac|iPod|iPhone|iPad/.test(navigator.platform));

  /** 完成、跳过和重新查看都不影响用户的标签或文档。 */
  const close = useCallback(
    (completed = false) => {
      rememberOnboarding(completed);
      onClose();
    },
    [onClose],
  );

  const [replay, setReplay] = useState(0);
  const [skip, setSkip] = useState(false);
  /** 导览按钮只切换说明和演示步骤，不运行文档代码。 */
  const move = useCallback(
    (offset) => {
      if (offset > 0 && last) close(true);
      else if (steps[index + offset]) {
        setAutoPaused(false);
        setSkip(false);
        setReplay(0);
        session.prepare(steps[index + offset].id);
        setSelected(steps[index + offset].id);
      }
    },
    [close, index, last, steps, session],
  );

  /** 用户可以重看当前动作，尤其便于打开了减少动态效果的用户主动播放。 */
  const repeat = () => {
    setAutoPaused(false);
    session.prepare(step.id);
    setSkip(false);
    setReplay((count) => count + 1);
  };

  const [spotlight, setSpotlight] = useState(false);
  const [target, setTarget] = useState(null);
  const [caret, setCaret] = useState(null);
  const [arrived, setArrived] = useState(null);
  const playing = step && step.id !== arrived;
  // 默认先讲解再操作。需要先写出正文、选好文字或展开搜索面板时，等目标就绪再定位。
  const waiting = playing && step.waitForCue && !spotlight;
  // 薄涂只讲解工具栏和色板。收起后直接展示正文，不再给已上色的文字套框。
  const washResult = step?.id === 'wash' && !waiting && !toolbarVisible;
  useLayoutEffect(() => {
    if (paused || !step) return;
    setPosition(null);
    setTarget(null);
    setSpotlight(false);
    setCaret(null);
    setArrived(null);
    return session.play(step.id, {
      spotlight: setSpotlight,
      fast: skip || (!replay && window.matchMedia('(prefers-reduced-motion: reduce)').matches),
      /** 动效与编辑共同使用页面坐标，未挂载时等待真实元素。 */
      point: (action, click = true) => {
        setCaret(null);
        const next =
          typeof action === 'string'
            ? pointerTarget(action, click)
            : { x: action.left, y: action.top + action.height / 2, click, drag: action.drag };
        if (next) setTarget(next);
        return !!next;
      },
      /** 光标仅跟随代演中的文字，点击和停顿时隐藏。 */
      typed: (source) => setCaret(source === undefined ? typingCaret() : source),
      /** 动作结束只撤掉演示指针，已经开始的倒计时继续走。 */
      done: () => {
        setArrived(step.id);
        // 等首屏正文就绪再预热源码视图，避免首次启动时和所见即所得编辑器争用加载资源。
        if (step.id === 'writing') void preloadMonacoEditor('markdown').catch(() => {});
      },
    });
  }, [paused, step, session, skip, replay]);

  useLayoutEffect(() => {
    if (paused || washResult) return;
    let frame;
    let retry;
    const started = performance.now();
    let motionFrame;
    let last;
    /** 面板可能在操作中途挂载、替换或滑入。只跟随本步目标，几何尺寸不变时不触发渲染。 */
    const positionAt = (anchor) => {
      if (!anchor || !bubble.current) return;
      const bounds = bubble.current.getBoundingClientRect();
      const area = targetArea(step, anchor, bounds);
      let preferred = step.side;
      let fit;
      if (step.id === 'wash' && area.includesPanel) {
        // 色板展开时优先靠侧面，正文里的选区也留在视野中。
        preferred = innerWidth - area.right >= area.left ? 'right' : 'left';
        fit = paletteLayout(area, innerWidth, innerHeight);
      } else if (
        anchor.matches('.footer__toggle-sidebar, [data-tour-tool]') ||
        (step.id === 'tasks' && innerWidth - area.left <= bounds.width + 380)
      )
        preferred = 'top';
      const key = [
        area.left,
        area.top,
        area.right,
        area.bottom,
        bounds.width,
        bounds.height,
        innerWidth,
        innerHeight,
        preferred,
        fit,
      ];
      if (last && key.every((n, i) => n === last[i])) return;
      last = key;
      setPosition({ ...placeTour(area, bounds, innerWidth, innerHeight, preferred), fit });
    };
    /** 演示中的目标会从触发按钮变成面板，内容变化时也要在下一帧避开输入区域。 */
    const follow = () => {
      positionAt(findAnchor(step));
      motionFrame = requestAnimationFrame(follow);
    };
    /** 根据当前可见控件刷新步骤，优先保持正在阅读的那一项。 */
    const measure = () => {
      const demo = session.presenting();
      const anchor = step && findAnchor(step);
      // 用户接手后仍保留原步骤顺序。下一步会另开示例，不能因清单等尚未挂载而跳过。
      if (demo || !step || (!highlight.current && !anchor)) {
        const visible = visibleSteps(demo, step, !!highlight.current, sidebar);
        if (!visible.length) return;
        setSteps((old) =>
          old.length === visible.length && old.every((item, i) => item === visible[i])
            ? old
            : visible,
        );
      }
      if (waiting) return;
      if (anchor) positionAt(anchor);
      else if (step && demo && !playing) {
        last = null;
        // 编辑器与设置页按需挂载，不能让上一个步骤的框留在旧位置。
        setPosition(null);
        if (performance.now() - started > 3000) setPaused(true);
        else retry = setTimeout(schedule, 80);
      }
    };
    /** 同一帧内合并窗口、滚动和控件尺寸通知。 */
    const schedule = () => {
      cancelAnimationFrame(frame);
      clearTimeout(retry);
      frame = requestAnimationFrame(measure);
    };
    measure();
    if (playing && !waiting) motionFrame = requestAnimationFrame(follow);
    const observer = new ResizeObserver(schedule);
    if (bubble.current) observer.observe(bubble.current);
    for (const item of stops) {
      document.querySelectorAll(item.selector).forEach((node) => observer.observe(node));
    }
    const search = step?.id === 'search' && document.querySelector(step.selector);
    let changes;
    if (search) {
      /** 输入或选中后下拉框会重新挂载，跟踪新节点的尺寸。 */
      const trackPanel = () => {
        const panel = search.querySelector('.search-dropdown__panel');
        if (panel) observer.observe(panel);
        schedule();
      };
      changes = new MutationObserver(trackPanel);
      changes.observe(search, { childList: true });
      trackPanel();
    } else if ((step?.id === 'toolbar' || step?.id === 'wash') && !waiting) {
      // 拖动只改位置，ResizeObserver 不会通知。接手后代演已停止，仍需在同一帧对齐。
      const toolbar = document.querySelector('.ft[data-tour-toolbar]');
      changes = new MutationObserver((records) => {
        const changed = records.some(
          ({ type, addedNodes, removedNodes }) =>
            type === 'attributes' ||
            [...addedNodes, ...removedNodes].some((node) => node.matches?.('.ft__color-panel')),
        );
        if (changed) flushSync(() => positionAt(findAnchor(step)));
      });
      if (toolbar) changes.observe(toolbar, { attributeFilter: ['style', 'class'] });
      // 色板由 Portal 直接插入 body，在浏览器首次绘制前就把气泡移开。
      if (step.id === 'wash') changes.observe(document.body, { childList: true });
    }
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    document.addEventListener('transitionend', schedule);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(retry);
      cancelAnimationFrame(motionFrame);
      changes?.disconnect();
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
      document.removeEventListener('transitionend', schedule);
    };
  }, [
    step,
    activeTab,
    paused,
    playing,
    session,
    sidebar,
    waiting,
    toolbarVisible,
    washResult,
    replay,
    position?.fit,
  ]);

  useLayoutEffect(() => {
    /** 高亮框本身穿透鼠标。用它的实际边界识别框内点击，原控件仍收到完整的指针事件。 */
    const outside = (event) => {
      if (bubble.current?.contains(event.target)) return;
      // 用户接手正文或高亮区里的控件时停止翻页，不能在输入途中换回示例。
      setAutoPaused(true);
      if (
        step?.id === 'search' &&
        event.target.closest?.('.search-dropdown, .search-dropdown__scope-menu')
      )
        return;
      if (
        ['toolbar', 'wash'].includes(step?.id) &&
        event.target.closest?.('.ft, .ft__color-panel, [data-tour="toolbar"]')
      ) {
        if (playing) session.takeOver();
        return;
      }
      // 临时工具和目录的点击由组件接手，不提前卸载事件目标。
      if (event.target.closest?.('[data-tour-panel], [data-tour-tool]')) return;
      if (
        ['sidebar', 'files', 'project', 'outline', 'recent'].includes(step?.id) &&
        event.target.closest?.('.sidebar__tabs')
      )
        return;
      if (event.type !== 'pointerdown') {
        session.takeOver();
        if (waiting) setPaused(true);
        return;
      }
      const rect = highlight.current?.getBoundingClientRect();
      if (
        rect &&
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      )
        return;
      if (!paused) setPaused(true);
    };
    /** 仅气泡拥有焦点时使用方向键翻页，绝不接管编辑区的光标和输入法按键。 */
    const navigate = (event) => {
      if (paused || !bubble.current?.contains(event.target)) return;
      if (isImeComposing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') close();
      else if (waiting) {
        if (event.target !== bubble.current || !['ArrowRight', 'Enter'].includes(event.key)) return;
        setSkip(true);
      } else if (event.key === 'ArrowLeft') move(-1);
      else if (
        event.key === 'ArrowRight' ||
        (event.key === 'Enter' && event.target === bubble.current)
      )
        move(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const events = ['pointerdown', 'beforeinput', 'compositionstart', 'paste', 'drop', 'cut'];
    for (const name of events) window.addEventListener(name, outside, true);
    window.addEventListener('keydown', navigate, true);
    return () => {
      for (const name of events) window.removeEventListener(name, outside, true);
      window.removeEventListener('keydown', navigate, true);
    };
  }, [move, close, paused, playing, session, step, waiting]);

  useLayoutEffect(() => {
    if (!step || paused) return;
    if (document.activeElement?.closest('.search-dropdown, [data-tour-panel], [data-tour-tool]'))
      return;
    bubble.current?.focus({ preventScroll: true });
  }, [step, paused, playing, waiting, washResult]);

  // 快捷键切换标签不会触发 pointerdown。只响应实际切换，不把初始化或重挂载当成接手。
  const previousTab = useRef(activeTab);
  useLayoutEffect(() => {
    if (previousTab.current !== activeTab && !session.presenting()) setAutoPaused(true);
    previousTab.current = activeTab;
  }, [activeTab, session]);

  const ready = !!position || washResult;
  const seconds = useTourCountdown({
    round: step?.id + ':' + replay,
    enabled: ready && !paused && !autoPaused,
    playing,
    /** 计时结束后和手动点击走相同的步骤切换。 */
    advance: () => move(1),
  });

  if (!step) return null;
  const autoplay = (
    <TourCountdown
      seconds={ready ? seconds : null}
      paused={autoPaused}
      onToggle={() => setAutoPaused((value) => !value)}
    />
  );
  const replayButton = (
    <Tooltip title={t('onboarding.replay')} overlayClassName="moki-tour-tooltip" destroyOnHidden>
      <button
        type="button"
        className="moki-tour__replay"
        aria-label={t('onboarding.replay')}
        onClick={repeat}
      >
        <ReloadOutlined />
      </button>
    </Tooltip>
  );
  const closeButton = (
    <button
      type="button"
      className="moki-tour__close"
      aria-label={t('onboarding.skip')}
      onClick={() => close()}
    >
      <CloseOutlined />
    </button>
  );
  const navigation = (
    <>
      {index > 0 && (
        <Button type="text" size="small" onClick={() => move(-1)}>
          {t('onboarding.previous')}
        </Button>
      )}
      {autoplay}
      <Button type="primary" size="small" onClick={() => move(1)}>
        {t(last ? 'onboarding.finish' : 'onboarding.next')}
      </Button>
    </>
  );
  if (washResult && !paused)
    return createPortal(
      <div
        className="moki-tour"
        data-step={step.id}
        data-playing={!!playing}
        data-positioned={playing ? 'animating' : 'true'}
      >
        {playing && <TourPointer target={target} />}
        {(autoPaused || (!playing && seconds > 0)) && (
          <section ref={bubble} className="moki-tour__resume" tabIndex={-1} data-moki-surface="">
            {replayButton}
            {navigation}
            {closeButton}
          </section>
        )}
      </div>,
      document.body,
    );
  if (paused || waiting)
    return createPortal(
      <div className="moki-tour" data-step={step.id} data-paused={paused} data-playing={!paused}>
        {!paused && <TourPointer target={target} />}
        {!paused && caret && (
          <Bounds rect={caret} aria-hidden="true" className="moki-tour__caret" />
        )}
        <section ref={bubble} className="moki-tour__resume" tabIndex={-1} data-moki-surface="">
          {paused ? (
            <Button size="small" type="text" onClick={() => setPaused(false)}>
              {t('onboarding.resume')} · {t(`onboarding.${step.id}`)}
            </Button>
          ) : (
            <>
              <span>{t(`onboarding.${step.id}`)}</span>
              {autoplay}
              <Button size="small" type="text" onClick={() => setSkip(true)}>
                {t('onboarding.skipMotion')}
              </Button>
              <button
                type="button"
                className="moki-tour__minimize"
                aria-label={t('onboarding.pause')}
                onClick={() => setPaused(true)}
              >
                <MinusOutlined />
              </button>
            </>
          )}
          {closeButton}
        </section>
      </div>,
      document.body,
    );
  return createPortal(
    <div
      className="moki-tour"
      data-step={step.id}
      data-playing={!!playing}
      data-positioned={!position ? 'false' : playing ? 'animating' : 'true'}
    >
      {playing && <TourPointer target={target} />}
      {playing && caret && (
        <Bounds
          rect={caret}
          aria-hidden="true"
          className={
            ['mode', 'split'].includes(step.id)
              ? 'moki-tour__caret moki-tour__caret--source'
              : 'moki-tour__caret'
          }
        />
      )}
      {position && (
        <Bounds
          ref={highlight}
          className="moki-tour__frame"
          rect={position.rect}
          aria-hidden="true"
        />
      )}
      <Positioned
        as="section"
        ref={bubble}
        className="moki-tour__bubble"
        onPointerDown={
          step.id === 'wash' && playing ? (event) => event.stopPropagation() : undefined
        }
        onMouseDown={step.id === 'wash' && playing ? (event) => event.preventDefault() : undefined}
        data-moki-surface=""
        tabIndex={-1}
        aria-label={t('onboarding.title')}
        data-side={position?.side}
        data-palette-fit={position?.fit}
        data-guide-end={position?.guideAtEnd || undefined}
        x={position?.x ?? 0}
        y={position?.y ?? 0}
      >
        <i
          className="moki-tour__arrow"
          aria-hidden="true"
          {...layout.variable('--tour-arrow', (position?.arrow ?? 0) + 'px')}
        />
        {showMoki && <TourGuide step={step.id} position={position} />}
        <header>
          <h2>{t(`onboarding.${step.id}`)}</h2>
          {step.id !== 'status' && replayButton}
          <button
            type="button"
            className="moki-tour__minimize"
            aria-label={t('onboarding.pause')}
            onClick={() => setPaused(true)}
          >
            <MinusOutlined />
          </button>
          {closeButton}
        </header>
        <p aria-live="polite">
          {t(`onboarding.${step.id}Hint`)}
          {shortcut && <kbd>{shortcut}</kbd>}
        </p>
        <footer>
          <span className="moki-tour__count">
            {index + 1} / {steps.length}
          </span>
          {navigation}
        </footer>
      </Positioned>
    </div>,
    document.body,
  );
}
