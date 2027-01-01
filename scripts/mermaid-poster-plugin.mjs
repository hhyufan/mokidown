import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'virtual:moki-mermaid-poster';

/** 官网及安装器共用同一个编译入口。单独启动 Node，隔离绘图引擎所需的 DOM。 */
export function mermaidPoster() {
  return {
    name: 'moki-mermaid-poster',
    /** 只处理图表演示的数据模块。 */
    resolveId(name) {
      if (name === id) return '\0' + id;
    },
    /** 模板文案或着色、绘图逻辑变化时重新编译。 */
    async load(name) {
      if (name !== '\0' + id) return;
      const script = 'scripts/mermaid-poster.mjs';
      for (const file of [
        script,
        'installer/src/posters.zh.json',
        'installer/src/posters.en.json',
        'src/utils/renderMermaid.js',
        'src/services/mermaidLanguage/index.js',
        'src/utils/monacoShikiAssets.js',
      ]) {
        this.addWatchFile(join(root, file));
      }
      const { stdout } = await promisify(execFile)(process.execPath, [script], {
        cwd: root,
        windowsHide: true,
      });
      return 'export default ' + JSON.stringify(JSON.parse(stdout));
    },
  };
}
