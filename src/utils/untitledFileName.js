import i18n from '@/i18n';
import { DEFAULT_FILE_EXTENSION } from './newFileDefaults';

/** 从当前语言的未命名文件名中去掉默认扩展名，得到可与其他后缀组合的主名。 */
export function untitledFileStem() {
  const name = i18n.t('file.untitledName');
  return name.slice(0, -DEFAULT_FILE_EXTENSION.length);
}

/** 用指定主名和扩展名生成未命名文件名。首个名称不带序号，后续序号置于扩展名之前。 */
export function untitledFileName(index = 1, extension = DEFAULT_FILE_EXTENSION, name = '') {
  const stem = name || untitledFileStem();
  const suffix = index === 1 ? '' : ` (${index})`;
  return `${stem}${suffix}${extension}`;
}
