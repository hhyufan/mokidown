// 所有展开的分支共享分页缓存上限，避免内存占用随单个目录的文件总量增长。
export const PROJECT_CACHE_PAGES = 16;
import { explorerPathKey, extraExplorerRows, parentDirectory } from './explorerPaths';

/**
 * 维护项目树的可见行索引。节点只记录直接子项总数、已展开的分支及其可见行数，
 * 大目录通过分页源按需取行，无需为每个文件构造节点或在展开时铺平整棵树。
 * 视图可先调用 ensureRange 请求可见区，再用 get 同步取行。页面就绪后按帧通知 onChange，
 * 销毁时须调用 dispose 释放自有的目录索引。
 */
export class ProjectTreeModel {
  /**
   * 从已取得的根目录快照建立展开的根行。传入分页源时，直接采用它的总数和已有页面。
   * @param {Object} options 当前项目的快照、目录读取入口和视图回调。
   * @param {Object} options.root 根目录条目，含 path、name 和 is_dir。
   * @param {Array} [options.items] 未提供分页源时使用的有序直接子项。
   * @param {Object} [options.source] 根目录分页源，提供 total、pageSize、read(page)、locate(path) 和可选的 pages。
   * @param {boolean} [options.loading=false] 根目录加载期间仅显示根行。
   * @param {(path:string) => Object} options.openDirectory 同步返回子目录数据源，初始数据由其 ready 异步提供。
   * @param {() => void} options.onChange 可见行或页面改变后，通知视图按最新状态重新取行。
   */
  constructor({ root, items = [], source, loading = false, openDirectory, onChange }) {
    this.onChange = onChange;
    this.openDirectory = openDirectory;
    this.pages = new Map();
    this.inFlight = new Set();
    this.wanted = new Map();
    this.failures = new Map();
    this.empties = new Set();
    this.directoryStates = new Map();
    this.searchFiles = new Map();
    this.frame = null;
    this.disposed = false;
    this.serial = 0;
    this.expansion = 0;
    this.draft = null;
    this.draftSession = null;
    this.draftGeneration = 0;
    this.root = this.node(root, null, -1);
    Object.assign(this.root, { expanded: true, items: source ? null : items, source, total: source?.total ?? items.length, loading });
    if (source?.pages) {
      for (const [page, rows] of source.pages) this.pages.set(this.key(this.root, page), { node: this.root, page, rows });
    }
    this.recount(this.root);
  }

  /** 为目录条目创建尚未挂入树的节点。index 是父目录中的直接子项序号，根节点使用 null 和 -1。 */
  node(file, parent, index) {
    return { file, parent, index, id: ++this.serial, depth: parent ? parent.depth + 1 : 0,
      expanded: false, branches: [], total: 0, addedFiles: [], createdFiles: [], size: 1, loading: false, error: '', disposed: false, source: null, items: null };
  }

  /** 将节点实例标识和从零开始的页码组合成缓存键，重新展开同一路径不会命中旧节点的页面。 */
  key(node, page) { return `${node.id}:${page}`; }
  /** 当前可见总行数，包含根行、错误行、命名行以及尚未读入缓存的文件行。 */
  get count() { return this.root.size; }

  /** 读取该路径最近一次展开失败的原因，折叠目录时保留，成功读取后清除。 */
  failureOf(path) { return this.failures.get(explorerPathKey(path)) || ''; }

  /** 判断该路径是否已确认是空目录，折叠后仍保留判断结果。 */
  isEmpty(path) {
    const key = explorerPathKey(path);
    return !this.searchFiles.has(key) && this.empties.has(key);
  }

  /** 优先返回最近读取该目录得到的状态，尚未读取时沿用父目录快照中的 directoryState。 */
  directoryStateOf(file) {
    const key = explorerPathKey(file.path);
    return this.searchFiles.has(key) ? 'readable' : this.directoryStates.get(key) || file.directoryState;
  }

  /**
   * 从变更节点向上更新各子树占用的行数。直接子项总数已包含每个分支的首行，
   * 所以展开分支只补计后代。失败额外占一行，加载中或空目录不设占位行。
   */
  recount(node) {
    while (node) {
      node.size = 1 + (node.expanded ? (node.error ? 1 : node.loading ? 0
        : node.total + node.addedFiles.length + node.branches.reduce((sum, child) => sum + child.size - 1, 0) + (this.draft?.node === node ? 1 : 0)) : 0);
      node = node.parent;
    }
  }

