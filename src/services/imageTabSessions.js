/** 仅在标签存活期间保留原始图片及矢量历史，绝不写入正文缓冲区或文本恢复快照。 */
const sessions = new Map();

/** 按标签标识读取图片编辑会话。 */
export function imageSession(id) {
  return sessions.get(id);
}

/** 在内存中保存图片会话，供切换标签后恢复编辑。 */
export function rememberImageSession(session) {
  sessions.set(session.id, session);
}

/** 关闭标签时移除对应图片会话。 */
export function forgetImageSession(id) {
  sessions.delete(id);
}

/** 文件改名时迁移会话索引并更新保存路径，保留编辑历史。 */
export function renameImageSession(id, path) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  session.id = session.path = path;
  sessions.set(path, session);
}

/** 调用指定标签的图片保存操作，可另存副本。没有保存处理器时返回失败。 */
export async function saveImageSession(id, asCopy = false) {
  const session = sessions.get(id);
  if (!session?.save) return { ok: false };
  return { ok: await session.save(asCopy), tabId: id };
}
