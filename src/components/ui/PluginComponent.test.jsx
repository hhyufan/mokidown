import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ui } from '../../../plugins/sdk/index.mjs';
import PluginUiBlocks from '../editor/PluginUiBlocks';

afterEach(cleanup);

// 模拟插件收到 uiAction 后用同一控件标识重新提交视图模型。
/** 挂载带事件回传的插件表单控件。 */
function renderField(name, initial) {
  const onAction = vi.fn();
  /** 构造当前组件展示所需的视图数据。 */
  const view = (props) => (
    <PluginUiBlocks
      viewModel={{ blocks: [ui.component(name, { id: 'field', label: '数值', ...props })] }}
      onAction={onAction}
    />
  );
  const { rerender } = render(view(initial));
  return {
    /** 模拟插件对受控字段的后续更新。 */
    update: (props) => rerender(view(props)),
    /** 收集控件回传的操作值。 */
    values: () => onAction.mock.calls.map(([action]) => action.value),
  };
}

it.each(['Input', 'Password', 'TextArea'])(
  '%s 回写不打断连续输入和选区，外部重置不触发事件',
  (name) => {
    const { update, values } = renderField(name, { value: 'ab' });
    const field = screen.getByLabelText('数值');
    field.focus();
    fireEvent.change(field, { target: { value: 'a中b' } });
    field.setSelectionRange(2, 2);
    update({ value: 'a中b' });
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(2);
    fireEvent.change(field, { target: { value: 'a中文b' } });
    update({ value: 'a中b', label: '新标题' });
    expect(field).toHaveValue('a中文b');
    update({ value: '重置' });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('重置');
    update({});
    expect(field).toHaveValue('');
    expect(values()).toEqual(['a中b', 'a中文b']);
  },
);

it.each(['Input', 'Password', 'TextArea'])('%s 旧回执不覆盖更新的输入和选区', (name) => {
  const { update, values } = renderField(name, { value: '' });
  const field = screen.getByLabelText('数值');
  field.focus();
  fireEvent.change(field, { target: { value: '甲' } });
  fireEvent.change(field, { target: { value: '甲乙' } });
  field.setSelectionRange(1, 2);
  update({ value: '甲' });
  expect(field).toHaveValue('甲乙');
  expect([field.selectionStart, field.selectionEnd]).toEqual([1, 2]);
  fireEvent.change(field, { target: { value: field.value + '丙' } });
  update({ value: '甲乙' });
  expect(field).toHaveValue('甲乙丙');
  update({ value: '甲乙丙' });
  expect(field).toHaveFocus();
  expect(values()).toEqual(['甲', '甲乙', '甲乙丙']);
  // 全部确认后，即使重置目标曾是中间输入，也应采用插件指定的值。
  update({ value: '甲' });
  expect(field).toHaveValue('甲');
});

it('拼音组合期间按输入顺序确认重复值，接受跳过中间值的回写', () => {
  const { update } = renderField('Input', { value: '' });
  const field = screen.getByLabelText('数值');
  fireEvent.compositionStart(field);
  for (const value of ['n', 'ni', 'n', 'na']) fireEvent.change(field, { target: { value } });
  for (const value of ['n', 'ni']) {
    update({ value });
    expect(field).toHaveValue('na');
  }
  fireEvent.change(field, { target: { value: '那' } });
  fireEvent.compositionEnd(field, { data: '那' });
  update({ value: 'na' });
  expect(field).toHaveValue('那');
  update({ value: '那' });
  expect(field).toHaveValue('那');
});

it('外部改写会丢弃未确认记录，撤去显式空值时也可重置草稿', () => {
  const { update } = renderField('Input', { value: '' });
  const field = screen.getByLabelText('数值');
  fireEvent.change(field, { target: { value: '一' } });
  fireEvent.change(field, { target: { value: '二' } });
  update({ value: '外部' });
  expect(field).toHaveValue('外部');
  update({ value: '一' });
  expect(field).toHaveValue('一');
  update({ value: '' });
  fireEvent.change(field, { target: { value: '未提交' } });
  update({});
  expect(field).toHaveValue('');
});

it.each([32, 33])('连续输入 %i 次时只识别最近 32 条未确认的值', (count) => {
  const { update } = renderField('Input', { value: '' });
  const field = screen.getByLabelText('数值');
  for (let n = 1; n <= count; n++) {
    fireEvent.change(field, { target: { value: String(n) } });
  }
  update({ value: '1' });
  expect(field).toHaveValue(count === 32 ? '32' : '1');
});

