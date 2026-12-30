import { expect, it } from 'vitest';
import { Event } from 'monaco-editor/esm/vs/base/common/event.js';
import { Range } from 'monaco-editor/esm/vs/editor/common/core/range.js';
import { TextModel } from 'monaco-editor/esm/vs/editor/common/model/textModel.js';
import {
  FindModelBoundToEditorModel,
  MATCHES_LIMIT,
} from 'monaco-editor/esm/vs/editor/contrib/find/browser/findModel.js';
import { UndoRedoService } from 'monaco-editor/esm/vs/platform/undoRedo/common/undoRedoService.js';
import { bindBase64Find } from './monacoBase64Find';
import {
  createBase64Model,
  sourceModelValue,
  toggleBase64Projection,
} from './monacoBase64Projection';

const image = 'data:image/png;base64,' + 'ABCD'.repeat(100);

// 使用 Monaco 实际的文本树、查找命令和撤销栈。仅替代界面服务和分词器。
/** 初始化可搜索折叠图片的测试编辑器。 */
function setup(source, options = {}) {
  const monaco = {
    Range,
    editor: {
      EndOfLinePreference: { LF: 1 },
      EditorOption: { wordSeparators: 0 },
      /** 为查找控制器构造带图片占位的文本模型。 */
      createModel: (value) =>
        new TextModel(
          value,
          'markdown',
          TextModel.DEFAULT_CREATION_OPTIONS,
          null,
          new UndoRedoService(),
          {
            /** 模拟请求完整语言能力的接口。 */
            requestRichLanguageFeatures() {},
          },
          { onDidChange: Event.None },
          {
            /** 按测试依赖创建查找控制器实例。 */
            createInstance: () => ({
              /** 模拟资源释放，允许被测对象执行卸载流程。 */
              dispose() {},
              /** 将模型变化通知查找状态。 */
              handleDidChangeContent() {},
            }),
          },
        ),
    },
  };
  const model = createBase64Model(monaco, source, 'markdown');
  const state = {
    searchString: 'Moki',
    replaceString: 'Test',
    /** 模拟输入改变查找目标。 */
    change(next) {
      Object.assign(this, next);
    },
    ...options,
  };
  const editor = {
    /** 返回当前绑定的测试文档模型。 */
    getModel: () => model,
    /** 按名称提供用例需要的编辑器扩展。 */
    getContribution: () => controller,
    /** 取出模拟编辑器当前选区供操作或断言使用。 */
    getSelection: () => model.getFullModelRange(),
    /** 提供查找控制器依赖的编辑器选项。 */
    getOption: () => '()[]-',
    /** 标记替换操作的撤销边界。 */
    pushUndoStop: () => model.pushStackElement(),
    /** 执行替换命令并记录模型改动。 */
    executeCommand(_name, command) {
      const edits = [];
      /** 收集本次替换产生的编辑操作。 */
      const add = (range, text) => edits.push({ range, text });
      command.getEditOperations(model, {
        addEditOperation: add,
        addTrackedEditOperation: add,
        /** 跟踪编辑后需要恢复的选区。 */
        trackSelection() {},
      });
      model.pushEditOperations(null, edits, () => null);
    },
  };
  const find = Object.assign(Object.create(FindModelBoundToEditorModel.prototype), {
    _state: state,
    _editor: editor,
    _decorations: {
      /** 读取当前限定查找的选区。 */
      getFindScopes: () => null,
    },
    /** 强制重新计算查找结果。 */
    research() {
      state.matchesCount = this._findMatches(null, false, MATCHES_LIMIT).length;
    },
  });
  const controller = {
    /** 提供被测模块需要的当前状态快照。 */
    getState: () => state,
    _model: find,
    _widget: {
      /** 提供查找控件所需的无障碍名称。 */
      _getAriaLabel: () => model.getLineContent(1),
    },
    /** 模拟对全部匹配执行替换。 */
    replaceAll: () => find.replaceAll(),
  };
  const stop = bindBase64Find(editor, monaco);
  find.research();
  return { model, state, controller, stop };
}

