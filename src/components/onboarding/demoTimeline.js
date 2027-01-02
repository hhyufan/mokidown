import { formatTextColorHtml, TEXT_COLOR_PRESETS } from '@utils/color';

export const wash = TEXT_COLOR_PRESETS.find((preset) => preset.id === 'amber');

/** 逐字演示正文。行首 Markdown 标记和首字一起落下，避免中间态被解析为空列表。 */
function typeLines(frames, from, to, cue) {
  const text = to.slice(from.length);
  let content = from;
  for (const token of text.match(/\n+(?:#{1,3} |[-] \[ \] |> )?.|^# .|[a-zA-Z]{1,2}|./gu) ?? []) {
    content += token;
    frames.push({
      delay: token.startsWith('\n') ? 245 : 82,
      content,
      type: true,
      cue: content.length > cue,
    });
  }
}

/** 在标题与正文、工具栏薄涂、清单、源码和分栏分别停下，说明刚刚发生的变化。 */
export function demoTimeline({ content, washText, taskText }) {
  const writing = content.slice(0, content.indexOf('\n\n>'));
  const washed = writing.replace(washText, formatTextColorHtml(wash.color, washText));
  const tasks = washed + content.slice(writing.length, content.lastIndexOf('\n\n## '));
  const checked = tasks.replace('- [ ] ' + taskText, '- [x] ' + taskText);
  const source = checked + content.slice(content.lastIndexOf('\n\n## '));
  const heading = source.replace('## ', '### ');
  const lines = [{ delay: 100, point: 'start' }];
  // 段落或第一个复选框刚出现就展开讲解，剩下的输入和勾选都在框内完成。
  typeLines(lines, '', writing, writing.lastIndexOf('\n\n') + 2);
  lines[1].delay = 500;
  const list = [];
  typeLines(list, washed, tasks, tasks.indexOf('- [ ] '));
  list.push({ delay: 300, point: 'check' }, { delay: 430, content: checked });
  return {
    writing: lines,
    wash: [{ delay: 0, content: washed }],
    tasks: list,
    mode: [
      { delay: 640, point: 'mode' },
      { delay: 430, view: 'edit' },
      { delay: 500, content: source },
      { delay: 680, point: 'hash' },
      { delay: 430, caret: true },
      { delay: 620, content: heading, caret: true },
      { delay: 1660, point: 'mode' },
      { delay: 430, view: 'preview' },
    ],
    split: [
      { delay: 640, point: 'split' },
      { delay: 430, view: 'split' },
      { delay: 720, point: 'taskMarker' },
      { delay: 430, caret: true },
      { delay: 510, content: heading.replace('- [ ] ', '- [x] ') },
    ],
  };
}
