import { useEffect, useRef, useState } from 'react';
import { PosterFrame } from './PosterPlayer';

import { useTranslation } from 'react-i18next';
import { getScenes } from '../../installer/src/featureCopy';

const groups = [
  ['html', 'title', 'split', 'diagram'],
  ['find', 'rename', 'picker'],
  ['run', 'suggest', 'shell'],
  ['fold', 'tasks', 'tree'],
  ['diff', 'git', 'lsp'],
  ['plugins', 'keys', 'snapshot', 'theme'],
];

/** 每一组单独记住用户选中的演示，滚出可视区后卸载动画。 */
function FeatureBlock({ index, items, active }) {
  const [selected, setSelected] = useState(0);
  const scene = items[selected];
  return (
    <article
      className={`feature-block${index % 2 === 1 ? ' feature-block--flip' : ''}${active ? ' is-inview' : ''}`}
      data-moki-feature-block={index}
    >
      <div className="feature-block__inner">
        <div className="feature-block__copy">
          <div className="feature-block__tabs">
            {items.map((item, i) => (
              <button
                type="button"
                key={item.id}
                data-demo={item.id}
                aria-pressed={i === selected}
                onClick={() => setSelected(i)}
              >
                {item.tab}
              </button>
            ))}
          </div>
          <span className="feature-block__eyebrow">
            0{index + 1} / {scene.label}
          </span>
          <h2>{scene.title}</h2>
          <p>{scene.description}</p>
        </div>
        <div className="feature-block__stage">
          <PosterFrame scene={scene} slide={index} active={active} loop />
        </div>
      </div>
    </article>
  );
}

/** 组合站点各功能章节。 */
export default function FeatureSections() {
  const { i18n } = useTranslation();
  const scenes = new Map(getScenes().map((scene) => [scene.id, scene]));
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
      {groups.map((group, index) => (
        <div
          key={i18n.language + group[0]}
          ref={(node) => {
            blocks.current[index] = node;
          }}
          data-index={index}
          className="feature-block-host"
        >
          <FeatureBlock
            index={index}
            items={group.map((id) => scenes.get(id))}
            active={active.has(index)}
          />
        </div>
      ))}
    </div>
  );
}
