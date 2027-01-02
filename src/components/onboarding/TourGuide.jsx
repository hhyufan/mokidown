import MokiSpriteArtwork from '@components/moki/MokiSpriteArtwork';
import { useDisplayTheme } from '@store/useAppearancePreview';

// 每个功能一张日夜双格图。只将 URL 编入导览模块，浏览器按步骤加载当前立绘。
const artwork = import.meta.glob('../../assets/characters/tour/*.webp', {
  eager: true,
  import: 'default',
});

/** 按气泡实际落点选画，避免翻转 M 发夹、代码符号和书页上的文字。 */
function guideScene(step, position) {
  if (step === 'toolbar') return 'toolbar-open';
  if (step === 'wash') return 'toolbar';
  if (step === 'writing' || step === 'tasks') {
    if (position?.side === 'right') return 'writing-left';
    if (position?.side === 'top') return 'writing-bottom';
    return 'writing';
  }
  if (['terminal', 'console'].includes(step) && position?.side === 'top') return step + '-bottom';
  if (step === 'sidebar' && position?.side === 'top') return 'sidebar-bottom';
  if (step === 'mode' && position?.side === 'top' && position.arrow < 100) return 'mode-bottom';
  return step;
}

/** 与欢迎页共用明暗换装效果，指示棒和功能道具随全身立绘一起等比缩放。 */
export default function TourGuide({ step, position }) {
  const mode = useDisplayTheme();
  const scene = guideScene(step, position);
  const src = artwork[`../../assets/characters/tour/${scene}.webp`];
  return (
    <div className="moki-tour__guide" aria-hidden="true">
      <MokiSpriteArtwork atlas={{ src }} atlasKey="tour" mode={mode} />
    </div>
  );
}
