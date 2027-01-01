import { useTranslation } from 'react-i18next';
import { layout } from '../../src/components/ui/layout';
import { Button } from '../../src/components/ui/Controls';
import {
  CameraOutlined,
  CheckOutlined,
  CloseOutlined,
  CopyOutlined,
  DownloadOutlined,
  ReloadOutlined,
} from '../../src/components/ui/icons';
import {
  backdropCssGradient,
  getCardPalette,
  SNAPSHOT_BACKDROPS,
  snapshotMarkdownVariables,
} from '../../src/utils/snapshotPalette';
import '../../src/components/overlays/snapshot-modal.scss';

/** 使用工坊原有的窗口、预设渐变、卡片和复制按钮。预览只切换状态，不写入剪贴板。 */
export default function SnapshotDemo({ step, elapsed, Snippet }) {
  const { t } = useTranslation();
  if (!step)
    return (
      <div className="wf-suggest wf-selection">
        <Snippet step={2} />
      </div>
    );
  const preset = step === 1 ? 'vitality' : 'daybreak';
  const copied = elapsed > 5100;
  return (
    <div className="wf-snap" inert="">
      <div className="snapshot-modal">
        <header className="snapshot-modal__header">
          <div className="snapshot-modal__brand">
            <span className="snapshot-modal__icon">
              <CameraOutlined />
            </span>
            <div className="snapshot-modal__title-wrap">
              <h2>{t('snapshot.title')}</h2>
              <span className="snapshot-modal__scope">{t('snapshot.scopeSelection')}</span>
              <span className="snapshot-modal__subtitle">total.ts</span>
            </div>
          </div>
          <div className="snapshot-modal__header-actions">
            <Button type="text" size="small" icon={<ReloadOutlined />} />
            <Button type="text" size="small" icon={<CloseOutlined />} />
          </div>
        </header>
        <div className="snapshot-modal__body">
          <section className="snapshot-modal__stage">
            <div className="snapshot-modal__canvas-scroll">
              <div
                className="snapshot-frame"
                {...layout.snapshotStage(36, 14, backdropCssGradient(preset, true), 0.76)}
              >
                <div
                  className="snapshot-card snapshot-card--dark snapshot-card--shadow"
                  {...layout.snapshotCard(480, 14, snapshotMarkdownVariables(getCardPalette(true)))}
                >
                  <div className="snapshot-card__header snapshot-card__header--moki">
                    <div className="snapshot-card__chrome">
                      <span className="snapshot-card__moki-dot">M</span>
                    </div>
                    <span className="snapshot-card__title-text">total.ts</span>
                    <span className="snapshot-card__lang">TypeScript</span>
                  </div>
                  <div className="snapshot-card__body snapshot-card__body--code">
                    <Snippet step={2} theme="dark" />
                  </div>
                </div>
              </div>
            </div>
          </section>
          <aside className="snapshot-modal__controls">
            <div className="snapshot-modal__controls-scroll">
              <div className="snapshot-control snapshot-control--backdrop">
                <div className="snapshot-control__label">{t('snapshot.backdropLabel')}</div>
                <div className="snapshot-swatches">
                  {SNAPSHOT_BACKDROPS.filter((p) => p.dark?.length).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={
                        'snapshot-swatch snapshot-swatch--' +
                        item.id +
                        (item.id === preset ? ' is-active' : '')
                      }
                      {...layout.background(backdropCssGradient(item.id, true))}
                    />
                  ))}
                </div>
              </div>
            </div>
            <div className="snapshot-modal__footer">
              <Button type="primary" block icon={copied ? <CheckOutlined /> : <CopyOutlined />}>
                {t(copied ? 'snapshot.copiedButton' : 'snapshot.copyImage')}
              </Button>
              <Button block icon={<DownloadOutlined />}>
                {t('snapshot.saveImage')}
              </Button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
