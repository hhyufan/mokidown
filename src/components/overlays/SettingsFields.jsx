import { createContext, useContext } from 'react';
import SearchHighlight from '@components/ui/SearchHighlight';
import './settings-fields.scss';

const SettingsSearchContext = createContext('');

/** 向下层设置行提供当前查询词，供标签和说明共享高亮条件。 */
export function SettingsSearchProvider({ query, children }) {
  return <SettingsSearchContext.Provider value={query}>{children}</SettingsSearchContext.Provider>;
}

/** 渲染设置分组标题，分组内的控件由后续设置行承载。 */
export function SettingGroup({ label }) {
  return (
    <div className="settings-group">
      <span className="settings-group__label">{label}</span>
    </div>
  );
}

/** 并排显示设置说明和控件。只对字符串标签和说明高亮搜索结果，保留自定义节点。 */
export function SettingRow({ label, desc, descriptionId, children }) {
  const searchQuery = useContext(SettingsSearchContext);
  /** 标出设置文案中的搜索匹配。 */
  const highlight = (text) =>
    searchQuery && typeof text === 'string' ? (
      <SearchHighlight text={text} query={searchQuery} />
    ) : (
      text
    );
  return (
    <div className="setting-row">
      <div className="setting-row__info">
        <span className="setting-row__label">{highlight(label)}</span>
        {desc && <span className="setting-row__desc" id={descriptionId}>{highlight(desc)}</span>}
      </div>
      <div className="setting-row__control">{children}</div>
    </div>
  );
}
