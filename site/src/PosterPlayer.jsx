import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FileAddOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  SearchOutlined,
} from '../../src/components/ui/icons';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import MokiAmbient from '../../src/components/moki/MokiAmbient';
import MokiSpriteArtwork from '../../src/components/moki/MokiSpriteArtwork';
import usePosterTheme from '../../installer/src/usePosterTheme';

const welcome = { src: '/assets/moki-day-night-bust.png' };

/** 保留每一幕的排版空间，只在接近视口时挂载动画和编辑器。 */
export function PosterFrame({ children }) {
  const stage = useRef(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const frame = stage.current;
    const size = new ResizeObserver(([entry]) => {
      frame.style.setProperty('--scene-scale', String(entry.contentRect.width / 746));
    });
    const visibility = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: '64px 0px',
    });
    size.observe(frame);
    visibility.observe(frame);
    return () => {
      size.disconnect();
      visibility.disconnect();
    };
  }, []);
  return (
    <div className="feature-block__frame" ref={stage}>
      {visible && children}
    </div>
  );
}

const actions = [
  ['moki.newDocument', FileAddOutlined],
  ['moki.openFile', FileTextOutlined, 'Ctrl+O'],
  ['moki.openFolder', FolderOpenOutlined],
  ['settings.shortcuts.action.search', SearchOutlined, 'Ctrl+P'],
];

/** 首屏沿用欢迎页的工作区布局和符号动效，用固定文件名代替用户的真实最近记录。 */
export default function WorkspaceIntro() {
  const { t } = useTranslation();
  const theme = usePosterTheme();
  return (
    <PosterFrame>
      <div className="feature-scene scene-welcome" aria-hidden="true">
        <div className="scene-surface scene-editor-card">
          <div className="moki-welcome">
            <div className="moki-welcome__header">
              <div className="moki-welcome__workspace">
                <h1>
                  <span>#</span>MokiDown Notes
                </h1>
                <div className="moki-welcome__path">C:\Notes</div>
              </div>
              <div className="moki-welcome__visual">
                <div className="moki-welcome__orbit" />
                <MokiAmbient />
                <MokiSpriteArtwork atlas={welcome} atlasKey="bust" mode={theme} />
              </div>
            </div>
            <div className="moki-welcome__columns">
              <div>
                <h2>{t('moki.startTask')}</h2>
                <div className="moki-welcome__rows">
                  {actions.map(([id, Icon, key]) => (
                    <div className="moki-welcome__row" key={id}>
                      <Icon />
                      <span className="moki-welcome__label">{t(id)}</span>
                      {key && <kbd>{key}</kbd>}
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h2>{t('moki.recent')}</h2>
                <div className="moki-welcome__rows">
                  {['guide.md', 'hello.js', 'total.ts', 'README.md'].map((name) => (
                    <div className="moki-welcome__row" key={name}>
                      <FileIcon fileName={name} size={19} />
                      <span className="moki-welcome__label">{name}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </PosterFrame>
  );
}
