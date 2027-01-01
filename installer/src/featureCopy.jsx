import i18n from '../../src/i18n';

/** 按安装流程组织演示场景。 */
export const getScenes = () => [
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
