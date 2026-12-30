import { dirname, normalize, resolve } from 'node:path';
import ts from 'typescript';

/**
 * 从打包后的 JavaScript 入口追踪静态导入和再导出。只考虑真正参与模块实例化的
 * 本地文件，按路径去重，避免共享运行时、循环引用或注释中的 import 抬高统计值。
 * 懒加载请求和样式、图片等资源另行验证，不计入入口 JavaScript 预算。
 *
 * @param {string|string[]} entry 构建产物中入口模块的绝对路径。启动经过多个入口时按并集计量。
 * @param {(path: string) => Promise<Buffer>} read 按绝对路径读取磁盘原始字节。
 * @returns {Promise<Map<string, number>>} 绝对路径与各个模块的字节数。
 */
export async function staticBundleSizes(entry, read) {
  const queue = new Set((Array.isArray(entry) ? entry : [entry]).map((path) => normalize(path)));
  const sizes = new Map();
  for (const file of queue) {
    const bytes = await read(file);
    sizes.set(file, bytes.length);
    const program = ts.createSourceFile(
      file,
      bytes.toString('utf8'),
      ts.ScriptTarget.Latest,
      false,
      ts.ScriptKind.JS,
    );
    for (const statement of program.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) continue;
      const name = specifier.text.split(/[?#]/, 1)[0];
      if (/^\.\.?\//.test(name) && /\.m?js$/.test(name)) {
        queue.add(resolve(dirname(file), name));
      }
    }
  }
  return sizes;
}
