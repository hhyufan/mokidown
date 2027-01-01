import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LeftOutlined, RightOutlined } from '../../src/components/ui/icons';
import FeatureScenes from '../../installer/src/FeatureScenes';
import { getScenes } from '../../installer/src/featureCopy';
import { label } from '../../installer/src/posterLabels';

/** 每幕保持编辑器原始排版，在桌面和手机按同一比例缩放整个场景。 */
export function PosterFrame({ scene, ...props }) {
  const stage = useRef(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      stage.current?.style.setProperty('--scene-scale', String(entry.contentRect.width / 746));
    });
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="feature-block__frame" ref={stage}>
      <FeatureScenes key={scene.id} scene={scene} {...props} />
    </div>
  );
}

/** 首屏和安装器播放同一套海报，由每幕自己的结束事件决定何时翻页。 */
export default function PosterPlayer() {
  const { i18n } = useTranslation();
  const scenes = getScenes();
  const count = scenes.length;
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [active, setActive] = useState(false);
  const host = useRef(null);
  const timer = useRef(null);
  const scene = scenes[slide];
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setActive(entry.isIntersecting));
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => clearTimeout(timer.current), [slide, active, paused, i18n.language]);
  /** 手动翻页后固定当前场景，让访客完整看完对应操作。 */
  function move(offset) {
    setPaused(true);
    setSlide((current) => (current + offset + count) % count);
  }
  /** 等本幕结尾停留一秒再前进，避免过期回调覆盖手动翻页。 */
  const advance = useCallback(
    (finished) => {
      if (paused || !active) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(
        () => setSlide((current) => (current === finished ? (current + 1) % count : current)),
        1000,
      );
    },
    [paused, active, count],
  );
  return (
    <div className="poster-player" ref={host} data-scene={scene.id}>
      <PosterFrame
        key={i18n.language}
        scene={scene}
        slide={slide}
        active={active}
        onComplete={advance}
        loop={paused}
      />
      <div className="poster-player__controls">
        <span>
          {String(slide + 1).padStart(2, '0')} / {count}
        </span>
        <strong>{scene.tab}</strong>
        <button type="button" onClick={() => move(-1)} aria-label={label('prev')}>
          <LeftOutlined />
        </button>
        <button
          type="button"
          onClick={() => setPaused((current) => !current)}
          aria-label={label(paused ? 'play' : 'pause')}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path
              fill="currentColor"
              d={paused ? 'M3 1 14 8 3 15Z' : 'M3 2H6V14H3ZM10 2H13V14H10Z'}
            />
          </svg>
        </button>
        <button type="button" onClick={() => move(1)} aria-label={label('next')}>
          <RightOutlined />
        </button>
      </div>
    </div>
  );
}
