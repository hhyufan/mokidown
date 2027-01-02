import i18n from '@/i18n';

/** 沿用安装器的写作示例，固定本次导览的语言和薄涂、勾选、检索所用文本。 */
export function getDemoDocument(language) {
  const t = i18n.getFixedT(language);
  const washText = t('onboarding.sample.washText');
  const taskText = t('onboarding.sample.taskText');
  const outlineTitle = t('onboarding.sample.outlineTitle');
  const content = [
    '# ' + t('onboarding.sample.title'),
    '',
    '## ' + t('onboarding.sample.first'),
    '',
    t('onboarding.sample.sentence', { washText }),
    '',
    '> ' + t('onboarding.sample.quote'),
    '',
    '- [ ] ' + taskText,
    '- [ ] ' + t('onboarding.sample.secondTask'),
    '',
    '## ' + outlineTitle,
    '',
    t('onboarding.sample.receipt'),
    '',
    '```javascript',
    'const prices = [12, 8, 5];',
    'const total = prices.reduce((a, b) => a + b, 0);',
    'console.log(total);',
    '```',
    '',
  ].join('\n');
  return {
    outlineTitle,
    searchText: t('onboarding.sample.searchText'),
    name: t('onboarding.sample.name'),
    readingName: t('onboarding.sample.readingName'),
    content,
    washText,
    taskText,
  };
}

/** 第二篇示例从清单展开到书店故事，让切换文档和大纲定位都有可见的变化。 */
export function getReadingList(language, { outlineTitle, content }) {
  const t = i18n.getFixedT(language);
  const bill = content.slice(content.indexOf('## ' + outlineTitle)).trimEnd();
  const paragraphs = [
    '# ' + t('onboarding.sample.readingTitle'),
    t('onboarding.sample.books'),
    '## ' + t('onboarding.sample.rainyTitle'),
    t('onboarding.sample.rain'),
    '> ' + t('onboarding.sample.invitation'),
    t('onboarding.sample.map'),
    '### ' + t('onboarding.sample.windowTitle'),
    t('onboarding.sample.travel'),
    t('onboarding.sample.date'),
    t('onboarding.sample.counter'),
    bill,
    '### ' + t('onboarding.sample.backTitle'),
    t('onboarding.sample.total'),
    t('onboarding.sample.table'),
    '## ' + t('onboarding.sample.homeTitle'),
    t('onboarding.sample.saying'),
    t('onboarding.sample.returnHome'),
    '> ' + t('onboarding.sample.closing'),
  ];
  return paragraphs.join('\n\n') + '\n';
}