it('长文本按 UTF-16 总长度淘汰最早的值', () => {
  const { update } = renderField('TextArea', { value: '' });
  const field = screen.getByLabelText('数值');
  const text = '字'.repeat(1024 * 1024 - 2);
  for (const value of ['旧', '😀', text]) fireEvent.change(field, { target: { value } });
  update({ value: '旧' });
  expect(field.value.length).toBe(1);
  for (const value of ['😀', text]) fireEvent.change(field, { target: { value } });
  update({ value: '😀' });
  expect(field.value.length).toBe(text.length);
});

it('数字回写后能继续输入、清空并接受外部数值', () => {
  const { update, values } = renderField('InputNumber', { value: 1 });
  const field = screen.getByRole('spinbutton');
  field.focus();
  fireEvent.change(field, { target: { value: '12' } });
  update({ value: 12 });
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: '' } });
  update({});
  expect(field.value).toBe('');
  update({ value: 0 });
  expect(field.value).toBe('0');
  expect(values()).toEqual([12, null]);
});

it('数字输入仍按插件指定的数值更新，不套用文本回写规则', () => {
  const { update } = renderField('InputNumber', { value: 0 });
  const field = screen.getByRole('spinbutton');
  fireEvent.change(field, { target: { value: '1' } });
  fireEvent.change(field, { target: { value: '12' } });
  update({ value: 1 });
  expect(field.value).toBe('1');
});

it('滑块拖动期间回写数值，保持同一次手势直至松开', () => {
  const { update, values } = renderField('Slider', { value: 10 });
  const handle = screen.getByRole('slider');
  const track = handle.closest('.moki-ui-slider');
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 12 });
  fireEvent.mouseDown(handle, { clientX: 10 });
  fireEvent.mouseMove(document, { clientX: 25 });
  update({ value: 25 });
  fireEvent.mouseMove(document, { clientX: 60 });
  fireEvent.mouseUp(document);
  expect(values()).toEqual([25, 60]);
  expect(handle).toHaveAttribute('aria-valuenow', '60');
  update({ value: 15 });
  expect(handle).toHaveAttribute('aria-valuenow', '15');
  update({ min: 3 });
  expect(handle).toHaveAttribute('aria-valuenow', '3');
});

it.each(['Checkbox', 'Switch'])('%s 回写勾选状态时保留键盘焦点', (name) => {
  const { update, values } = renderField(name, { checked: false });
  const field = screen.getByRole(name === 'Checkbox' ? 'checkbox' : 'switch');
  field.focus();
  fireEvent.click(field);
  update({ checked: true });
  expect(field).toHaveFocus();
  expect(field).toBeChecked();
  update({ checked: false });
  expect(field).not.toBeChecked();
  expect(values()).toEqual([true]);
});

const options = [
  { value: 'a', label: '甲' },
  { value: 'b', label: '乙' },
];

it.each(['Select', 'AutoComplete'])('%s 切换模型值后保留输入焦点', (name) => {
  const { update, values } = renderField(name, { options, value: 'a' });
  const field = screen.getByRole('combobox');
  field.focus();
  if (name === 'AutoComplete') fireEvent.change(field, { target: { value: 'b' } });
  update({ options, value: 'b' });
  expect(field).toHaveFocus();
  if (name === 'AutoComplete') expect(field).toHaveValue('b');
  else expect(screen.getByText('乙')).toBeInTheDocument();
  update({ options });
  expect(field).toHaveFocus();
  if (name === 'AutoComplete') expect(field).toHaveValue('');
  else expect(screen.queryByText('乙')).toBeNull();
  expect(values()).toEqual(name === 'AutoComplete' ? ['b'] : []);
});

it('分段选择回写后保留新选项焦点，清空模型值时选中默认项', () => {
  const { update, values } = renderField('Segmented', { options });
  const second = screen.getByRole('radio', { name: '乙' });
  second.focus();
  fireEvent.click(second);
  update({ options, value: 'b' });
  expect(second).toHaveFocus();
  expect(second).toBeChecked();
  update({ options });
  expect(screen.getByRole('radio', { name: '甲' })).toBeChecked();
  expect(values()).toEqual(['b']);
});
