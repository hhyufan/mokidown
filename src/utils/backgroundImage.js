// 图片单独存入 IndexedDB，避免大图挤占配置的 localStorage 配额。
let database;

const DB_NAME = 'mokidown-backgrounds';
const STORE_NAME = 'images';

/**
 * 品牌更名（MDE → MokiDown）前的旧库名。
 *
 * 库里存的是用户选过的背景图（配置里的 backgroundImage 存的是它的 id），
 * 只在“新库还没有任何图片”时把旧库的图片复制过来，复制完成保留旧库不删除。
 */
const LEGACY_DB_NAME = 'mde-backgrounds';

/** 打开存放背景图片的本地对象仓库。 */
function openStore(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    /** 首次建库时创建图片记录表。 */
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    /** 将已打开的数据库句柄交给背景存储层。 */
    request.onsuccess = () => resolve(request.result);
    /** 把建库失败原因返回调用方。 */
    request.onerror = () => reject(request.error);
  });
}

/**
 * 打开一个“已经存在”的旧库。
 *
 * 旧库从未创建过时，indexedDB.open 会新造一个空库；这里在 onupgradeneeded 里中止
 * 这次升级事务，从而既不产生垃圾库，也能用 onerror 明确判定“旧库不存在”。
 */
function openLegacyStore() {
  return new Promise((resolve) => {
    const request = indexedDB.open(LEGACY_DB_NAME);
    /** 中止意外创建空旧库的升级事务，避免迁移产生副作用。 */
    request.onupgradeneeded = () => {
      try {
        request.transaction.abort();
      } catch {
        /* 已经无法中止时交给 onerror 分支处理 */
      }
    };
    /** 连接成功后交付待迁移的数据库实例。 */
    request.onsuccess = () => resolve(request.result);
    /** 旧库不可读时将其视作没有可迁移的图片。 */
    request.onerror = () => resolve(null);
    /** 升级被其他页面阻塞时结束等待。 */
    request.onblocked = () => resolve(null);
  });
}

/** 统计对象仓库中的图片数量以决定是否迁移。 */
function countImages(db) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).count();
    /** 读取计数请求返回的图片总数。 */
    request.onsuccess = () => resolve(request.result || 0);
    /** 将计数错误传递给迁移逻辑。 */
    request.onerror = () => reject(request.error);
  });
}

/** 批量读取已有背景图片以便迁移。 */
function readImages(db) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).openCursor();
    const records = [];
    /** 收集仓库返回的图片记录。 */
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve(records);
        return;
      }
      records.push([cursor.key, cursor.value]);
      cursor.continue();
    };
    /** 读取失败时拒绝迁移，避免写入不完整的记录。 */
    request.onerror = () => reject(request.error);
  });
}

/** 用同一写事务导入旧库图片。 */
function writeImages(db, records) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    for (const [key, value] of records) store.put(value, key);
    /** 等待整批图片提交后确认迁移成功。 */
    transaction.oncomplete = () => resolve();
    /** 报告批量导入失败的事务错误。 */
    transaction.onerror = () => reject(transaction.error);
    /** 事务回滚时拒绝本次导入。 */
    transaction.onabort = () => reject(transaction.error);
  });
}

/**
 * 一次性迁移：把旧库里的背景图复制到新库。
 *
 * 只有新库为空、且旧库确实存在时才执行；任何失败都只当作“没有可迁移的数据”，
 * 不影响背景图功能本身（最坏情况是用户重新选一次图片）。
 */
async function copyLegacyImages(target) {
  if (await countImages(target)) return;
  const legacy = await openLegacyStore();
  if (!legacy) return;
  let records = [];
  try {
    records = await readImages(legacy);
  } catch {
    // 旧库存在但没有 images 对象仓库：没有可迁移的数据。
    records = [];
  }
  legacy.close();
  if (!records.length) return;
  await writeImages(target, records);
}

/** 打开背景库并在需要时执行旧数据迁移。 */
function openDatabase() {
  if (!database) {
    database = openStore(DB_NAME)
      .then(async (db) => {
        await copyLegacyImages(db).catch(() => {});
        return db;
      })
      .catch((error) => {
        database = null;
        throw error;
      });
  }
  return database;
}

/** 按指定访问模式在背景对象仓库运行请求。 */
async function transact(mode, run) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const request = run(transaction.objectStore(STORE_NAME));
    /** 等事务提交后返回请求结果。 */
    transaction.oncomplete = () => resolve(request.result);
    /** 返回图片存取事务的错误。 */
    transaction.onerror = () => reject(transaction.error);
    /** 阻止调用方把回滚事务误判为写入成功。 */
    transaction.onabort = () => reject(transaction.error);
  });
}

/** 把背景图片写入 IndexedDB，事务提交后返回用于保存到设置中的新标识。 */
export async function saveBackgroundImage(blob) {
  const id = crypto.randomUUID();
  await transact('readwrite', (store) => store.put(blob, id));
  return id;
}

/** 用设置中的图片标识读取原始 Blob，记录不存在时结果为 undefined。 */
export function readBackgroundImage(id) {
  return transact('readonly', (store) => store.get(id));
}

/** 删除指定背景图片记录，未提供标识时直接完成。 */
export function deleteBackgroundImage(id) {
  return id ? transact('readwrite', (store) => store.delete(id)) : Promise.resolve();
}

/** 用浏览器实际加载图片以验证格式，解码失败时拒绝请求，两种结果都会释放临时网址。 */
export function validateBackgroundImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    /** 图片解码完成后交付可用于绘制的元素。 */
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve();
    };
    /** 图片无法解码时结束加载并报告错误。 */
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Invalid image'));
    };
    image.src = url;
  });
}

/** 读取指定主题的背景透明度，限制在 0 到 100 之间，缺失或无效时取 80。 */
export function getBackgroundTransparency(values, theme) {
  const value = values?.[theme];
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 80;
}
