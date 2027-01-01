import { useTranslation } from 'react-i18next';
import appIcon from '../../src/assets/app-icon.png';
import { PickerIcon } from '../../src/components/filePicker/PickerIcons';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import '../../src/components/filePicker/picker.scss';

const project = [['docs'], ['src'], ['package.json', 2], ['README.md', 8]];
const documents = [
  ['api.md', 4],
  ['guide.en.md', 8],
  ['guide.md', 12],
  ['guide.pdf', 65],
];

/** 保留 Windows 选择器的图标、布局和控件样式，只用固定目录，禁止访问真实文件系统。 */
export default function PickerDemo({ step, elapsed }) {
  const { t } = useTranslation();
  const folder = step ? 'docs' : 'Notes';
  const query = 'guide'.slice(0, Math.max(0, Math.floor((elapsed - 2720) / 180)));
  const items = (step ? documents : project).filter(([name]) => name.includes(query));
  const selected = step === 0 ? 'docs' : step === 2 ? 'guide.md' : '';
  return (
    <dialog className="moki-picker wf-picker" open inert="" aria-label={t('picker.open')}>
      <div className="wp-main">
        <header>
          <img src={appIcon} alt="" />
          <span>{t('picker.open')}</span>
          <button type="button" className="wp-action">
            <PickerIcon name="close" />
          </button>
        </header>
        <div className="wp-nav">
          {['back', 'forward', 'down', 'up'].map((name) => (
            <button
              type="button"
              key={name}
              className="wp-action"
              disabled={name === 'forward' || (!step && name === 'back')}
            >
              <PickerIcon name={name} />
            </button>
          ))}
          <div className="wp-address">
            <div className="wp-trail">
              <button type="button">
                <PickerIcon name="computer" />
              </button>
              {['C:', 'Notes', ...(step ? [folder] : [])].map((name) => (
                <button type="button" key={name}>
                  <PickerIcon name="forward" />
                  {name}
                </button>
              ))}
            </div>
            <button type="button" className="wp-action">
              <PickerIcon name="down" />
            </button>
            <button type="button" className="wp-action">
              <PickerIcon name="refresh" />
            </button>
          </div>
          <div className="wp-search" data-typing={step === 1}>
            <input readOnly value={query} placeholder={t('picker.search', { name: folder })} />
            <PickerIcon name="search" />
          </div>
        </div>
        <div className="wp-tools">
          <button type="button">
            {t('picker.organize')}
            <PickerIcon name="down" />
          </button>
          <button type="button">
            <PickerIcon name="newFolder" />
            {t('picker.newFolder')}
          </button>
          <button type="button" style={{ marginLeft: 'auto' }}>
            <PickerIcon name="details" />
            <PickerIcon name="down" />
          </button>
          <button type="button" className="wp-action">
            <PickerIcon name="preview" />
          </button>
        </div>
        <div className="wp-content">
          <aside>
            {['workspace', 'home', 'desktop', 'downloads', 'documents'].map((name, index) => (
              <div className={'wp-branch' + (index === 2 ? ' wp-quick-access' : '')} key={name}>
                <button
                  type="button"
                  className="wp-place"
                  aria-current={(!step && !index) || undefined}
                >
                  <PickerIcon name={name} />
                  <span>{t(`picker.${name}`)}</span>
                </button>
                {index > 1 && (
                  <span className="wp-pin">
                    <PickerIcon name="pin" />
                  </span>
                )}
              </div>
            ))}
          </aside>
          <div className="wp-list">
            <div className="wp-columns">
              {['name', 'modified', 'type', 'size'].map((key) => (
                <button type="button" key={key}>
                  {t(`picker.${key}`)}
                  {key === 'name' && <PickerIcon name="up" />}
                </button>
              ))}
            </div>
            <div className="wp-viewport wp-rows" role="listbox" key={folder}>
              {items.map(([name, size]) => (
                <div key={name} role="option" aria-selected={selected === name}>
                  <span>
                    <FileIcon fileName={name} isFolder={!size} size={18} />
                    {name}
                  </span>
                  <span>2026/12/28 10:24</span>
                  <span>
                    {size
                      ? name.split('.').at(-1).toUpperCase() + ' ' + t('picker.file')
                      : t('picker.folder')}
                  </span>
                  <span>{size && size + ' KB'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <footer>
          <div className="wp-fields">
            <label>{t('picker.fileName')}</label>
            <div className="wp-combo">
              <input readOnly value={step === 2 ? selected : ''} />
            </div>
            <div className="wp-filter">
              <select>
                <option>{t('picker.all')} (*.*)</option>
              </select>
              <PickerIcon name="down" />
            </div>
          </div>
          <div className="wp-buttons">
            <button
              type="button"
              className="wp-primary"
              data-confirm={elapsed >= 5200}
              disabled={!selected}
            >
              {t('picker.open')}
            </button>
            <button type="button">{t('picker.cancel')}</button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
