import { useEffect, useRef, useState } from 'react';
import FeatureScenes from '../../installer/src/FeatureScenes';

import { useTranslation } from 'react-i18next';
import { getScenes } from '../../installer/src/featureCopy';

/** 绘制单个功能介绍区。 */
function FeatureBlock({ index, scene, active }) {
  const stage = useRef(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      stage.current?.style.setProperty('--scene-scale', String(entry.contentRect.width / 746));
    });
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  return (
    <article
      className={`feature-block${index % 2 === 1 ? ' feature-block--flip' : ''}${active ? ' is-inview' : ''}`}
      data-moki-feature-block={index}
    >
      <div className="feature-block__inner">
        <div className="feature-block__copy">
          <span className="feature-block__eyebrow">
            0{index + 1} / {scene.label}
          </span>
          <h2>{scene.title}</h2>
          <p>{scene.description}</p>
        </div>
        <div className="feature-block__stage">
          <div className="feature-block__frame" ref={stage}>
            <FeatureScenes slide={index} active={active} loop />
          </div>
        </div>
      </div>
    </article>
  );
}

/** 组合站点各功能章节。 */
export default function FeatureSections() {
  const { i18n } = useTranslation();
  const scenes = getScenes();
  const [active, setActive] = useState(() => new Set());
  const blocks = useRef([]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        setActive((current) => {
          const next = new Set(current);
          for (const entry of entries) {
            const index = Number(entry.target.dataset.index);
            // Play only while the screen is on view: entering starts it,
            // leaving stops and unmounts it again.
            if (entry.isIntersecting) next.add(index);
            else next.delete(index);
          }
          return next;
        });
      },
      { rootMargin: '-10% 0px -25% 0px', threshold: 0 },
    );
    for (const block of blocks.current) {
      if (block) observer.observe(block);
    }
    return () => observer.disconnect();
  }, [i18n.language]);

  return (
    <div className="feature-sections">
      {scenes.map((scene, index) => (
        <div
          key={i18n.language + scene.label}
          ref={(node) => {
            blocks.current[index] = node;
          }}
          data-index={index}
          className="feature-block-host"
        >
          <FeatureBlock index={index} scene={scene} active={active.has(index)} />
        </div>
      ))}
    </div>
  );
}
