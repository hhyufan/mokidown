import { describe, expect, it } from 'vitest';
import { cleanInsertion, sourceContext } from './inlineSuggestion';

const fence = '\x60\x60\x60';
/** 以编辑器光标两侧的真实内容检查最终插入文本。 */
function insert(language, prefix, text, suffix = '') {
  return cleanInsertion(text, { language, prefix, suffix });
}

describe('只保留光标处新增的内容', () => {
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
