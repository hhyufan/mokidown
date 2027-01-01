import { describe, expect, it } from 'vitest';
import { cleanInsertion, sourceContext } from './inlineSuggestion';

const fence = '\x60\x60\x60';
/** 以编辑器光标两侧的真实内容检查最终插入文本。 */
function insert(language, prefix, text, suffix = '') {
  return cleanInsertion(text, { language, prefix, suffix });
}

describe('只保留光标处新增的内容', () => {
  it('Rust 导入和属性之间不插入函数体语句，合法模块项回到顶层', () => {
    const prefix = 'use std::{\r\n    time::Duration,\r\n};\r\n';
    const suffix = '\r\n#[cfg(windows)]\r\nuse tauri::Manager;';
    expect(insert('rust', prefix, '\n        for suffix in suffixes {', suffix)).toBe('');
    expect(insert('rust', prefix, '\n        use std::fs;', suffix)).toBe('use std::fs;');
    expect(insert('rust', prefix, '        fn run() {\n            start();\n        }', suffix))
      .toBe('fn run() {\n    start();\n}');
  });

  it('已缩进行只插入缺少的部分，绝对缩进和相对缩进得到相同的嵌套代码', () => {
    const prefix = 'fn run() {\n    ';
    const expected = 'for item in items {\n        visit(item);\n    }';
    for (const body of [
      'for item in items {\n    visit(item);\n}',
      '\n    for item in items {\n        visit(item);\n    }',
      '        for item in items {\n            visit(item);\n        }',
      expected,
    ]) expect(insert('rust', prefix, body, '\n}')).toBe(expected);
    expect(insert('js', '  ret', '  return n;')).toBe('urn n;');
    expect(insert('js', '  let title =', ' "hello";')).toBe(' "hello";');
    expect(insert('js', '  let title = "hi";', 'const n = 1;')).toBe('\n  const n = 1;');
  });

  it('按代码块和编辑器的缩进习惯补换行，保留已有制表符和多行字符串', () => {
    expect(insert('python', 'def run():\n', '\nreturn 42')).toBe('    return 42');
    expect(insert('ts', 'if (ok) {\n\t', '\n\t\tcheck();\n\t\tlog();')).toBe('check();\n\tlog();');
    expect(insert('ts', 'if (ok) {\n\tif (ready) {', '\nopen();')).toBe('\n\t\topen();');
    expect(cleanInsertion('\nprocess();', { language: 'js', prefix: 'if (ok) {', suffix: '', indentUnit: '\t' }))
      .toBe('\n\tprocess();');
    const literal = '\x60first\n  keep spaces\n\x60;';
    expect(insert('js', '  const msg = ', literal)).toBe(literal);
  });

  it('识别链接目录，剔除复述相邻说明、重复项目符号和后续项目', () => {
    const prefix = '## 文档\n- [指南](guide.md)\n- [说明](readme.md)\n- ';
    const suffix = '\n- 欢迎通过 [Issues](issues) 反馈问题或提交 Pull Request。';
    expect(
      insert('markdown', prefix, '产品介绍。欢迎通过 Issues 反馈问题或提交 Pull Request。', suffix),
    ).toBe('');
    expect(insert('markdown', prefix, '这是一个很好的项目。', suffix)).toBe('');
    expect(insert('markdown', prefix, '- [说明](other.md)', suffix)).toBe('');
    expect(insert('markdown', prefix, '- [测试](test.md)\n- 另一条', suffix)).toBe(
      '[测试](test.md)',
    );
    expect(insert('markdown', '- 检查接口\n- ', '检查接口', '\n- 发布')).toBe('');
    expect(insert('markdown', '- [x] 完成\n- [ ] ', '- [ ] 复查')).toBe('复查');
    expect(insert('markdown', '1. 初始化\n2. 处', '理输入')).toBe('理输入');
    expect(insert('markdown', '- Hello', ' world')).toBe(' world');
  });

  it('补写列表标题时还原正文的空行和缩进，遇到其他项目或段落就停止', () => {
    const prefix = '- 春景\r\n\r\n  上一段。\r\n\r\n- 蝶恋花 · ';
    const body = '\n\n  灯火映江面。\n\n  行人过小桥。';
    for (const newline of ['\\r\\n', '\\n', '\r\n', '\n']) {
      const text = '密州上元' + body.replaceAll('\n', newline);
      expect(insert('markdown', prefix, text + newline + '- 下一项')).toBe('密州上元' + body);
      expect(insert('markdown', '- ', '- ' + text + newline + '其他说明')).toBe('密州上元' + body);
      expect(insert('markdown', '', '- ' + text)).toBe('- 密州上元' + body);
    }
    expect(insert('md', '- 标题', '\\r\\n\\r\\n  正文')).toBe('\n\n  正文');
    expect(insert('md', '10. ', '标题\\n\\n    正文\\n    - 新项目')).toBe('标题\n\n    正文');
    expect(insert('md', '10. ', '标题\\n\\n  缩进不足')).toBe('标题');
    expect(insert('md', '- 开', '头\\n\\n  说明', '已有后半句')).toBe('头');
    expect(insert('md', '- [甲]\n- [乙]\n- ', '[丙]\\n\\n  说明')).toBe('[丙]');
  });

  it('普通段落里的换行允许混用真实换行和转义换行，字面量不参与转换', () => {
    expect(insert('markdown', '前文', '第一行\\n第二行\r\n第三行\\r\\n\\r\\n末段')).toBe(
      '第一行\n第二行\n第三行\n\n末段',
    );
    expect(insert('md', '', 'A paragraph.\\n\\nNext line.')).toBe('A paragraph.\n\nNext line.');
    const literal = '符号 \x60\\r\\n\x60 和 $\\nabla f$，路径 C:\\new\\notes';
    expect(insert('md', '', literal + '\\r\\n\\r\\n下一段')).toBe(literal + '\n\n下一段');
    for (const text of [
      'docs\\notes',
      '- 文档 docs\\notes.md',
      'C:\\r\\notes',
      '\\newcommand',
      '\\\\r\\\\n',
      '"\\r\\n"',
      '[文档](dir\\notes.md)',
    ]) expect(insert('md', '', text)).toBe(text);
    expect(insert('md', '写法 \x60', '\\r\\n', '\x60。')).toBe('\\r\\n');
    expect(insert('md', '价格 $25', '。\\r\\n\\r\\n下一段')).toBe('。\n\n下一段');
    expect(insert('md', '', '举例 "a\\r\\nb"\\n下一行')).toBe('举例 "a\\r\\nb"\n下一行');
    expect(insert('md', '', fence + 'js\nconst x = "a\\r\\nb";\n' + fence + '\n正文\\n下一行'))
      .toBe(fence + 'js\nconst x = "a\\r\\nb";\n' + fence + '\n正文\n下一行');
  });

  it('去掉后文中已有的整段或语句，保留前面的新增语句', () => {
    expect(
      insert(
        'markdown',
        '开头\n',
        '欢迎通过 Issues 反馈问题。',
        '\n欢迎通过 [Issues](issues) 反馈问题。\n结束',
      ),
    ).toBe('');
    expect(
      insert(
        'js',
        'start();\n',
        'update();\nrender(view);\nfinish();',
        '\nrender(view);\nclose();',
      ),
    ).toBe('update();');
    expect(insert('js', 'start();\n', 'render(view);', '\nrender(view);\nclose();')).toBe('');
  });

  it('去掉重复标题，不合并后续章节，也不误删未写完标题的后半句', () => {
    expect(insert('markdown', '# Mermaid演示', '\n\n# Mermaid 演示\n\n## 概述\n\n简介')).toBe(
      '\n\n## 概述\n\n简介',
    );
    expect(insert('markdown', 'Mermaid演示', '# Mermaid演示')).toBe('');
    expect(insert('markdown', '# Mermaid', '# Mermaid演示\n\n## 概述')).toBe('演示\n\n## 概述');
    expect(insert('markdown', '## 示例', '### 语法')).toBe('\n\n### 语法');
    expect(insert('markdown', '## 标', '题')).toBe('题');
    expect(insert('markdown', '## ', '## 标题')).toBe('标题');
    expect(insert('markdown', '# Mermaid演示', '# **Mermaid演示**\n\n正文')).toBe('\n\n正文');
  });

  it('已有图表只续写节点，去除重复方向声明、围栏、说明和已有边', () => {
    const graph = '    A[Start] --> B{Decision}\n    B -->|Yes| C[Action 1]';
    for (const prefix of ['flowchart TD', 'flowchart TD\n', 'flowchart TD\n    ']) {
      for (const wrap of [fence, '~~~']) {
        const result = insert(
          'mermaid',
          prefix,
          '\r\n' + wrap + 'mermaid\r\nflowchart LR\r\n' + graph + '\n' + wrap + '\n解释',
        );
        expect(prefix + result).toBe('flowchart TD\n' + graph);
      }
    }
    expect(
      insert(
        'mermaid',
        'flowchart TD\n    A --> B',
        fence + 'mermaid\nflowchart TD\nA --> B\nB --> C',
      ),
    ).toBe('\nB --> C');
    expect(insert('mermaid', 'flowchart TD', 'sequenceDiagram\nA->>B:hello')).toBe('');
    expect(
      insert('mermaid', 'flowchart TD', '\n' + fence + 'mermaid\nflowchart TD\n' + fence),
    ).toBe('');
  });

  it('补出缺失的换行，保留未写完的箭头、标识符和已有后缀', () => {
    expect(insert('mermaid', 'flowchart TD', '    A --> B')).toBe('\n    A --> B');
    expect(insert('mermaid', 'flowchart TD\n  ', '\n  A-->B')).toBe('A-->B');
    expect(insert('mermaid', 'flowchart TD\nA --> ', 'flowchart TD\nA --> B')).toBe('B');
    expect(insert('mermaid', 'flowchart TD\nA-->B', 'B-->C')).toBe('\nB-->C');
    expect(
      insert('mermaid', 'flowchart TD', fence + 'mermaid\\nflowchart TD\\n  A-->B\\n' + fence),
    ).toBe('\n  A-->B');
    expect(insert('mermaid', 'flowchart TD\nA --> B', 'B --> C')).toBe('\nB --> C');
    expect(insert('mermaid', 'flowchart TD\nA --> ', 'B[结束]')).toBe('B[结束]');
    expect(insert('javascript', 'c', 'console.log(42);', ';\nnext()')).toBe('onsole.log(42)');
    expect(insert('javascript', 'let x=1;', 'const y=2;')).toBe('\nconst y=2;');
    expect(insert('javascript', 'foo(', 'arg)', ')')).toBe('arg');
  });

  it('还原转义成一行的编号章节和图表，保留带反斜线的真实代码、公式和路径', () => {
    const text =
      '2. 時序圖\\nsequenceDiagram\\n A->>B: 請求\\n B->>A: 回應\\n\\n3. 類別圖\\nclassDiagram\\n class A {\\n +method()\\n }';
    const result = insert('markdown', '## 1. 流程圖\n\n', text);
    expect(result).toContain(
      '## 2. 時序圖\n' + fence + 'mermaid\nsequenceDiagram\n A->>B: 請求\n B->>A: 回應\n' + fence,
    );
    expect(result).toContain('## 3. 類別圖\n' + fence + 'mermaid\nclassDiagram');
    expect(result).not.toContain('\\n');
    expect(insert('markdown', '## 已有', '\\n\\n## 标题')).toBe('\n\n## 标题');
    for (const [lang, code] of [
      ['javascript', 'return "\\n";'],
      ['latex', '\\nabla f'],
      ['markdown', 'C:\\new\\notes'],
      ['markdown', fence + 'js\nconst s = "\\n";\n' + fence],
    ])
      expect(insert(lang, '', code)).toBe(code);
  });

  it('从 Monaco Markdown 源码截取独立图表，保留普通文档内的新围栏', () => {
    const context = {
      language: 'markdown',
      prefix: '说明\n' + fence + 'mermaid\nflowchart TD',
      suffix: '\nA --> B\n' + fence + '\n下一章',
    };
    expect(sourceContext(context)).toEqual({
      language: 'mermaid',
      prefix: 'flowchart TD',
      suffix: '\nA --> B',
    });
    const outside = { ...context, prefix: context.prefix + context.suffix };
    expect(sourceContext(outside)).toEqual(outside);
    const block = fence + 'mermaid\nflowchart TD\nA --> B\n' + fence;
    expect(insert('markdown', '说明', block)).toBe('\n\n' + block);
  });
});
