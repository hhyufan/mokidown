// 按依赖顺序安装，先挂全局 Prism，再装基础语言，末尾才是依赖它们的 JSX、PHP 等语法。
// 只读的两种渲染器共用这一份注册表。可编辑代码块使用 CodeMirror，无需载入此模块。
import Prism from '@utils/prismGlobal';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-markup-templating';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-kotlin';
import 'prismjs/components/prism-swift';
import 'prismjs/components/prism-scss';
import 'prismjs/components/prism-sass';
import 'prismjs/components/prism-php';
import 'prismjs/components/prism-ruby';
import 'prismjs/components/prism-toml';
import 'prismjs/components/prism-ini';
import 'prismjs/components/prism-lua';
import 'prismjs/components/prism-r';
import 'prismjs/components/prism-dart';

export default Prism;

/** 按宿主注册的围栏语法高亮代码。遇到异常语法或过深的嵌套时保留原文。 */
export function highlightCode(element) {
  try {
    Prism.highlightElement(element);
  } catch {
    // 原始文本已由 React 写入，单个语法错误不应阻止其余代码块渲染。
  }
}
