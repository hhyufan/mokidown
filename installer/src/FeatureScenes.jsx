import i18n from '../../src/i18n';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import LanguageDemo from './LanguageDemo';
import WorkflowDemo from './WorkflowDemo';
import SplitDemo from './SplitDemo';
import ThemeDemo from './ThemeDemo';

import remarkGfm from 'remark-gfm';
// 这里仅展示固定扩展名，复用编辑器的同一套图标，跳过文件系统和插件映射表。
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import '../../src/components/editor/markdown-preview.scss';
import '../../src/components/layout/sidebar/explorer/file-tree.scss';
import '../../src/components/layout/tab-bar/tabbar.scss';
import '../../src/components/layout/sidebar/sidebar.scss';
import '../../src/components/editor/tree-editor.scss';
import './feature-scenes.css';
import './posterTheme.scss';

const TreeDemo = lazy(() => import('./TreeDemo'));
const WritingDemo = lazy(() => import('./WritingDemo'));

import { sampleMarkdown } from './posterLabels';

/** 展示安装流程中的文档示例。 */
function DocumentPreview({ compact = false }) {
  const markdown = sampleMarkdown({ compact });
  return (
    <div className={`md-preview scene-markdown${compact ? ' scene-markdown--compact' : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
    </div>
  );
}

/** 渲染演示面板标题。 */
function PanelHeader({ name, extension = 'md' }) {
  return (
    <div className="tabbar scene-tabbar">
      <div className="tabbar__tabs">
        <div className="tabbar__tab tabbar__tab--active">
          <span className="tabbar__tab-icon">
            <FileIcon extension={extension} size={16} />
          </span>
          <span className="tabbar__tab-name">{name}</span>
          <span className="tabbar__tab-close">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </span>
        </div>
      </div>
      <span className="scene-layout-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M12 3v18" />
        </svg>
      </span>
    </div>
  );
}

/**
 * 按从零开始的页码渲染安装器的功能演示。退场时短暂保留画面，
 * 只有当前页能通过 onComplete 回报页码。loop 用于官网持续播放。
 */
export default function FeatureScenes({ slide, scene, active, onComplete, loop = false }) {
  const [retained, setRetained] = useState(active);
  const activeRef = useRef(active);
  activeRef.current = active;
  const present = active || retained;
  useEffect(() => {
    if (active) {
      setRetained(true);
      return undefined;
    }
    const timer = setTimeout(() => setRetained(false), 480);
    return () => clearTimeout(timer);
  }, [active]);
  /** 结束当前场景并通知安装器。 */
  const complete = useCallback(() => {
    if (activeRef.current) onComplete?.(slide);
  }, [slide, onComplete]);
  if (scene && scene.legacy === undefined)
    return (
      <div className="feature-scene scene-workflow" aria-label={scene.tab}>
        {present && (
          <WorkflowDemo scene={scene} complete={complete} Header={PanelHeader} loop={loop} />
        )}
      </div>
    );
  const legacy = scene?.legacy ?? slide;
  if (legacy === 0)
    return (
      <div className="feature-scene scene-wysiwyg" aria-label={i18n.t('installer.richTextDemo')}>
        <div className="scene-surface scene-editor-card">
          <PanelHeader name="ideas.md" />
          <div className="scene-demo-body">
            {present && (
              <Suspense fallback={<div className="scene-demo-loading" />}>
                <WritingDemo onComplete={complete} />
              </Suspense>
            )}
          </div>
          <div className="scene-editor-footer">
            <span>{i18n.t('installer.richText')}</span>
            <span>Markdown</span>
          </div>
        </div>
      </div>
    );
  if (legacy === 2)
    return (
      <div className="feature-scene scene-language" aria-label={i18n.t('installer.languageDemo')}>
        <div className="scene-surface scene-editor-card">
          <PanelHeader name="reading.md" />
          {present && <LanguageDemo onComplete={complete} />}
        </div>
      </div>
    );
  if (legacy === 3)
    return (
      <div className="feature-scene scene-themes" aria-label={i18n.t('installer.themesDemo')}>
        {present && (
          <ThemeDemo onComplete={complete}>
            <PanelHeader name="guide.md" />
            <DocumentPreview compact />
          </ThemeDemo>
        )}
      </div>
    );
  if (legacy === 4)
    return (
      <div className="feature-scene scene-organize" aria-label={i18n.t('installer.organizeDemo')}>
        {present && (
          <Suspense fallback={null}>
            <TreeDemo onComplete={complete} loop={loop} />
          </Suspense>
        )}
      </div>
    );
  return (
    <div className="feature-scene scene-write" aria-label={i18n.t('installer.splitDemo')}>
      <div className="scene-surface scene-editor-card">
        <PanelHeader name="guide.md" />
        {present && <SplitDemo onComplete={complete} />}
        <div className="scene-editor-footer">
          <span>Markdown</span>
          <span>UTF-8 &nbsp; · &nbsp; LF</span>
        </div>
      </div>
    </div>
  );
}
