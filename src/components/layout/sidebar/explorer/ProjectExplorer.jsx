import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useFileStore from '@store/useFileStore';
import useEditorStore from '@store/useEditorStore';
import { getNextNewFileName, useFileManager } from '@hooks/useFileManager';
import EditorContextMenu from '@components/editor/EditorContextMenu';
import usePathContextMenu from '@hooks/usePathContextMenu';
import useExplorerDeletion from '@hooks/useExplorerDeletion';
import DeleteFileModal from '@components/overlays/DeleteFileModal';
import ExplorerDeleteButton from './ExplorerDeleteButton';
import { isSafUri, safDisplayName } from '@utils/tauriApi';
import { sortDirectoryContents } from '@utils/directoryContents';
import { ProjectTreeModel } from '@utils/projectTreeModel';
import { inspectProjectChildren, projectDirectoryProvider, projectRootSource } from '@/services/projectDirectories';
import { isMovedExplorerEntry } from '@/services/workspaceFiles';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import VirtualFileList from './VirtualFileList';
import { FILE_ROW_HEIGHT } from '@utils/virtualFileWindow';
import FileNameField from './FileNameField';
import { DEFAULT_FILE_EXTENSION } from '@utils/newFileDefaults';
import ExplorerNavigation from './ExplorerNavigation';
import ExplorerEntryIcon from './ExplorerEntryIcon';
import useExplorerSearch from '@hooks/useExplorerSearch';
import ExplorerMatchName from './ExplorerMatchName';
import PluginBadge from '@components/ui/PluginBadge';
import usePluginDirectoryPresentation from '@hooks/usePluginDirectoryPresentation';
import './project-explorer.scss';

