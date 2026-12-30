import { memo, useId } from 'react';
import { pathOf, filled } from './paths';
import { fontStack, lineHeight } from './paint';

/** 将单条标注绘制为矢量元素。 */
const Mark = memo(function Mark({ mark, index }) {
  const id = useId();
  const { tool, a, color, size, bold, backdrop, region } = mark;
  if (tool === 'text') {
    const padding = size * 0.16;
    return (
      <g
        data-mark-index={index}
        fontFamily={fontStack}
        fontSize={size}
        fontWeight={bold ? 700 : 500}
      >
        <rect
          className="image-editor__hit"
          x={a.x - padding}
          y={a.y - padding}
          width={mark.bounds.width + padding * 2}
          height={mark.bounds.height + padding * 2}
          fill="transparent"
        />
        {backdrop && (
          <rect
            x={a.x - padding}
            y={a.y - padding}
            width={mark.bounds.width + 2 * padding}
            height={mark.bounds.height + 2 * padding}
            rx={padding}
            fill={backdrop}
          />
        )}
        {mark.text.split('\n').map((line, i) => (
          <text
            key={i}
            xmlSpace="preserve"
            dominantBaseline="central"
            fill={color}
            x={a.x}
            y={a.y + (i + 0.5) * size * lineHeight}
          >
            {line}
          </text>
        ))}
      </g>
    );
  }
  const ink = region ? 'url(#' + id + ')' : color;
  const path = pathOf(mark);
  const movable = tool === 'shape' || tool === 'arrow';
  return (
    <g data-mark-index={movable ? index : undefined}>
      {region && (
        <defs>
          <pattern
            id={id}
            patternUnits="userSpaceOnUse"
            x={region.x}
            y={region.y}
            width={region.width}
            height={region.height}
            viewBox={'0 0 ' + region.width + ' ' + region.height}
          >
            <image
              href={mark.texture}
              width={region.width}
              height={region.height}
              preserveAspectRatio="none"
            />
          </pattern>
        </defs>
      )}
      <path
        data-mark={tool}
        d={path}
        stroke={filled(mark) ? 'none' : ink}
        strokeWidth={mark.width}
        fill={filled(mark) ? ink : 'none'}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {movable && index != null && (
        <path
          className="image-editor__hit"
          data-interior={(tool === 'shape' && mark.shape !== 'line' && !mark.fill) || undefined}
          d={path}
          fill={filled(mark) ? 'transparent' : 'none'}
          stroke="transparent"
          strokeWidth="12"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </g>
  );
});

/** 矢量层以原图为坐标系，拖动与缩放时浏览器按当前显示分辨率直接绘制。 */
export default function VectorLayer({ drawing }) {
  const { frame, history, draft, hiddenIndex } = drawing;
  return (
    <svg
      className="image-editor__vectors"
      data-interactive={(drawing.editable && drawing.tool === 'move') || undefined}
      preserveAspectRatio="none"
      viewBox={[frame.x, frame.y, frame.width, frame.height].join(' ')}
      shapeRendering="geometricPrecision"
      textRendering="geometricPrecision"
      aria-hidden="true"
    >
      {history.present.marks.map((mark, i) =>
        i !== hiddenIndex ? (
          <Mark key={i} index={i} mark={mark} />
        ) : (
          draft && <Mark key={i} mark={draft} />
        ),
      )}
      {draft && hiddenIndex < 0 && <Mark mark={draft} />}
    </svg>
  );
}
