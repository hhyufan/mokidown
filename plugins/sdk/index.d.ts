export type Tone = 'info' | 'success' | 'warning' | 'error';
export interface PluginDocument { id: string; path: string | null; name: string; content: string; checksum: string; language: string }
export interface TextEdit { from: number; to: number; text: string }
export interface StatusAction { id: string; title: string; command: string; args?: unknown; group?: string; disabled?: boolean }
export interface StatusItem { text: string; title?: string; command?: string; icon?: string; tone?: Tone; busy?: boolean; actions?: StatusAction[]; documentId?: string; args?: unknown }
export interface DocumentInfo { id: string; path: string | null; name: string; relativePath: string | null; active: boolean; modified: boolean }
export interface FileDecoration { extensions?: string[]; paths?: string[]; svg: string; title?: string }
export interface PluginBadge { text: string; color: string; mark?: string; superscript?: string }
export interface PluginFilePresentationSearch { query: string; mode: 'files' | 'content'; caseSensitive: boolean; matchedByName?: boolean; matchedLine?: string; lineNumber?: number }
export interface PluginFilePresentationEntry { name: string; header: string; search?: PluginFilePresentationSearch }
export interface PluginFilePresentationResult { badge?: PluginBadge; hidden?: boolean }
export interface VersionItem { id: string; label: string; meta?: string; rev?: number; content?: string; actionLabel?: string }
export interface VersionSource { path: string; title?: string; emptyText?: string; items: VersionItem[] }
export interface PluginContext { endpoint: string; workspace: boolean; workspaceId: string; apiVersion: 1; sdkVersion: string; capabilities: string[]; permissions: string[]; theme: 'light' | 'dark'; development: boolean }
export interface PluginSelection { documentId: string; from: number; to: number; text: string; checksum: string }
export interface LanguageTokenRule { token: string; foreground?: string; lightForeground?: string; darkForeground?: string; fontStyle?: string }
export interface MonarchTokenizer { defaultToken?: string; ignoreCase?: boolean; tokenizer: Record<string, unknown[]> }
export interface LanguageConfigurationSpec {
  comments?: { lineComment?: string; blockComment?: [string, string] };
  brackets?: [string, string][];
  autoClosingPairs?: Array<{ open: string; close: string }>;
  surroundingPairs?: Array<{ open: string; close: string }>;
  folding?: { offSide?: boolean; markers?: { start: string | RegExp; end: string | RegExp } };
}
export interface PluginLanguageFeatures { markdownImages?: boolean; base64Fold?: boolean; imagePasteAlt?: string }
export interface PluginLanguageDefinition {
  id: string;
  extensions: string[];
  aliases?: string[];
  features?: PluginLanguageFeatures;
  configuration?: LanguageConfigurationSpec;
  monarch?: MonarchTokenizer;
  tokenRules?: LanguageTokenRule[];
}
export interface PluginDyeLegendItem { color: string; label: string }
/** Theme-specific, bundled raster image data URLs. */
export interface PluginThemedArt { light: string; dark: string }
export type PluginUiBlock =
  | { type: 'heading'; level?: 1 | 2 | 3; text: string; align?: 'center'; badge?: PluginBadge }
  | { type: 'header'; title: string; tags?: Array<{ text: string; color?: string }>; controls?: PluginUiBlock[] }
  | { type: 'alert'; tone?: Tone; message: string }
  | { type: 'quote'; text: string; multiline?: boolean }
  | { type: 'section'; title: string; badge?: string; extra?: PluginUiBlock[]; children: PluginUiBlock[] }
  | { type: 'codeBlock'; id?: string; title?: string; text: string; language?: string; copyable?: boolean; tokens?: Array<{ text: string; dye?: string }> }
  | { type: 'inlineCodes'; items: string[] }
  | { type: 'tagList'; items: Array<{ label: string; color?: string }> }
  | { type: 'filterBar'; id: string; selected: string; options: Array<{ label: string; value: string; count?: number }> }
  | { type: 'select'; id: string; label?: string; value: string | number; options: Array<{ label: string; value: string | number }> }
  | { type: 'button'; id: string; label: string; variant?: 'primary' | 'default' | 'text' | 'danger'; icon?: string; payload?: unknown }
  | { type: 'input' | 'textarea'; id: string; label?: string; value: string; placeholder?: string; rows?: number }
  | { type: 'imageGallery'; id: string; items: Array<{ id: string; src: string; caption?: string; redactedLabel?: string; redactedColorSource?: string; rating?: string; ratingOptions?: Array<{ label: string; value: string; color?: string }>; tags?: string[]; meta?: unknown }>; emptyText?: string; captionPlaceholder?: string; ratingActionId?: string; captionActionId?: string; tagAddActionId?: string; tagRemoveActionId?: string; deleteActionId?: string; dropActionId?: string }
  | { type: 'empty'; title?: string; description: string; art?: PluginThemedArt; actions?: PluginUiBlock[] };
