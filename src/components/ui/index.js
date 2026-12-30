/** @file 宿主基础控件的公共入口，同时加载组件样式。插件可用范围由 registry 与 PluginComponent 共同限定。 */

import './components.scss';

import { Text, Paragraph } from './Controls';
export {
  Alert,
  Button,
  Checkbox,
  Empty,
  Paragraph,
  Segmented,
  Slider,
  Space,
  Switch,
  Tag,
  Text,
} from './Controls';
/** 为按 Typography.Text 或 Typography.Paragraph 访问的调用方保留分组入口，复用同名导出。 */
export const Typography = Object.freeze({ Text, Paragraph });
export { AutoComplete, Input, InputNumber, Select } from './Fields';
export { Dropdown, Modal, Popover, Tooltip } from './Popups';
export { Image } from './Image';
export { Tree } from './Tree';
