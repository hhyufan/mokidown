import { label as caption } from './posterLabels';

const posters = [
  ['diagram', 'MERMAID'],
  ['suggest', 'AI COMPLETION'],
  ['find', 'GLOBAL SEARCH'],
  ['diff', 'LOCAL HISTORY'],
  ['picker', 'WINDOWS'],
  ['shell', 'TERMINAL'],
  ['snapshot', 'SNAPSHOT'],
  ['rename', 'PROJECT FILES'],
  ['plugins', 'LANGUAGE SERVICES'],
  ['ecosystem', 'PLUGIN ECOSYSTEM'],
  ['run', 'CODE BLOCKS'],
  ['fold', 'OUTLINE'],
  ['tasks', 'TASK LISTS'],
  ['html', 'HTML BLOCKS'],
  ['git', 'GIT CHANGES'],
  ['keys', 'SHORTCUTS'],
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
