import { layout } from '@components/ui/layout';
import './moki.scss';

/** 把欢迎页的明暗两帧按相同的重心对齐。 */
const welcomeOffsets = { light: { left: '-3.4%', top: '0%' }, dark: { left: '3.2%', top: '0%' } };

/** 官网和编辑器共用图集裁切、符号旁的构图与换装动画，不依赖桌面主题仓库。 */
export default function MokiSpriteArtwork({ atlas, atlasKey, mode }) {
  const offsets = atlasKey === 'bust' ? welcomeOffsets : atlas.offset;
  return (
    <span
      aria-hidden="true"
      className={`moki-sprite moki-sprite--${mode} moki-sprite--${atlasKey}`}
    >
      {/* 两帧各占一层：切换主题时靠交叉淡入淡出完成"换装"，硬切会显得生硬（见 moki.scss）。 */}
      {['light', 'dark'].map((frame) => {
        // 没给偏移的素材（构图本身就是成品）就整张居中显示，不做微调。
        const offset = offsets?.[frame] || offsets?.light || { left: '0%', top: '0%' };
        return (
          <span
            key={frame}
            className={`moki-sprite__art moki-sprite__art--${frame}`}
            {...layout.sprite(atlas, frame, offset)}
          />
        );
      })}
    </span>
  );
}
