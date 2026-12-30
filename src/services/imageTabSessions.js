/** 仅在标签存活期间保留原始图片及矢量历史，绝不写入正文缓冲区或文本恢复快照。 */
const sessions = new Map();

export function imageSession(id) {
  return sessions.get(id);
}

export function rememberImageSession(session) {
  sessions.set(session.id, session);
}

export function forgetImageSession(id) {
  sessions.delete(id);
}

export function renameImageSession(id, path) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  session.id = session.path = path;
  sessions.set(path, session);
}

export async function saveImageSession(id, asCopy = false) {
  const session = sessions.get(id);
  if (!session?.save) return { ok: false };
  return { ok: await session.save(asCopy), tabId: id };
}
