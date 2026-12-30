import { useState } from 'react';
import useFileStore from '@store/useFileStore';
import FileTree from './FileTree';
import ProjectExplorer from './ProjectExplorer';

/** 在目录浏览和项目树之间切换，新列表首屏就绪前保留原列表的可见内容。 */
export default function ExplorerModes() {
  const mode = useFileStore((state) => state.explorerMode);
  const [displayed, setDisplayed] = useState(mode);
  // 让新列表按最终尺寸测量首屏，等 onReady 回调后再切换可见面板。
  const switching = mode !== displayed;
  return <div className="explorer-mode">
    {(switching ? [displayed, mode] : [mode]).map((name) => {
      const Explorer = name === 'project' ? ProjectExplorer : FileTree;
      const incoming = name !== displayed;
      return <div key={name} className="explorer-mode__pane" data-incoming={incoming || undefined}
        inert={switching ? '' : undefined}>
        <Explorer active={name === mode} onReady={incoming ? () => setDisplayed(name) : undefined} />
      </div>;
    })}
  </div>;
}
