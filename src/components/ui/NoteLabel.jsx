import { noteLabelWidth, noteMarkBrush } from '../../utils/noteMarks';
import { layout } from './layout';

/**
 * 编辑薄涂图例名称。按文字长度估算输入框宽度，用当前标记颜色绘制底纹。
 * @param {Object} props 其他输入属性传给原生文本框，默认最多输入 12 个字符。
 * @param {{label:string,color:string}} props.mark 当前标记的名称和颜色。
 * @param {(label:string)=>void} props.onChange 接收新名称，由调用方写回 mark.label。
 * @returns {JSX.Element} 受控的文本输入框。
 */
export default function NoteLabel({ mark, onChange, ...props }) {
  return (
    <input
      type="text"
      value={mark.label}
      maxLength={12}
      {...props}
      {...layout.noteLabel(noteLabelWidth(mark.label), noteMarkBrush(mark.color))}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