export default function ProjectExplorer({ active = true, onReady }) {
  const { t } = useTranslation();
  const currentDir = useFileStore((state) => state.currentDir);
  const snapshot = useFileStore((state) => state.directoryIndex);
  const files = useFileStore((state) => state.files);
  const createdFiles = useFileStore((state) => state.createdFiles);
  const createdFileReveal = useFileStore((state) => state.createdFileReveal);
  const loading = useFileStore((state) => state.directoryLoading);
  const error = useFileStore((state) => state.directoryError);
  const sortBy = useFileStore((state) => state.sortBy);
  const sortOrder = useFileStore((state) => state.sortOrder);
  const creationFolder = useFileStore((state) => state.projectCreationFolder);
  const setCreationFolder = useFileStore((state) => state.setProjectCreationFolder);
  const activeTabId = useEditorStore((state) => state.activeTabId);
  const { openFileFromPath, loadFilesOnly, loadDirectory, createFileInCurrentDir, createNextFileInDirectory } = useFileManager();
  const [model, setModel] = useState(null);
  const previousMoves = useRef(null);
  const movedPaths = snapshot?.movedPaths || (previousMoves.current?.model === model ? previousMoves.current.paths : null);
  useLayoutEffect(() => { previousMoves.current = { model, paths: movedPaths }; }, [model, movedPaths]);
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [stem, setStem] = useState('');
  const [extension, setExtension] = useState(DEFAULT_FILE_EXTENSION);
  const [createError, setCreateError] = useState('');
  const [selected, setSelected] = useState(null);
  const pathMenu = usePathContextMenu(currentDir);
  const deletion = useExplorerDeletion(async ({ parent }) => {
    if (useFileStore.getState().currentDir !== currentDir) return;
    setSelected(null);
    setCreationFolder(null);
    if (parent.path === currentDir) await loadFilesOnly(currentDir);
    else if (model && !model.disposed) await model.refreshDirectory(parent);
  });
  // Tree selection follows browsing/searching. The editor's current document
  // is a separate state; switching editor tabs restores selection to that file.
  useEffect(() => { setSelected(null); }, [activeTabId]);
  const selectedPath = selected?.path || activeTabId;
  const [creationParent, setCreationParent] = useState(null);
  const [scrollTarget, setScrollTarget] = useState(null);
  const [expanding, setExpanding] = useState(false);
  const committing = useRef(null);
  const commitDraft = useRef(null);
  const creationSuggestion = useRef(null);
  const creationActivation = useRef(null);
  const surface = useRef(null);
  const canvas = useRef(null);
  const overlay = useRef(null);
  const activeController = useRef(null);
  const visibleStart = useRef(0);
  const animations = useRef([]);
  const rootTransition = useRef(false);
  const previousRows = useRef(null);
  const parentNavigation = useRef(null);
  const rememberRows = () => {
    // Virtual rows can move hundreds of pixels. Keep siblings at their final
    // hit targets and only introduce the rows revealed by this toggle.
    previousRows.current = new Set([...canvas.current?.querySelectorAll('[data-path]') || []]
      .map((element) => element.dataset.path));
  };
  useLayoutEffect(() => {
    if (rootTransition.current && model) {
      rootTransition.current = false;
      previousRows.current = null;
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches && canvas.current?.animate) {
        const timing = { duration: 260, easing: 'cubic-bezier(.22,.7,.25,1)', fill: 'both' };
        const incoming = canvas.current.animate([{ transform: 'translateY(-28px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], timing);
        const outgoing = overlay.current.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(28px)', opacity: 0 }], timing);
        animations.current = [incoming, outgoing];
        void Promise.all(animations.current.map((animation) => animation.finished)).catch(() => {}).finally(() => {
          if (animations.current[0] !== incoming) return;
          overlay.current?.replaceChildren();
          animations.current.forEach((animation) => animation.cancel());
          animations.current = [];
        });
      } else overlay.current?.replaceChildren();
      return;
    }
    if (!previousRows.current || !model || model.disposed || loading) return;
    const rows = canvas.current?.querySelectorAll('[data-path]');
    if (!rows?.length) return;
    if (canvas.current.querySelector('[aria-busy="true"][aria-expanded="true"]')) return;
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      for (const element of rows) {
        if (previousRows.current.has(element.dataset.path)) continue;
        // The current-file marker measures the icon during this animation.
        element.animate?.([{ opacity: 0 }, { opacity: 1 }],
          { duration: 150, easing: 'cubic-bezier(.2,.7,.3,1)' });
      }
    }
    previousRows.current = null;
  }, [model, revision, loading]);
  const snapshotId = snapshot?.id;
  const { providers, entries: presentedFiles, pending: presentationPending, refreshing } = usePluginDirectoryPresentation(currentDir, files, snapshotId, loading);
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const items = useMemo(() => snapshotId && !presentedFiles ? [] : sortDirectoryContents(presentedFiles ?? files, { sortBy, sortOrder }),
    [snapshotId, presentedFiles, files, sortBy, sortOrder]);

  useEffect(() => () => {
    activeController.current?.dispose();
    animations.current.forEach((animation) => animation.cancel());
  }, []);

  useEffect(() => {
    if (!currentDir) { activeController.current?.dispose(); activeController.current = null; setModel(null); return undefined; }
    // Keep the old viewport resident while the new snapshot and its first page
    // load. Publishing an empty/loading tree here causes visible flashes.
    if (loading || presentationPending) return undefined;
    const previousRoot = activeController.current?.root;
    const sameRoot = previousRoot?.file.path === currentDir;
    let cancelled = false;
    const name = isSafUri(currentDir) ? safDisplayName(currentDir)
      : currentDir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || currentDir;
    const controller = new ProjectTreeModel({
      root: { path: currentDir, name, is_dir: true }, items,
      source: presentedFiles ? null : projectRootSource(latestSnapshot.current), loading,
      openDirectory: projectDirectoryProvider({ sortBy, sortOrder, providers }),
      onChange: () => { if (activeController.current === controller) setRevision((value) => value + 1); },
    });
    controller.presentationProviders = providers;
    controller.presentedFiles = presentedFiles;
    const navigation = parentNavigation.current;
    void (async () => {
      if (!controller.root.source) controller.root.items = await inspectProjectChildren(items, () => !cancelled);
      if (cancelled) return;
      let nextSelected = null;
      if (navigation?.parent === currentDir) {
        const position = await controller.reveal({ path: navigation.child }, () => !cancelled);
        if (position != null && !cancelled) {
          const row = controller.get(position);
          const child = row.node?.expanded ? row.node : controller.toggle(row);
          if (child?.loading) await child.ready;
          nextSelected = row.file;
        }
      } else if (sameRoot) {
        if (!previousRoot.expanded) controller.collapse(controller.root);
        const restoreExpanded = async (branches, ancestors = []) => {
          for (const branch of branches) {
            if (cancelled) return;
            const position = await controller.reveal({ ...branch.file, ancestors }, () => !cancelled);
            if (position == null || cancelled) continue;
            const expanded = controller.toggle(controller.get(position));
            if (expanded?.loading) await expanded.ready;
            if (expanded && !expanded.error) await restoreExpanded(branch.branches, [...ancestors, branch.file.path]);
          }
        };
        await restoreExpanded(previousRoot.branches);
      }
      const visibleRows = Math.ceil((canvas.current?.clientHeight || 640) / FILE_ROW_HEIGHT);
      const start = sameRoot ? Math.min(visibleStart.current, Math.max(0, controller.count - visibleRows)) : 0;
      await controller.preload(start, start + visibleRows + 1);
      if (cancelled || controller.disposed) return;
      const previous = activeController.current;
      if (previous && previous.root.file.path !== currentDir && canvas.current && overlay.current) {
        animations.current.forEach((animation) => animation.finish());
        animations.current = [];
        const clone = canvas.current.cloneNode(true);
        overlay.current.replaceChildren(clone);
        const oldList = canvas.current.querySelector('.file-tree__list');
        const copyList = clone.querySelector('.file-tree__list');
        if (oldList && copyList) copyList.scrollTop = oldList.scrollTop;
        rootTransition.current = true;
      }
      parentNavigation.current = null;
      activeController.current = controller;
      setModel(controller);
      if (previous?.root.file.path !== currentDir) {
        setSelected(nextSelected);
        setScrollTarget({ index: 0 });
      }
      setExpanding(false);
      previous?.dispose();
    })().catch((failure) => {
      if (!cancelled) { setCreateError(String(failure)); controller.dispose(); }
    });
    return () => { cancelled = true; if (activeController.current !== controller) controller.dispose(); };
  }, [currentDir, snapshotId, items, loading, sortBy, sortOrder, presentedFiles, providers, presentationPending]);

  const presentationReady = !presentationPending && model?.presentationProviders === providers &&
    (!providers.length || model?.presentedFiles === presentedFiles);
  const displayModel = (!presentationPending || refreshing) && (!providers.length || model?.presentationProviders === providers);
  const ready = !loading && presentationReady && model?.root.file.path === currentDir && model?.root.source?.id === (presentedFiles ? undefined : snapshotId);
  useLayoutEffect(() => {
    if (ready || !currentDir || error || createError) onReady?.();
  }, [ready, currentDir, error, createError, onReady]);
  useLayoutEffect(() => {
    if (model?.root.file.path === currentDir && model.presentationProviders === providers) {
      model.setAddedFiles(model.root, createdFiles.filter((file) => !file.projectParent && file.presentationProviders === providers));
    }
  }, [model, currentDir, createdFiles, providers]);
  useEffect(() => {
    if (!ready || creating) return undefined;
    const reveal = createdFileReveal?.directory === currentDir ? createdFileReveal : null;
    const additions = new Map();
    for (const file of createdFiles) {
      if (!file.projectParent || file.presentationProviders !== providers) continue;
      const { path } = file.projectParent;
      if (!additions.has(path)) additions.set(path, []);
      additions.get(path).push(file);
    }
    if (!reveal && additions.size === 0) return undefined;
    let current = true;
    const sync = async () => {
      for (const files of additions.values()) {
        const position = await model.reveal(files[0].projectParent, () => current);
        if (!current || model.disposed) return;
        const node = position == null ? null : model.get(position)?.node;
        if (node) model.setAddedFiles(node, files);
      }
      if (!reveal || useFileStore.getState().createdFileReveal !== reveal) return;
      const { parent } = reveal;
      const entry = parent
        ? { ...reveal.entry, ancestors: [...(parent.ancestors || []), parent.path] }
        : reveal.entry;
      const index = await model.reveal(entry, () => current);
      if (!current || index == null || model.disposed ||
          useFileStore.getState().createdFileReveal !== reveal) return;
      setSelected(entry);
      setScrollTarget({ index, path: entry.path, align: 'end', directory: currentDir });
      useFileStore.setState({ createdFileReveal: null });
    };
    void sync().catch(() => {});
    return () => { current = false; };
  }, [ready, creating, createdFileReveal, createdFiles, currentDir, model, providers]);
  useEffect(() => { setCreating(false); setCreateError(''); setCreationFolder(null); setCreationParent(null); }, [currentDir, setCreationFolder]);
  useLayoutEffect(() => {
    const collapsed = Boolean(model && !model.root.expanded);
    if (useFileStore.getState().projectRootCollapsed !== collapsed) useFileStore.setState({ projectRootCollapsed: collapsed });
    if (collapsed) setCreating(false);
    if (!model?.draft) setCreating(false);
  }, [model, revision]);
  useEffect(() => () => useFileStore.setState({ projectRootCollapsed: false, projectCreationFolder: null }), []);
  useEffect(() => {
    if (!active) return undefined;
    let request = 0;
    let pending = false;
    const create = async (event) => {
      if (!ready || !model?.root.expanded) return;
      setScrollTarget(null);
      if (useFileStore.getState().createdFileReveal?.directory === currentDir) {
        useFileStore.setState({ createdFileReveal: null });
      }
      const operation = ++request;
      pending = true;
      const parent = creationFolder || { ...model.root.file, ancestors: [] };
      setCreateError('');
      const defaults = useFileStore.getState().getFolderFileDefaults(parent.path);
      const extension = defaults.extension || DEFAULT_FILE_EXTENSION;
      try {
        const previous = committing.current || (model.draft && commitDraft.current?.());
        if (previous && (await previous)?.ok === false) return;
        if (model.disposed || operation !== request) return;
        const next = defaults.stem || defaults.extension
          ? await getNextNewFileName(parent.path, { stem: defaults.stem, extension }).catch(() => null)
          : null;
        if (model.disposed || operation !== request) return;
        creationSuggestion.current = next && { name: next.name, stem: defaults.stem, extension, startIndex: next.index };
        creationActivation.current = event.detail;
        setCreationParent(parent);
        setStem(next?.stem ?? defaults.stem);
        setExtension(extension);
        const position = await model.startDraft(parent);
        if (position == null || model.disposed || operation !== request) return;
        setCreating(true);
        setScrollTarget({ index: position, align: 'end', horizontalOffset: Math.min(model.draft.node.depth, 12) * 16 });
      } catch (failure) {
        if (!model.disposed && operation === request) {
          model.cancelDraft(); setCreating(false); setCreationParent(null); setCreateError(String(failure));
        }
      } finally { if (operation === request) pending = false; }
    };
    window.addEventListener('explorer:newFileRequest', create);
    return () => {
      request++; window.removeEventListener('explorer:newFileRequest', create);
      const state = useFileStore.getState();
      if (pending || state.currentDir !== model?.root.file.path || state.directoryLoading || state.explorerMode !== 'project') model?.cancelDraft();
    };
  }, [active, ready, model, creationFolder, currentDir]);
  const ensureRange = useCallback((start, end, motion) => {
    visibleStart.current = motion.visibleStart;
    if (ready) model?.ensureRange(start, end, motion);
  }, [model, ready]);
  const withAncestors = (row) => {
    const ancestors = [];
    for (let parent = row.parent; parent && parent !== model.root; parent = parent.parent) ancestors.unshift(parent.file.path);
    return { ...row.file, ancestors };
  };
  const activate = (row) => {
    if (!row?.file) return;
    setSelected(withAncestors(row));
    if (row.file.is_dir) {
      setCreationFolder(withAncestors(row));
      // Empty folders stay selectable but must not expand (no arrow, no IO).
      const knownEmpty = row.node ? !row.node.loading && row.node.error === '' && !row.node.total && !row.node.addedFiles.length
        : model.directoryStateOf(row.file) === 'empty';
      if (knownEmpty && row.depth > 0) return;
      rememberRows(); model.toggle(row);
    } else openFileFromPath(row.file.path, row.file.name);
  };
  const search = useExplorerSearch({ root: loading || presentationPending ? '' : currentDir, recursive: true, version: snapshotId || files, providers,
    onMatch: async (file, isCurrent) => {
      if (!model || model.disposed) return;
      rememberRows();
      const position = await model.reveal(file, isCurrent);
      if (position == null || !isCurrent() || model.disposed) return;
      await model.preload(Math.max(0, position - 12), position + 40);
      if (!isCurrent() || model.disposed) return;
      setSelected(file); setScrollTarget({ index: position, path: file.path, align: 'center', revealMatch: true });
    },
  });
  const expandSelected = async () => {
    if (!selected?.is_dir || !model) return;
    rememberRows();
    setExpanding(true);
    try { await model.expandDescendants(selected); }
    catch (failure) { if (!model.disposed) setCreateError(String(failure)); }
    finally { if (activeController.current === model) setExpanding(false); }
  };
  const commitNewFile = () => {
    if (committing.current) return committing.current;
    if (!model?.draft) return;
    const name = stem.trim();
    if (!name) {
      model.cancelDraft(); setCreating(false); setCreationParent(null);
      return;
    }
    const parent = creationParent || { ...model.root.file, ancestors: [] };
    const fileName = extension && !name.endsWith(extension) ? `${name}${extension}` : name;
    const suggestion = creationSuggestion.current;
    const reveal = creationActivation.current;
    const projectDestination = parent.path === currentDir ? undefined : { root: currentDir, parent };
    const operation = suggestion?.name === fileName
      ? createNextFileInDirectory(parent.path, suggestion, { reveal, projectDestination })
      : createFileInCurrentDir(fileName, parent.path, { reveal, projectDestination });
    committing.current = operation.then((result) => {
      if (!model.disposed && activeController.current === model) {
        model.cancelDraft({ restore: !result?.ok });
        setCreating(false);
        setCreationParent(null);
      }
      return result;
    }).catch((failure) => {
      if (!model.disposed && activeController.current === model) {
        model.cancelDraft(); setCreating(false); setCreationParent(null); setCreateError(String(failure));
      }
      return { ok: false };
    }).finally(() => { committing.current = null; });
    return committing.current;
  };
  useLayoutEffect(() => { commitDraft.current = commitNewFile; });

  if (!currentDir) return <MokiStatusEmpty title={t('empty.files.title')} hint={t('empty.files.hint')} />;

  return <div className="file-tree project-tree" ref={surface}>
    <DeleteFileModal {...deletion.dialog} />
    <EditorContextMenu menu={pathMenu.menu} onClose={pathMenu.closeMenu} />
    <ExplorerNavigation search={search} project busy={!ready}
      onParent={(parent) => { search.setQuery(''); model?.cancelExpansion(); parentNavigation.current = { parent, child: currentDir }; void loadDirectory(parent); }}
      canOpenSelected={Boolean(ready && selected?.is_dir && selected.path !== currentDir)}
      onOpenSelected={() => { if (selected?.is_dir && selected.path !== currentDir) { search.setQuery(''); model?.cancelExpansion(); void loadDirectory(selected.path); } }}
      onExpandSelected={expandSelected} canExpandSelected={Boolean(ready && selected?.is_dir && !expanding)}
      onCollapseAll={() => { rememberRows(); model?.collapseAll(); setScrollTarget({ index: 0 }); }}
      canCollapseAll={Boolean(model && model.root.expanded)} />
    {error && <div className="file-tree__status" role="alert">{error}</div>}
    <div className="project-tree__body" aria-busy={!ready}>
    <div className="project-tree__canvas" ref={canvas} inert={!ready ? '' : undefined}>
    {displayModel && model && !model.disposed && <VirtualFileList
      resetKey={model.root.file.path}
      currentFilePath={activeTabId}
      scrollTarget={scrollTarget?.directory && scrollTarget.directory !== currentDir ? null : scrollTarget}
      role="tree"
      ariaLabel={t('sidebar.project.title')}
      count={model.count}
      pinnedIndex={model.draftPosition}
      dataVersion={`${snapshotId || 'legacy'}:${revision}`}
      onRangeChange={ensureRange}
      isRowReady={(position) => { const row = model.get(position); return Boolean(row?.file || row?.draft || row?.status === 'error'); }}
      renderRow={(position, style, { deferDetails }) => {
        const row = model.get(position);
        if (!row) return null;
        const indent = 8 + Math.min(row.depth, 12) * 16;
        if (row.draft) return <div key="new-file" className="file-tree__item file-tree__item--creating" style={{ ...style, width: '100%', paddingLeft: indent + 24, gap: 6 }} data-parent-path={creationParent?.path}>
          <FileTypeIcon fileName={`${stem || 'untitled'}${extension}`} />
          <FileNameField stem={stem} extension={extension} onStemChange={setStem} onExtensionChange={setExtension}
            onCommit={commitNewFile} onCancel={() => { model.cancelDraft(); setCreating(false); setCreationParent(null); }} placeholder={t('sidebar.explorer.newFilePlaceholder')} autoFocus />
        </div>;
        if (row.status && row.status !== 'error') return null;
        if (row.status) return <div key={`status-${row.node.id}`} className="project-tree__status" role="alert" style={{ ...style, paddingLeft: indent + 24 }}>
          <span>{row.status === 'error' ? row.node.error : t(`sidebar.project.${row.status}`)}</span>
          {row.status === 'error' && <button type="button" onClick={() => row.node === model.root ? loadFilesOnly(currentDir) : model.retry(row.node)}>{t('sidebar.project.retry')}</button>}
        </div>;
        if (!row.file) return null;
        const { file, node } = row;
        if (isMovedExplorerEntry(movedPaths, file.path)) return null;
        const requestDeletion = (event) => {
          if (!row.parent) return;
          const parent = withAncestors({ file: row.parent.file, parent: row.parent.parent });
          deletion.request({ ...file, parent }, event);
        };
        const expanded = Boolean(node?.expanded);
        const isSelected = !creating && selectedPath === file.path;
        const isCurrent = activeTabId === file.path;
        const state = model.directoryStateOf(file);
        const failed = file.is_dir && Boolean(node?.error || ((!node || node.loading) && state === 'unreadable'));
        // A denied folder also has total === 0 (never assigned); it must keep its
        // arrow, otherwise collapsing hides the red error arrow entirely.
        const empty = file.is_dir && !failed && row.depth > 0 && model.draft?.node !== node
          && (node ? !node.loading && node.error === '' && !node.total && !node.addedFiles.length : state === 'empty');
        const name = <span className="project-tree__name"><ExplorerMatchName name={file.name} search={search} /></span>;
        return <div key={file.path} data-fit-viewport={file.pluginBadge ? 'true' : undefined}
          style={{ position: 'absolute', top: style.top, left: 0, width: '100%' }}>
          <div
          role="treeitem"
          tabIndex={0}
          aria-label={file.name}
          aria-level={row.depth + 1}
          aria-posinset={row.parent ? row.index + 1 : 1}
          aria-setsize={row.parent ? row.parent.total + row.parent.addedFiles.length : 1}
          aria-expanded={file.is_dir ? expanded : undefined}
          aria-busy={node?.loading || undefined}
          data-path={file.path}
          data-moki-tooltip={deferDetails ? undefined : file.path}
          data-reader-path={row.parent ? file.path : undefined}
          data-reader-directory={file.is_dir ? 'true' : undefined}
          data-drop-directory={file.is_dir ? file.path : undefined}
          data-reader-name={file.name}
          data-directory-path={row.parent?.file.path || currentDir}
          aria-selected={isSelected}
          aria-current={isCurrent ? 'true' : undefined}
          className={`project-tree__row${row.depth === 0 ? ' project-tree__row--root' : ''}${isSelected ? ' project-tree__row--active' : ''}${isCurrent ? ' project-tree__row--current' : ''}`}
          style={{ paddingLeft: indent, height: FILE_ROW_HEIGHT, width: '100%', boxSizing: 'border-box' }}
          onClick={(event) => { if (event.detail < 2) activate(row); }}
          onContextMenu={(event) => pathMenu.onPathMenu(event, file.path)}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
            if (['Enter', ' '].includes(event.key)) { event.preventDefault(); activate(row); }
            if (event.key === 'Delete' && row.parent) { event.preventDefault(); requestDeletion(event); }
            if (event.key === 'ArrowRight' && file.is_dir && !expanded) { event.preventDefault(); activate(row); }
            if (event.key === 'ArrowLeft' && file.is_dir && expanded) { event.preventDefault(); activate(row); }
          }}
        >
          {file.is_dir && !empty ? <button
            type="button" tabIndex={-1}
            className={`project-tree__toggle${expanded ? ' project-tree__toggle--expanded' : ''}${failed ? ' project-tree__toggle--error' : ''}`}
            aria-label={t(expanded ? 'sidebar.project.collapseFolder' : 'sidebar.project.expandFolder', { name: file.name })}
            onClick={(event) => { event.stopPropagation(); if (event.detail < 2) activate(row); }}
          ><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg></button>
            : <span className="project-tree__toggle-space" />}
          <span className="project-tree__icon"><ExplorerEntryIcon file={file} expanded={expanded && !empty} defer={deferDetails} /></span>
          {name}
          <PluginBadge badge={file.pluginBadge} variant="status" />
          {row.parent && <ExplorerDeleteButton file={file} defer={deferDetails} onClick={requestDeletion} />}
        </div></div>;
      }}
    />}
    </div>
    <div className="project-tree__overlay" ref={overlay} aria-hidden="true" inert="" />
    {expanding && <div className="project-tree__progress" role="status">{t('sidebar.project.expanding')}</div>}
    </div>
    {createError && <div className="file-tree__status" role="alert">{createError}</div>}
  </div>;
}
