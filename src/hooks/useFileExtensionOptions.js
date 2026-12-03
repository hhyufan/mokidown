import { useMemo } from 'react';
import usePluginContributions from '@store/usePluginContributions';

const FILE_EXTENSIONS = [
  '.md', '.markdown', '.txt', '.json', '.yml', '.yaml', '.toml', '.ini',
  '.html', '.css', '.js', '.ts', '.jsx', '.tsx', '.vue',
  '.py', '.rs', '.go', '.java', '.cs', '.sh', '.bat', '.ps1',
  '.csv', '.xml', '.log',
];

export default function useFileExtensionOptions() {
  const pluginLanguages = usePluginContributions((state) => state.languages);
  const pluginCustomEditors = usePluginContributions((state) => state.customEditors);
  const pluginFileIcons = usePluginContributions((state) => state.fileIcons);

  return useMemo(() => {
    const extensions = new Set(FILE_EXTENSIONS);
    for (const group of [pluginLanguages, pluginCustomEditors, pluginFileIcons]) {
      for (const entry of group || []) {
        for (const ext of entry.extensions || []) {
          extensions.add(ext.startsWith('.') ? ext : `.${ext}`);
        }
      }
    }
    return [...extensions].map((value) => ({ value, label: value }));
  }, [pluginLanguages, pluginCustomEditors, pluginFileIcons]);
}
