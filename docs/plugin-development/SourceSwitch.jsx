/** 只更新父示例的语言。存储的偏好用于新打开的章节，不改动正在阅读的其他代码块。 */
export function SourceSwitch({ value, onSelect }) {
  /** 同步本次选择，存储不可用时仍然保留示例内的切换行为。 */
  function select(next) {
    if (next === value) return;
    onSelect(next);
    try {
      localStorage.setItem('mokidown-docs-source', next);
    } catch {
      // 浏览器可能限制站点存储。
    }
  }
  return (
    <div className="source-switch" role="group" aria-label="示例源码架构">
      <button type="button" data-choose="di" aria-pressed={value === 'di'} onClick={() => select('di')}>
        TS + DI
      </button>
      <button type="button" data-choose="js" aria-pressed={value === 'js'} onClick={() => select('js')}>
        JavaScript
      </button>
    </div>
  );
}