export interface PluginUiViewModel { blocks: PluginUiBlock[]; legend?: PluginDyeLegendItem[] }
export interface CustomEditorDefinition {
  id: string;
  title?: string;
  extensions: string[];
  kind?: 'ui' | 'html';
  defaultMode?: 'edit' | 'preview' | 'split';
  /** Initial mode for a document created in MokiDown. Falls back to defaultMode. */
  newFileMode?: 'edit' | 'preview' | 'split';
  html?: string;
}
export interface CustomEditorMessageEvent { viewId: string; documentId: string; payload: unknown }
export interface ImageAssetResult { dataUrl: string; mimeType?: string; resolvedPath: string }
export interface PickedImageFile { name: string; path: string; absolutePath: string; mimeType?: string; dataUrl: string }
export interface PluginApi {
  apiVersion: 1;
  sdkVersion: string;
  signal: AbortSignal;
  rpc<T = unknown>(method: string, args?: Record<string, unknown>): Promise<T>;
  context(): Promise<PluginContext>;
  capabilities: { get(): Promise<string[]>; has(name: string): Promise<boolean> };
  configuration: {
    get<T = Record<string, unknown>>(): Promise<T>;
    update(patch: Record<string, unknown>): Promise<Record<string, unknown>>;
    onDidChange<T = Record<string, unknown>>(callback: (config: T) => unknown): () => void;
  };
  theme: { get(): Promise<'light' | 'dark'>; onDidChange(callback: (theme: 'light' | 'dark') => unknown): () => void };
  notifications: { show(message: string, options?: { tone?: Tone; duration?: number }): Promise<boolean> };
  storage: { get<T = unknown>(key: string): Promise<T | undefined>; set(key: string, value: unknown): Promise<boolean>; keys(): Promise<string[]>; delete(key: string): Promise<boolean> };
  workspace: {
    list(path?: string): Promise<{ name: string; directory: boolean }[]>;
    read(path: string): Promise<{ content: string | null; checksum: string | null }>;
    write(path: string, content: string, expectedHash?: string | null): Promise<boolean>;
    delete(path: string, expectedHash: string): Promise<boolean>;
  };
  net: { request<T = unknown>(path: string, options?: { method?: 'GET' | 'PUT' | 'POST' | 'DELETE'; body?: unknown }): Promise<{ status: number; data: T }> };
  editor: {
    getActiveDocument(): Promise<PluginDocument | null>;
    getDocument(documentId: string): Promise<PluginDocument | null>;
    listDocuments(): Promise<DocumentInfo[]>;
    focusDocument(documentId: string): Promise<boolean>;
    getSelection(documentId?: string): Promise<PluginSelection | null>;
    setSelection(documentId: string, expectedChecksum: string, from: number, to?: number): Promise<boolean>;
    showDiff(options: { path?: string; content: string; label?: string; rev?: number; actions?: StatusAction[]; actionLabel?: string }): Promise<boolean>;
    showVersions(options: { path?: string; title?: string; items: VersionItem[] }): Promise<boolean>;
    reloadDocument(documentId: string): Promise<boolean>;
    applyEdits(documentId: string, expectedChecksum: string, edits: TextEdit[]): Promise<{ documentId: string; checksum: string }>;
    readImageAsset(documentId: string, src: string): Promise<ImageAssetResult>;
    pickImages(options?: { documentId?: string; multiple?: boolean; title?: string }): Promise<PickedImageFile[]>;
    onDidSave(callback: (event: { path: string; name: string }) => unknown): () => void;
    onDidChangeDocuments(callback: (documents: DocumentInfo[]) => unknown): () => void;
    onDidChangeContent(callback: (event: { documentIds: string[] }) => unknown): () => void;
  };
  languages: { register(definition: PluginLanguageDefinition): Promise<() => void>; remove(id: string): Promise<boolean> };
  customEditors: {
    register(definition: CustomEditorDefinition): Promise<() => void>;
    remove(id: string): Promise<boolean>;
    setViewModel(viewId: string, documentId: string, viewModel: PluginUiViewModel): Promise<boolean>;
    postMessage(viewId: string, documentId: string | null, payload: unknown): Promise<boolean>;
    onDidReceiveMessage(callback: (event: CustomEditorMessageEvent) => unknown): () => void;
  };
  clipboard: { writeText(text: string): Promise<boolean> };
  versions: { set(source: VersionSource): Promise<boolean>; remove(path: string): Promise<boolean>; onDidSelect(callback: (event: { rev: number; path?: string }) => unknown): () => void; onDidRequestRefresh(callback: (event: unknown) => unknown): () => void };
  styles: { setMarkdown(id: string, css: string): Promise<boolean>; remove(id: string): Promise<boolean> };
  commands: { register(id: string, title: string, callback: (args: unknown) => unknown): Promise<() => void> };
  statusBar: { set(id: string, item: StatusItem): Promise<boolean>; remove(id: string): Promise<boolean> };
  fileIcons: { set(id: string, item: FileDecoration): Promise<boolean>; remove(id: string): Promise<boolean> };
  fileBadges: { set(id: string, item: FileDecoration): Promise<boolean>; remove(id: string): Promise<boolean> };
  filePresentation: {
    register(definition: { id: string; extensions: string[] }, callback: (entries: PluginFilePresentationEntry[]) => Array<PluginFilePresentationResult | null> | Promise<Array<PluginFilePresentationResult | null>>): Promise<() => void>;
    refresh(id: string): Promise<boolean>;
  };
  tasks: { set(id: string, task: { title: string; status?: string; tone?: Tone; command?: string; args?: unknown; progress?: number; reveal?: boolean }): Promise<boolean>; remove(id: string): Promise<boolean> };
  on(name: string, callback: (payload: unknown) => unknown): () => void;
  onDispose(callback: () => void): () => void;
  dispose(): void;
}
export const SDK_VERSION: string;
export class PluginError extends Error { code: string; constructor(message: string, code?: string) }
export function createPluginClient(port: MessagePort, options?: { timeoutMs?: number }): PluginApi;
export function definePlugin(activate: (api: PluginApi) => void | (() => void) | Promise<void | (() => void)>): void;
