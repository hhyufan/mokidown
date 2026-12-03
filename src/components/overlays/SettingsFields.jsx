import { createContext, useContext } from 'react';
import SearchHighlight from '@components/ui/SearchHighlight';
import './settings-fields.scss';

const SettingsSearchContext = createContext('');

export function SettingsSearchProvider({ query, children }) {
  return <SettingsSearchContext.Provider value={query}>{children}</SettingsSearchContext.Provider>;
}

export function SettingGroup({ label }) {
  return (
    <div className="settings-group">
      <span className="settings-group__label">{label}</span>
    </div>
  );
}

export function SettingRow({ label, desc, descriptionId, children }) {
  const searchQuery = useContext(SettingsSearchContext);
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
