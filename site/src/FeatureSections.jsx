import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import FeatureScenes from '../../installer/src/FeatureScenes';
import { getScenes } from '../../installer/src/featureCopy';
import { PosterFrame } from './PosterPlayer';

// 按工作流阅读。新加入安装器的场景即使还未指定顺序，也会显示在末尾。
const order = [
  'title',
  'split',
  'tasks',
  'fold',
  'html',
  'diagram',
  'tree',
  'find',
  'rename',
  'picker',
  'diff',
  'git',
  'run',
  'shell',
  'suggest',
  'plugins',
  'lsp',
  'ecosystem',
  'snapshot',
  'keys',
  'theme',
];

/** 每幕都有独立的正文和锚点。切换语言时只重启演示，保留章节及滚动位置。 */
export default function FeatureSections() {
  const { i18n } = useTranslation();
  // 脚本晚于首页加载时，浏览器可能已经错过首个锚点定位。
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id.startsWith('feature-'))
      document.getElementById(id)?.scrollIntoView({ behavior: 'instant' });
  }, []);
  const scenes = getScenes();
  const rank = new Map(order.map((id, index) => [id, index]));
  scenes.sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
  return (
    <div className="feature-sections">
      {scenes.map((scene, index) => (
        <article
          className={'feature-block' + (index % 2 ? ' feature-block--flip' : '')}
          key={scene.id}
          id={'feature-' + scene.id}
          data-demo={scene.id}
          data-moki-feature-block={index}
        >
          <div className="feature-block__inner">
            <div className="feature-block__copy">
              <span className="feature-block__eyebrow">
                {String(index + 1).padStart(2, '0')} / {scene.label}
              </span>
              <h2>{scene.title}</h2>
              <p>{scene.description}</p>
            </div>
            <PosterFrame>
              <FeatureScenes key={i18n.language} scene={scene} slide={index} active loop />
            </PosterFrame>
          </div>
        </article>
      ))}
    </div>
  );
}
