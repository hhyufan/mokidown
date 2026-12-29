import { useState } from 'react';
import useFileStore from '@store/useFileStore';
import FileTree from './FileTree';
import ProjectExplorer from './ProjectExplorer';

export default function ExplorerModes() {
  const mode = useFileStore((state) => state.explorerMode);
  const [displayed, setDisplayed] = useState(mode);
  // Measure the incoming list at its final size. Keep the previous viewport
  // visible until the new mode has classified and loaded its first rows.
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
