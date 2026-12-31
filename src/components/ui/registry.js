/** @file 编辑器与插件界面共享的组件和图标注册表。 */

import { lazy } from 'react';
import * as controls from './index';
import * as icons from './icons';
import AppMark from './AppMark';
import ChevronIcon from './ChevronIcon';
import ColoredOptionDropdown from './ColoredOptionDropdown';
import ColorPicker, { ColorPickerPanel } from './ColorPicker';
import DownloadIcon from './DownloadIcon';
import FileTypeIcon from './FileTypeIcon';
import FloatingSurface from './FloatingSurface';
import FolderOpenIcon from './FolderOpenIcon';
import FolderTypeIcon from './FolderTypeIcon';
import ImageCopyIcon from './ImageCopyIcon';
import ManualCompareIcon from './ManualCompareIcon';
import MarkdownIcon from './MarkdownIcon';
import NoteMarkColor from './NoteMarkColor';
import { ScrollArea, DyeText } from './PluginDrawing';
import PluginBadge from './PluginBadge';
import SearchHighlight from './SearchHighlight';
import SegmentedSwitch from './SegmentedSwitch';
import StepSlider from './StepSlider';
import {
  EditorDrawer,
  MessageList,
  MessageBubble,
  Typewriter,
  DiffBlock,
  MessageComposer,
} from './AgentComponents';
import TaskRing from './TaskRing';
import TaskStatusIndicator from './TaskStatusIndicator';
import TreeExpansionIcon from './TreeExpansionIcon';
import WindowPinIcon from './WindowPinIcon';

const { Typography, ...base } = controls;
/**
 * 将宿主控件及其子组件映射为稳定的单层名称，供声明式组件查询。
 * JSON 编辑器按需加载，避免应用启动时引入 Monaco。
 * 新增项还需在 PluginComponent 中明确允许传入的属性和事件。
 */
export const components = Object.freeze({
  ...base,
  ...Typography,
  TextArea: base.Input.TextArea,
  Password: base.Input.Password,
  Compact: base.Space.Compact,
  PreviewGroup: base.Image.PreviewGroup,
  AppMark,
  ColoredOptionDropdown,
  ColorPicker,
  ColorPickerPanel,
  FloatingSurface,
  NoteMarkColor,
  PluginBadge,
  ScrollArea,
  DyeText,
  SearchHighlight,
  SegmentedSwitch,
  StepSlider,
  EditorDrawer,
  MessageList,
  MessageBubble,
  Typewriter,
  DiffBlock,
  MessageComposer,
  TaskRing,
  TaskStatusIndicator,
  JsonCodeEditor: lazy(() => import('./JsonCodeEditor')),
});

/** 允许按名称选择的宿主图标。插件只能引用表内名称，不能提供图标代码。 */
export const componentIcons = Object.freeze({
  ...icons,
  ChevronIcon,
  DownloadIcon,
  FileTypeIcon,
  FolderOpenIcon,
  FolderTypeIcon,
  ImageCopyIcon,
  ManualCompareIcon,
  MarkdownIcon,
  TreeExpansionIcon,
  WindowPinIcon,
});

/**
 * 按名称查询组件，只接受注册表自身的键，忽略继承属性和未知名称。
 * @param {unknown} name 来自声明式组件描述的名称，区分大小写。
 * @returns {import('react').ElementType|undefined} 已注册的宿主组件，查不到时返回 undefined。
 */
export function getComponent(name) {
  return typeof name === 'string' && Object.hasOwn(components, name) ? components[name] : undefined;
}
