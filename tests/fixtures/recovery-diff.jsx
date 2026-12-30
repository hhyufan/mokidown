import { createRoot } from 'react-dom/client';
import * as monaco from 'monaco-editor';
import i18n from '../../src/i18n';
import EditorContent from '../../src/components/layout/content/EditorContent';
import Footer from '../../src/components/layout/footer/Footer';
import TabBar from '../../src/components/layout/tab-bar/TabBar';
import ThemeProvider from '../../src/components/ui/ThemeProvider';
import useEditorStore from '../../src/store/useEditorStore';
import useHistoryStore from '../../src/store/useHistoryStore';
import useThemeStore from '../../src/store/useThemeStore';
import '../../src/assets/styles/index.scss';
import '../../src/assets/styles/App.scss';

await i18n.changeLanguage('en');

const drafts = [
  { recoveryId: 'code', name: 'main.ts', path: '/project/main.ts', diskState: 'changed', diskContent: 'export const count = 1;\n', content: `export const count = 2;\n${'// recovered content\n'.repeat(35)}// complete draft ending` },
  { recoveryId: 'new', name: 'untitled.md', path: '', content: '# Unsaved new document\n' },
  { recoveryId: 'missing', name: 'missing.txt', path: '/project/missing.txt', diskState: 'missing', content: 'Recovered missing file\n' },
];
const options = new URLSearchParams(location.search);
if (options.has('glass')) {
  const common = Array.from({ length: 70 }, (_, index) => `// same line ${index}\n`).join('');
  drafts[0].diskContent = `export const count = 1;\n${common}`;
  drafts[0].content = `export const count = 2;\n${common}// complete draft ending`;
  document.body.classList.add('moki-has-background');
}
if (options.has('many')) {
  drafts[0].content += '\n// long recovered file'.repeat(75);
  drafts.push(...Array.from({ length: 60 }, (_, index) => ({ recoveryId: `extra-${index}`, name: `draft-${index}.txt`,
    path: `/project/${'long-folder/'.repeat(12)}draft-${index}.txt`, diskState: 'missing', content: `draft ${index}` })));
}
window.recoveryFixture = { monaco, theme: useThemeStore, restored: [], discarded: [] };

// 与启动恢复相同，每个草稿独立打开一个只读比较标签，切换时由编辑区管理模型。
const [first] = drafts.map(({ recoveryId, path, name, diskContent, content }) => {
  const file = path || name;
  return useHistoryStore.getState().openFileComparison(file, diskContent || '', {
    recoveryId,
    originalPath: file,
    modifiedPath: file,
    originalName: name,
    modifiedName: name,
    originalLabel: i18n.t(diskContent == null ? 'unsaved.noDiskContent' : 'sync.conflict.remote'),
    modifiedLabel: i18n.t('unsaved.recoveredContent'),
    modified: content,
  }, i18n.t('unsaved.recoveryTitle'));
});
useEditorStore.getState().setActiveTab(first);
useHistoryStore.getState().activateComparison(first);

/** 向恢复视图提交指定的冲突处理结果。 */
function resolveRecovery(id, restore) {
  window.recoveryFixture[restore ? 'restored' : 'discarded'].push(id);
  useHistoryStore.getState().clearDiff();
}

createRoot(document.getElementById('root')).render(
  <ThemeProvider>
    <div className={options.has('glass') ? 'app app--background' : 'app'}>
      <div className="app__main">
        <TabBar />
        <EditorContent onResolveRecovery={resolveRecovery} />
        <Footer />
      </div>
    </div>
  </ThemeProvider>,
);
