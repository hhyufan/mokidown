import i18n from '@/i18n';
import { DEFAULT_FILE_EXTENSION } from './newFileDefaults';

export function untitledFileStem() {
  const name = i18n.t('file.untitledName');
  return name.slice(0, -DEFAULT_FILE_EXTENSION.length);
}

export function untitledFileName(index = 1, extension = DEFAULT_FILE_EXTENSION, name = '') {
  const stem = name || untitledFileStem();
  const suffix = index === 1 ? '' : ` (${index})`;
  return `${stem}${suffix}${extension}`;
}
