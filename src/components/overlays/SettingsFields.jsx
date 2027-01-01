import { createContext, useContext, useId } from 'react';
import { useTranslation } from 'react-i18next';
import SettingsArtwork from './SettingsArtwork';
import { Switch } from '@components/ui/Controls';
import SearchHighlight from '@components/ui/SearchHighlight';
import './settings-fields.scss';

const SettingsSearchContext = createContext('');

/** 向下层设置行提供当前查询词，供标签和说明共享高亮条件。 */
export function SettingsSearchProvider({ query, children }) {
  return <SettingsSearchContext.Provider value={query}>{children}</SettingsSearchContext.Provider>;
}

/** 分类标题即开关名称时并排显示。只控制部分服务的开关单列名称，避免误解作用范围。 */
export function SettingFeature({
  section,
  title,
  description,
  switchLabel,
  checked,
  onChange,
  children,
}) {
  const { t } = useTranslation();
  const heading = title || t(`settings.nav.${section}`);
  const summary = description || t(`settings.hero.${section}`);
  const query = useContext(SettingsSearchContext);
  const labelId = useId();
  const descriptionId = useId();
  const toggle = onChange && (
    <Switch
      aria-labelledby={labelId}
      aria-describedby={descriptionId}
      checked={checked}
      onChange={onChange}
    />
  );
  return (
    <section className="settings-hero settings-feature">
      <div className="settings-feature__content">
        <div className="settings-feature__heading">
          <h2 className="setting-row__label" id={switchLabel ? undefined : labelId}>
            <SearchHighlight text={heading} query={query} />
          </h2>
          {!switchLabel && toggle}
        </div>
        <p id={descriptionId}>
          <SearchHighlight text={summary} query={query} />
        </p>
        {switchLabel && (
          <div className="settings-feature__toggle">
            {toggle}
            <span className="setting-row__label" id={labelId}>
              <SearchHighlight text={switchLabel} query={query} />
            </span>
          </div>
        )}
        {children}
      </div>
      <SettingsArtwork section={section} />
    </section>
  );
}

/** 为相关设置提供统一的分组标题，省略子项时只渲染标题供自定义表单复用。 */
export function SettingGroup({ label, icon, children, count }) {
  const title = (
    <h3 className="settings-group__label">
      {icon}
      {label}
      {count != null && <small>{count}</small>}
    </h3>
  );
  if (children == null) return title;
  return (
    <section className="settings-group">
      {title}
      <div className="settings-group__body">{children}</div>
    </section>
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
        {desc && (
          <span className="setting-row__desc" id={descriptionId}>
            {highlight(desc)}
          </span>
        )}
      </div>
      <div className="setting-row__control">{children}</div>
    </div>
  );
}
