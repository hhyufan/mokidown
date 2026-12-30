// Prism 语言脚本直接访问全局对象。在加载编辑器分块之前先挂载核心运行时，
// 保证延迟导入的语法定义执行时能读取 globalThis.Prism。
import Prism from 'prismjs';

globalThis.Prism = Prism;

export default Prism;