it('令牌不进入查找框或匹配计数，查找前后项、选区替换和撤销只处理正文', async () => {
  const source = 'MokiDown ![logo](' + image + ') MokiDown';
  const { model, state, controller, stop } = setup(source);
  expect(state.matchesCount).toBe(2);
  const compact = model.getValue();
  state.change({ searchString: compact });
  expect(state.searchString).toBe('');
  expect(controller._widget._getAriaLabel()).toBe('MokiDown ![logo](… Base64 …) MokiDown');
  state.change({ searchString: 'Moki' });
  expect(model.findMatches('MokiBase64', null, false, true, null, false)).toEqual([]);
  const afterFirst = model.getPositionAt(4);
  const second = compact.lastIndexOf('Moki');
  const beforeLast = model.getPositionAt(second);
  const first = model.findPreviousMatch('Moki', beforeLast, false, true, null, false);
  const next = model.findNextMatch('Moki', afterFirst, false, true, null, false);
  expect(first.range.startColumn).toBe(1);
  expect(next.range.startColumn).toBe(second + 1);
  expect(model.findNextMatch('MokiBase64', afterFirst, false, true, null, false)).toBeNull();
  const scope = new Range(1, 5, 1, compact.length + 1);
  const limited = model.findMatches('Moki', scope, false, true, null, false, 1);
  expect(limited.map((match) => match.range)).toEqual([next.range]);
  controller.replaceAll();
  expect(sourceModelValue(model)).toBe(source.replaceAll('Moki', 'Test'));
  await model.undo();
  expect(sourceModelValue(model)).toBe(source);
  await model.redo();
  expect(sourceModelValue(model)).toBe(source.replaceAll('Moki', 'Test'));
  stop();
  expect(controller._widget._getAriaLabel()).toBe(model.getValue());
  model.dispose();
});

it('正则匹配不可穿过令牌或将断言里的令牌复制到正文，令牌边缘允许插入', () => {
  const source = 'Moki![](' + image + ')';
  const { model, state, controller, stop } = setup(source, {
    searchString: 'Moki(?=(.*))',
    isRegex: true,
    replaceString: '$1',
  });
  controller.replaceAll();
  expect(sourceModelValue(model)).toBe(source);
  expect(model.findMatches('Moki.*', null, true, true, null, false)).toEqual([]);
  state.change({ searchString: '(?=data:image)', replaceString: 'text' });
  controller._model.research();
  controller.replaceAll();
  expect(sourceModelValue(model)).toBe('Moki![](text' + image + ')');
  stop();
  model.dispose();
});

it('达到 Monaco 上限后仍按 LF 匹配正则，保留 CRLF、捕获组与整段图片', async () => {
  const chunk = 'Moki '.repeat(10010);
  const source = chunk + '\r\n![](' + image + ')\r\n' + chunk;
  const { model, controller, state, stop } = setup(source, {
    isRegex: true,
    searchString: 'M(o)ki',
    replaceString: 'N$1te',
  });
  expect(state.matchesCount).toBe(MATCHES_LIMIT);
  controller.replaceAll();
  const expected = source.replaceAll('Moki', 'Note');
  expect(sourceModelValue(model)).toBe(expected);
  await model.undo();
  expect(sourceModelValue(model)).toBe(source);
  await model.redo();
  expect(sourceModelValue(model)).toBe(expected);
  stop();
  model.dispose();
});

it('展开后可查找图片原文，收起后再次排除，普通正文中的同名前缀仍可搜索', () => {
  const { model, stop } = setup('MokiBase64\n' + image);
  /** 读取当前查找命中的内容与范围。 */
  const matches = (term) => model.findMatches(term, null, false, true, null, false);
  expect(matches('MokiBase64')).toHaveLength(1);
  expect(matches('ABCD')).toHaveLength(0);
  /** 切换测试查找选项并更新结果。 */
  const toggle = (open) =>
    toggleBase64Projection(model, new Range(2, 1, 2, model.getLineMaxColumn(2)), open);
  toggle(true);
  expect(matches('ABCD')).toHaveLength(100);
  toggle(false);
  expect(matches('ABCD')).toHaveLength(0);
  stop();
  model.dispose();
});