  /** 将同一帧内的多次更新合并成一次 onChange，销毁后不再通知视图。 */
  changed() {
    if (this.disposed || this.frame != null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (!this.disposed) this.onChange();
    });
  }

  /**
   * 按父目录内从零开始的直接子项序号同步取行，不计展开分支的后代。
   * 原快照范围外按顺序取本地新增项，缺页时保留行位置并让 file 为 undefined。
   */
  directRow(parent, index) {
    const page = Math.floor(index / (parent.source?.pageSize || 256));
    const file = index >= parent.total ? parent.addedFiles[index - parent.total]
      : parent.items ? parent.items[index] : this.pages.get(this.key(parent, page))?.rows[index % parent.source.pageSize];
    return { file, parent, index, depth: parent.depth + 1, node: null };
  }

  /** 按从 0 开始的可见行号定位。越界返回 null，未缓存的分页行可能还没有 file。 */
  get(position, node = this.root) {
    if (position < 0 || position >= node.size) return null;
    if (position === 0) return { file: node.file, node, parent: node.parent, index: node.index, depth: node.depth };
    if (this.draft?.node === node && position === node.size - 1) return { draft: true, node, depth: node.depth + 1 };
    if (node.loading || node.error || !(node.total || node.addedFiles.length)) return { status: node.loading ? 'loading' : node.error ? 'error' : 'empty', node, depth: node.depth + 1 };
    let offset = position - 1;
    let cursor = 0;
    for (const child of node.branches) {
      const preceding = child.index - cursor;
      if (offset < preceding) return this.directRow(node, cursor + offset);
      offset -= preceding;
      if (offset < child.size) return this.get(offset, child);
      offset -= child.size;
      cursor = child.index + 1;
    }
    return this.directRow(node, cursor + offset);
  }

  /**
   * 递归废弃节点及其后代，移除相关草稿、缓存和待取页，只关闭标有 owned 的目录源。
   * 已发出的分页读取结束后自行释放并发名额。调用方负责从父分支移除节点并更新行数。
   */
  closeNode(node) {
    if (this.draft?.node === node) this.draft = null;
    if (this.draftSession?.node === node) { this.draftSession = null; this.draftGeneration++; }
    node.disposed = true;
    for (const child of node.branches) this.closeNode(child);
    if (node.source?.owned) void Promise.resolve(node.source.close()).catch(() => {});
    for (const [key, entry] of this.pages) if (entry.node === node) this.pages.delete(key);
    for (const [key, entry] of this.wanted) if (entry.node === node) this.wanted.delete(key);
  }

  /** 收起指定目录并中止本轮递归展开。子目录释放索引，根目录保留自身快照供再次展开。 */
  collapse(node) {
    this.expansion++;
    if (node === this.root) {
      this.draft = null;
      if (this.draftSession?.node === node) { this.draftSession = null; this.draftGeneration++; }
      for (const child of node.branches) this.closeNode(child);
      node.branches = [];
      node.expanded = false;
    } else {
      this.closeNode(node);
      node.parent.branches = node.parent.branches.filter((child) => child !== node);
    }
    this.recount(node.parent || node);
    this.changed();
  }

  /** 收起全部分支至只剩根行，同时使正在定位目录或预读页面的命名请求失效。 */
  collapseAll() {
    this.expansion++;
    this.draftGeneration++;
    this.draftSession = null;
    for (const child of this.root.branches) this.closeNode(child);
    this.root.branches = [];
    this.draft = null;
    // 根目录也收起，树中只保留根行。
    this.root.expanded = false;
    this.recount(this.root);
    this.changed();
  }

  /**
   * 按 get 返回的当前行切换目录。展开时立即返回节点，子目录可等待 node.ready 后检查 node.error。
   * 收起时或行内没有可用目录条目时返回 undefined。
   */
  toggle(row) {
    if (!row?.file?.is_dir || this.disposed) return;
    if (row.node?.expanded) { this.collapse(row.node); return; }
    if (row.node === this.root) {
      this.root.expanded = true;
      this.recount(this.root); this.changed(); return this.root;
    }
    const node = this.node(row.file, row.parent, row.index);
    node.expanded = true; node.loading = true;
    row.parent.branches.push(node);
    row.parent.branches.sort((a, b) => a.index - b.index);
    this.recount(node); this.changed();
    this.load(node);
    return node;
  }

  /** 重试读取失败的子目录。先释放自有旧索引，清除错误行并重新加载，结果按 load 的约定处理。 */
  retry(node) {
    if (node.source?.owned) void Promise.resolve(node.source.close()).catch(() => {});
    node.error = ''; node.loading = true;
    this.recount(node); this.changed();
    return this.load(node);
  }

  /**
   * 打开子目录，等内存列表或分页首屏到齐后再公布子项数量。已关闭节点的迟到结果直接丢弃。
   * 读取失败记录到 node.error 和路径状态中，等待 node.ready 完成后仍需检查错误字段。
   */
  load(node) {
    const path = node.file?.path;
    /** 按路径跟踪目录查询结果供后续刷新。 */
    const track = (result) => {
      if (!path) return;
      const key = explorerPathKey(path);
      if (result.total === 0) this.empties.add(key); else this.empties.delete(key);
      this.directoryStates.set(key, result.total ? 'readable' : 'empty');
      this.failures.delete(key);
    };
    try {
      node.source = this.openDirectory(node.file.path);
      node.ready = node.source.ready.then(async (result) => {
        if (this.disposed || node.disposed) return;
        Object.assign(node.source, result);
        // 首屏数据到达后再增加可见行数。空目录和加载中的目录不插入占位行。
        if (!result.items && result.total > 0) {
          const rows = await node.source.read(0);
          if (this.disposed || node.disposed) return;
          this.pages.set(this.key(node, 0), { node, page: 0, rows });
          while (this.pages.size > PROJECT_CACHE_PAGES) this.pages.delete(this.pages.keys().next().value);
        }
        node.items = result.items || null;
        node.total = result.total;
        node.loading = false;
        track(result);
        this.updateExtraRows(node);
        this.recount(node); this.changed();
      }).catch((error) => {
        if (this.disposed || node.disposed) return;
        node.loading = false; node.error = String(error);
        if (path) { this.failures.set(explorerPathKey(path), node.error); this.directoryStates.set(explorerPathKey(path), 'unreadable'); }
        this.recount(node); this.changed();
      });
    } catch (error) {
      node.loading = false; node.error = String(error);
      if (path) { this.failures.set(explorerPathKey(path), node.error); this.directoryStates.set(explorerPathKey(path), 'unreadable'); }
      this.recount(node); this.changed();
    }
    return node.ready;
  }

  /** 沿父链累加前方展开分支的额外行数，返回节点或带 parent、index 的直接子项在整棵树中的零基行号。 */
  position(node) {
    if (!node.parent) return 0;
    return this.position(node.parent) + 1 + node.index + node.parent.branches
      .filter((child) => child.index < node.index).reduce((sum, child) => sum + child.size - 1, 0);
  }

  /**
   * 在一个目录内按路径查找直接子项。优先查本地新增项，分页源先定位序号，再按需读取目标页。
   * 返回对应行，找不到时返回 null。父目录加载错误及定位、读页错误会传给调用方。
   */
  async child(node, path) {
    if (node.loading) await node.ready;
    if (node.error) throw new Error(node.error);
    const key = explorerPathKey(path);
    const extra = node.addedFiles.findIndex((item) => explorerPathKey(item.path) === key);
    if (extra !== -1) return this.directRow(node, node.total + extra);
    const index = node.items ? node.items.findIndex((item) => explorerPathKey(item.path) === key) : await node.source.locate(path);
    if (index == null || index < 0 || this.disposed || node.disposed) return null;
    if (!node.items) {
      const page = Math.floor(index / node.source.pageSize);
      const cacheKey = this.key(node, page);
      if (!this.pages.has(cacheKey)) {
        const rows = await node.source.read(page);
        if (this.disposed || node.disposed) return null;
        this.pages.set(cacheKey, { node, page, rows });
        while (this.pages.size > PROJECT_CACHE_PAGES) this.pages.delete(this.pages.keys().next().value);
      }
    }
    const expanded = node.branches.find((item) => item.index === index);
    return expanded ? this.get(0, expanded) : this.directRow(node, index);
  }

  /**
   * 用 files 整体替换目录末尾的新增文件，保持原分页序号不变。
   * 内存目录会剔除快照中已有的路径，分页目录由调用方提供尚未纳入索引的条目。
   */
  setAddedFiles(node, files) {
    if (this.disposed || node.disposed) return;
    node.createdFiles = files;
    if (files.length) {
      const key = explorerPathKey(node.file.path);
      this.empties.delete(key);
      this.directoryStates.set(key, 'readable');
    }
    this.updateExtraRows(node);
  }

  /** 仅在当前检索期间补回插件允许的行。尚未展开的目录加载完成后从同一映射读取。 */
  setSearchFiles(files) {
    if (this.disposed || (!files.length && !this.searchFiles.size)) return;
    const previous = this.searchFiles;
    this.searchFiles = new Map();
    for (const file of files) {
      if (file.is_dir) continue;
      const parent = file.ancestors ? file.ancestors.at(-1) ?? this.root.file.path : parentDirectory(file.path);
      const key = explorerPathKey(parent);
      if (!this.searchFiles.has(key)) this.searchFiles.set(key, []);
      this.searchFiles.get(key).push(file);
    }
    const pending = [this.root];
    while (pending.length) {
      const node = pending.pop();
      const key = explorerPathKey(node.file.path);
      if (previous.has(key) || this.searchFiles.has(key)) this.updateExtraRows(node);
      pending.push(...node.branches);
    }
  }

  /** 保持快照和本地新建行的位置，按规范化路径合并额外命中，分页源不重复添加索引内的文件。 */
  updateExtraRows(node) {
    const matches = node.items && this.searchFiles.get(explorerPathKey(node.file.path));
    const files = extraExplorerRows(node.items, node.createdFiles, matches);
    if (node.addedFiles.length === files.length && files.every((file, index) => node.addedFiles[index] === file)) return;
    node.addedFiles = files;
    this.recount(node);
    this.changed();
  }

  /** 逐级展开目标的祖先并返回可见行号。查找期间请求失效或找不到目标时返回 null。 */
  async reveal(file, isCurrent = () => true) {
    const rootKey = explorerPathKey(this.root.file.path);
    if (explorerPathKey(file.path) === rootKey) return 0;
    const paths = file.ancestors ? [...file.ancestors, file.path] : [file.path];
    if (!file.ancestors) {
      let parent = parentDirectory(file.path);
      while (parent && explorerPathKey(parent) !== rootKey) {
        paths.unshift(parent); parent = parentDirectory(parent);
      }
      if (explorerPathKey(parent) !== rootKey) return null;
    }
    if (!this.root.expanded) this.toggle(this.get(0));
    let node = this.root, row;
    for (let index = 0; index < paths.length; index++) {
      if (!isCurrent() || this.disposed) return null;
      row = await this.child(node, paths[index]);
      if (!row?.file || !isCurrent() || this.disposed) return null;
      if (index < paths.length - 1) {
        node = row.node?.expanded ? row.node : this.toggle(row);
        if (!node) return null;
        if (node.loading) await node.ready;
      }
    }
    this.changed();
    return this.position(row.node || { parent: row.parent, index: row.index });
  }

  /**
   * 重新读取指定子目录，等新分支加载结束后再替换原分支，根目录由外层刷新。
   * 若等待期间父节点或整棵树已释放，则关闭新取得的索引并放弃替换。
   */
  async refreshDirectory(file) {
    const position = await this.reveal(file);
    if (position == null || this.disposed) return;
    const row = this.get(position);
    if (!row.parent) return;
    const replacement = this.node(row.file, row.parent, row.index);
    replacement.expanded = true; replacement.loading = true;
    await this.load(replacement);
    if (this.disposed || row.parent.disposed) { this.closeNode(replacement); return; }
    if (row.node) this.closeNode(row.node);
    row.parent.branches = row.parent.branches.filter((child) => child.index !== row.index);
    row.parent.branches.push(replacement);
    row.parent.branches.sort((a, b) => a.index - b.index);
    this.recount(row.parent); this.changed();
  }

  /** 在目标目录的末尾准备新文件命名行。切换草稿后，旧的异步加载不能再插入命名行。 */
  async startDraft(file) {
    this.cancelExpansion();
    this.cancelDraft();
    const generation = this.draftGeneration;
    /** 排除模型销毁或草稿代次过期的异步结果。 */
    const current = () => !this.disposed && generation === this.draftGeneration;
    const position = await this.reveal(file, current);
    if (position == null || !current()) return null;
    const row = this.get(position);
    const wasExpanded = Boolean(row.node?.expanded);
    const node = row.node?.expanded ? row.node : this.toggle(row);
    if (!node) return null;
    const session = { node, wasExpanded };
    this.draftSession = session;
    try {
      if (node.loading) await node.ready;
      if (!current() || node.disposed) return null;
      if (node.error) throw new Error(node.error);
      this.draft = session;
      this.recount(node);
      const draftPosition = this.draftPosition;
      await this.preload(Math.max(position, draftPosition - 32), draftPosition + 1);
      if (!current() || node.disposed) return null;
      this.changed();
      return this.draftPosition;
    } catch (error) {
      if (current()) this.cancelDraft();
      throw error;
    }
  }

  /** 按目录当前大小计算末尾命名行的零基行号，尚未插入或已取消时返回 -1。 */
  get draftPosition() { return this.draft ? this.position(this.draft.node) + this.draft.node.size - 1 : -1; }

  /** 使准备中的命名请求失效并移除命名行。新建成功时传 restore: false，保持目标目录展开。 */
  cancelDraft({ restore = true } = {}) {
    this.draftGeneration++;
    const session = this.draftSession || this.draft;
    const node = session?.node;
    this.draft = null;
    this.draftSession = null;
    if (!node || node.disposed) return;
    // 命名时暂时展开的空目录应恢复收起，原先已展开且有内容的目录保持展开。
    if (restore && (!session.wasExpanded || (node !== this.root && !node.loading && !node.error && !node.total))) this.collapse(node);
    else { this.recount(node); this.changed(); }
  }

  /**
   * 去重后依次读取可见行区间 [start, end) 缺失的页面，用于首次展示或跳转前准备。
   * 不替换滚动视口的待取页，也不触发视图通知。调用方等待完成后需复核原请求是否仍有效。
   */
  async preload(start, end) {
    const needed = new Map();
    for (let index = start; index < Math.min(end, this.count); index++) {
      const row = this.get(index);
      if (!row?.parent?.source || row.parent.items || row.status || row.index >= row.parent.total) continue;
      const node = row.parent, page = Math.floor(row.index / node.source.pageSize);
      needed.set(this.key(node, page), { node, page });
    }
    for (const [key, { node, page }] of needed) {
      if (this.disposed || node.disposed) return;
      if (!this.pages.has(key)) {
        const rows = await node.source.read(page);
        if (this.disposed || node.disposed) return;
        this.pages.set(key, { node, page, rows });
        while (this.pages.size > PROJECT_CACHE_PAGES) this.pages.delete(this.pages.keys().next().value);
      }
    }
  }

  /** 分页递归展开子目录。用祖先的规范路径检测循环，由操作序号中断已过期的遍历。 */
  async expandDescendants(file) {
    const operation = ++this.expansion;
    /** 判断异步展开是否仍属于当前展开请求。 */
    const current = () => !this.disposed && operation === this.expansion;
    const position = await this.reveal(file, current);
    if (position == null || !current()) return;
    const row = this.get(position);
    const selected = row.node?.expanded ? row.node : this.toggle(row);
    if (!selected) return;
    /** 递归展开目录，遇到失效节点或循环路径时停止。 */
    const visit = async (node, ancestors = new Set()) => {
      if (node.loading) await node.ready;
      if (!current() || node.disposed || node.error) return;
      const identity = explorerPathKey(node.source?.canonicalPath || node.file.path);
      if (ancestors.has(identity)) {
        node.expanded = false;
        this.recount(node); this.changed();
        return;
      }
      const nextAncestors = new Set(ancestors).add(identity);
      const pageSize = node.source?.pageSize || 256;
      for (let offset = 0; offset < node.total && current(); offset += pageSize) {
        const entries = node.items ? node.items.slice(offset, offset + pageSize)
          : await node.source.read(offset / pageSize);
        if (!current() || node.disposed) return;
        for (let index = 0; index < entries.length && current(); index++) {
          if (!entries[index].is_dir) continue;
          const existing = node.branches.find((child) => child.index === offset + index);
          const child = existing || this.toggle({ file: entries[index], parent: node, index: offset + index });
          if (child) await visit(child, nextAncestors);
        }
        // 内存数据源也要让出执行时间，让全部折叠、导航和模式切换能及时中断大型遍历。
        if (current()) await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
    };
    await visit(selected);
    if (current()) this.changed();
  }

  /** 使递归遍历在下一次检查时停止，已展开的目录保持现状，发出的读取仍可能完成。 */
  cancelExpansion() { this.expansion++; }

  /** 按半开行区间更新待取页面，优先满足实际视口，再沿滚动方向多取一页。 */
  ensureRange(start, end, motion) {
    if (this.disposed) return;
    const wanted = new Map();
    /** 收集父目录尚未加载的待处理行。 */
    const add = (row) => {
      if (!row?.parent?.source || row.parent.items || row.status || row.index >= row.parent.total) return;
      const node = row.parent;
      const page = Math.floor(row.index / node.source.pageSize);
      const key = this.key(node, page);
      if (wanted.size < PROJECT_CACHE_PAGES) wanted.set(key, { node, page });
    };
    const visibleStart = motion?.visibleStart ?? start;
    const visibleEnd = motion?.visibleEnd ?? end;
    // 缓存槽位有限，先登记实际可见行，再考虑渲染缓冲区。
    for (let position = visibleStart; position < Math.min(visibleEnd, visibleStart + 256); position += 1) add(this.get(position));
    for (let position = start; position < Math.min(end, start + 256); position += 1) add(this.get(position));
    const edge = this.get(motion?.direction < 0 ? start : Math.max(start, end - 1));
    if (edge?.parent?.source && !edge.parent.items) {
      const { parent, index } = edge;
      const direction = motion?.direction < 0 ? -1 : 1;
      const page = Math.floor(index / parent.source.pageSize) + direction;
      if (page >= 0 && page * parent.source.pageSize < parent.total && wanted.size < PROJECT_CACHE_PAGES) {
        wanted.set(this.key(parent, page), { node: parent, page });
      }
    }
    this.wanted = wanted;
    this.pump();
  }

  /** 同时最多读取两个视口分页。视口已移开时忽略过期的读取结果和错误。 */
  pump() {
    if (this.disposed) return;
    for (const [key, { node, page }] of this.wanted) {
      if (this.inFlight.size >= 2) break;
      if (node.disposed || this.pages.has(key) || this.inFlight.has(key) || node.error) continue;
      this.inFlight.add(key);
      void (async () => {
        try {
          const rows = await node.source.read(page);
          if (this.disposed || node.disposed || !this.wanted.has(key)) return;
          if (!Array.isArray(rows) || !rows.length) throw new Error('Could not read project directory page');
          this.pages.delete(key);
          this.pages.set(key, { node, page, rows });
          for (const candidate of this.pages.keys()) {
            if (this.pages.size <= PROJECT_CACHE_PAGES) break;
            if (!this.wanted.has(candidate)) this.pages.delete(candidate);
          }
          while (this.pages.size > PROJECT_CACHE_PAGES) this.pages.delete(this.pages.keys().next().value);
          this.changed();
        } catch (error) {
          if (this.disposed || node.disposed || !this.wanted.has(key)) return;
          node.error = String(error);
          this.recount(node); this.changed();
        } finally {
          this.inFlight.delete(key); this.pump();
        }
      })();
    }
  }

  /** 模型退出使用时调用，取消待发送的帧通知和异步遍历，递归释放自有索引，保留外部共享的根索引。 */
  dispose() {
    this.expansion++;
    this.draftGeneration++;
    this.draftSession = null;
    this.disposed = true;
    if (this.frame != null) cancelAnimationFrame(this.frame);
    this.closeNode(this.root);
    this.pages.clear(); this.wanted.clear();
  }
}
