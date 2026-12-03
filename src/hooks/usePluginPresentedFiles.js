import { useEffect, useMemo, useState } from 'react';
import useExtensionStore from '@store/useExtensionStore';
import usePluginContributions from '@store/usePluginContributions';
import { presentPluginFiles } from '@/services/pluginFilePresentation';

const EMPTY = [];

export default function usePluginPresentedFiles(files, enabled = true) {
  const providers = usePluginContributions((state) => state.filePresentations);
  const installed = useExtensionStore((state) => state.installed);
  const errors = useExtensionStore((state) => state.runtimeErrors);
  const { waiting, unaffected } = useMemo(() => {
    const unregistered = installed.filter(({ package: pkg, enabled }) => enabled && !errors[pkg.id] &&
      pkg.permissions.includes('ui.filePresentation') && !providers.some(({ pluginId }) => pluginId === pkg.id));
    const extensions = new Set(providers.flatMap((provider) => provider.extensions));
    for (const { package: pkg } of unregistered) {
      for (const ext of pkg.fileExtensions || []) extensions.add(ext);
    }
    const waiting = unregistered.some(({ package: pkg }) => !pkg.fileExtensions?.length);
    return { waiting: waiting || unregistered.length > 0, unaffected: waiting ? EMPTY : files.filter((file) =>
      !file.name?.includes('.') || !extensions.has(file.name.split('.').at(-1).toLowerCase())) };
  }, [errors, files, installed, providers]);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled || waiting || unaffected.length === files.length) return undefined;
    let active = true;
    void presentPluginFiles(files, providers, () => active)
      .then((items) => { if (active) setResult({ files, providers, items }); })
      .catch(() => { if (active) setResult({ files, providers, items: unaffected }); });
    return () => { active = false; };
  }, [enabled, files, providers, unaffected, waiting]);

  if (!enabled) return { files: EMPTY, pending: false };
  if (unaffected.length === files.length) return { files, pending: false };
  const ready = !waiting && result?.files === files && result.providers === providers;
  return { files: ready ? result.items : unaffected, pending: !ready };
}
