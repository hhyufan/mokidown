import { label as caption } from './posterLabels';

const posters = [
  ['diagram', 'MERMAID', 3],
  ['suggest', 'AI COMPLETION', 4],
  ['find', 'GLOBAL SEARCH', 2],
  ['diff', 'LOCAL HISTORY', 0],
  ['picker', 'WINDOWS', 2],
  ['shell', 'TERMINAL', 4],
  ['snapshot', 'SNAPSHOT', 1],
  ['rename', 'PROJECT FILES', 0],
  ['plugins', 'PLUGINS', 3],
  ['run', 'CODE BLOCKS', 4],
  ['fold', 'OUTLINE', 2],
  ['tasks', 'TASK LISTS', 0],
  ['html', 'HTML BLOCKS', 3],
  ['git', 'GIT CHANGES', 1],
  ['keys', 'SHORTCUTS', 2],
  ['title', 'WYSIWYG', 3, 0],
  ['split', 'SPLIT VIEW', 0, 1],
  ['lsp', 'MARKSMAN', 4, 2],
  ['theme', 'THEMES', 1, 3],
  ['tree', 'KNOWLEDGE TREE', 2, 4],
];

/** 线上展示和安装向导按同一份清单渲染，保留原有编辑场景的内部编号。 */
export function getScenes() {
  return posters.map(([id, label, mascot, legacy]) => ({
    legacy,
    id,
    label,
    mascot,
    tab: caption(id + '.tab'),
    title: (
      <>
        {caption(id + '.first')}
        <br />
        <em>{caption(id + '.second')}</em>
      </>
    ),
    description: caption(id + '.detail'),
  }));
}
