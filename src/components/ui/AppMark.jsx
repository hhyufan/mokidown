/** @file 按界面场景显示应用图标、Moki 徽章或完整字标。 */

// 应用图标取自 icon.icns 中的 1024×1024 原图。
import { layout } from './layout';
import iconUrl from '@/assets/app-icon.png';
import mokiIconUrl from '@/assets/moki-icon.png';
// 完整产品字标：左侧圆形 M 图标 + 手绘圆体「MokiDown」，两者是一体构图，
// 不能拆开单独使用，因此按整张图以高度为准等比缩放。
import wordmarkUrl from '@/assets/mokidown-wordmark.webp';
import { cn } from '@utils/classNames';
import './app-mark.scss';

/**
 * 显示不可拖动的装饰性品牌图片。图片本身带有透明边缘，保留原有轮廓。
 * @param {Object} props 标识选项。
 * @param {'app'|'moki'|'wordmark'} [props.variant='app'] 依次为软件图标、Moki 徽章和横向组合字标。
 * @param {number} [props.size=32] 图标的像素边长，横向字标则按此高度等比缩放。
 * @param {string} [props.className] 附加到图片的类名。
 * @returns {JSX.Element} 使用空替代文本的图片，按钮等交互容器需自行提供名称。
 */
export default function AppMark({ size = 32, className, variant = 'app' }) {
  const isWordmark = variant === 'wordmark';
  const src = isWordmark ? wordmarkUrl : variant === 'moki' ? mokiIconUrl : iconUrl;

  return (
    <img
      className={cn(
        'app-mark',
        variant === 'moki' && 'app-mark--moki',
        isWordmark && 'app-mark--wordmark',
        className,
      )}
      src={src}
      alt=""
      {...(isWordmark ? { height: size } : { width: size, height: size })}
      draggable={false}
      {...layout.variable('--app-mark-size', size + 'px')}
    />
  );
}
