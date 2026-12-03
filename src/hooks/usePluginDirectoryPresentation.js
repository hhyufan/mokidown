import { useEffect, useState } from 'react';
import usePluginContributions from '@store/usePluginContributions';
import useExtensionStore from '@store/useExtensionStore';
import { getDirectoryContents } from '@utils/tauriApi';
import { presentPluginFiles } from '@/services/pluginFilePresentation';

export default function usePluginDirectoryPresentation(path, files, snapshotId, loading) {
  const providers = usePluginContributions((state) => state.filePresentations);
  const awaitingRegistration = useExtensionStore((state) => state.installed.some((entry) =>
    entry.enabled && !state.runtimeErrors[entry.package.id] &&
    entry.package.permissions.includes('ui.filePresentation') &&
    !providers.some((provider) => provider.pluginId === entry.package.id)));
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path || !providers.length || loading || awaitingRegistration) return undefined;
    let active = true;
    const input = snapshotId ? getDirectoryContents(path) : Promise.resolve(files);
    void input.then(async (entries) => {
      if (!active) return null;
      const presented = await presentPluginFiles(entries, providers, () => active);
      return presented === entries ? null : presented;
    })
    .then((entries) => { if (active) setResult({ path, providers, snapshotId, files, entries }); })
      .catch(() => { if (active) setResult({ path, providers, snapshotId, files, entries: [] }); });
    return () => { active = false; };
  }, [path, files, snapshotId, loading, providers, awaitingRegistration]);
  const ready = result?.path === path && result.providers === providers &&
    (result.entries !== null || (result.snapshotId === snapshotId && result.files === files));
  return {
    providers,
    pending: Boolean(path && (awaitingRegistration || (providers.length && !ready))),
    entries: providers.length && ready ? result.entries : null,
  };
}
