import { label as caption } from './posterLabels';
import i18n from '../../src/i18n';

/** 按安装流程组织演示场景。 */
const classic = () => [
  {
    label: 'WYSIWYG',
    title: (
      <>
        {i18n.t('installer.writeMoment')}
        <br />
        <em>{i18n.t('installer.becomeArticle')}</em>
      </>
    ),
    description: i18n.t('installer.markdownInput') + i18n.t('installer.formatAsYouWrite'),
  },
  {
    label: 'SPLIT VIEW',
    title: (
      <>
        {i18n.t('installer.seeAsYouWrite')}
        <br />
        <em>{i18n.t('installer.focusIdeas')}</em>
      </>
    ),
    description: i18n.t('installer.sideBySide') + i18n.t('installer.firstLine'),
  },
  {
    label: 'LSP',
    title: (
      <>
        {i18n.t('installer.writingDetails')}
        <br />
        <em>{i18n.t('installer.helpAtHand')}</em>
      </>
    ),
    description: i18n.t('installer.languageHelp') + i18n.t('installer.connectDocuments'),
  },
  {
    label: 'THEMES',
    title: (
      <>
        {i18n.t('installer.dayOrNight')}
        <br />
        <em>{i18n.t('installer.justRight')}</em>
      </>
    ),
    description: i18n.t('installer.customize') + i18n.t('installer.yourSpace'),
  },
  {
    label: 'KNOWLEDGE TREE',
    title: (
      <>
        {i18n.t('installer.scatteredIdeas')}
        <br />
        <em>{i18n.t('installer.buildKnowledge')}</em>
      </>
    ),
    description: i18n.t('installer.organizeNotes') + i18n.t('installer.traceIdeas'),
  },
];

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
  ['git', 'GIT', 1],
  ['keys', 'SHORTCUTS', 2],
];

/** 线上展示和安装向导按同一份清单渲染，保留原有编辑场景的内部编号。 */
export function getScenes() {
  return [
    ...posters.map(([id, label, mascot]) => ({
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
    })),
    ...classic().map((scene, legacy) => {
      const id = ['title', 'split', 'lsp', 'theme', 'tree'][legacy];
      return { ...scene, id, legacy, tab: caption(id), mascot: [3, 0, 4, 1, 2][legacy] };
    }),
  ];
}
