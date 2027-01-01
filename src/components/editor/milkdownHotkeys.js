import { commandsCtx } from '@milkdown/kit/core';
import {
  blockquoteKeymap, bulletListKeymap, codeBlockKeymap, emphasisKeymap, headingKeymap,
  hardbreakKeymap, inlineCodeKeymap, listItemKeymap, orderedListKeymap, paragraphKeymap, strongKeymap,
  createCodeBlockCommand, insertHardbreakCommand, sinkListItemCommand,
  toggleEmphasisCommand, toggleInlineCodeCommand, toggleStrongCommand,
  turnIntoTextCommand, wrapInBlockquoteCommand, wrapInBulletListCommand, wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  goToNextTableCellCommand, goToPrevTableCellCommand, strikethroughKeymap,
  tableKeymap, toggleStrikethroughCommand,
} from '@milkdown/kit/preset/gfm';
import { $prose } from '@milkdown/kit/utils';
import { Plugin } from '@milkdown/kit/prose/state';
import { matchesHotkey } from '@hooks/useHotkeys';
import { matchesKeybinding } from '@utils/keybinding';
import { isImeComposing } from '@utils/keyboard';
import { readLastTextColor, rememberTextColor } from '@utils/color';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import { resolveNoteMarks } from '@utils/noteMarkOverrides';
import {
  applyMilkdownTextColor,
  clearMilkdownTextColor,
  getActiveMilkdownTextColor,
  milkdownTextColorMark,
} from './milkdownTextColorMark';
import { editingTableContext, handleTableKeyDown } from './milkdownTables';
import { liftMilkdownListItems } from './milkdownListEditing';

const commands = {
  markdownBold: [toggleStrongCommand],
  markdownItalic: [toggleEmphasisCommand],
  markdownInlineCode: [toggleInlineCodeCommand],
  markdownStrikethrough: [toggleStrikethroughCommand],
  markdownQuote: [wrapInBlockquoteCommand],
  markdownCodeBlock: [createCodeBlockCommand],
  markdownParagraph: [turnIntoTextCommand],
  markdownOrderedList: [wrapInOrderedListCommand],
  markdownBulletList: [wrapInBulletListCommand],
  markdownLineBreak: [insertHardbreakCommand],
  ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [
    `markdownHeading${i + 1}`, [wrapInHeadingCommand, i + 1],
  ])),
};

/** 移除与可配置快捷键重叠的 Milkdown 预设绑定，保留其他列表、换行和表格按键。 */
export function disablePresetMarkdownShortcuts(ctx) {
  for (const keymap of [
    blockquoteKeymap, bulletListKeymap, codeBlockKeymap, emphasisKeymap, headingKeymap,
    inlineCodeKeymap, orderedListKeymap, paragraphKeymap, strongKeymap, strikethroughKeymap,
  ]) {
    ctx.update(keymap.key, (entries) => Object.fromEntries(Object.entries(entries).map(([id, entry]) => [
      id, { ...entry, shortcuts: [entry.shortcuts].flat().filter((key) => !key.startsWith('Mod-')) },
    ])));
  }
  for (const keymap of [hardbreakKeymap, listItemKeymap, tableKeymap]) {
    const replaced = new Set(['Shift-Enter', 'Tab', 'Shift-Tab', 'Mod-]', 'Mod-[', 'Mod-Enter']);
    ctx.update(keymap.key, (entries) => Object.fromEntries(Object.entries(entries).map(([id, entry]) => [
      id, { ...entry, shortcuts: [entry.shortcuts].flat().filter((key) => !replaced.has(key)) },
    ])));
  }
}

const navigation = ['markdownNextCellOrIndent', 'markdownPrevCellOrOutdent'];
const commandIds = [...Object.keys(commands), ...navigation, 'markdownTextColor'];
export const milkdownHotkeys = $prose((ctx) => new Plugin({
  props: {
    /** 将即时渲染快捷键映射到编辑命令。 */
    handleKeyDown(view, event) {
      if (!view.editable || isImeComposing(event) ||
        event.target.closest?.('.cm-editor, input, textarea, select, button')) return false;

      const noteMarks = resolveNoteMarks(
        useEditorStore.getState().getActiveTab(),
        useConfigStore.getState().noteMarks,
      );
      const noteMarkIndex = noteMarks.findIndex(
        (mark) => mark.shortcut && matchesKeybinding(event, mark.shortcut),
      );
      if (noteMarkIndex >= 0) {
        const noteMark = noteMarks[noteMarkIndex];
        const markType = milkdownTextColorMark.type(ctx);
        const changed = applyMilkdownTextColor(
          view,
          markType,
          noteMark.color,
          noteMarkIndex,
        );
        if (changed) {
          rememberTextColor(noteMark.color);
          view.focus();
        }
        return changed;
      }

      const id = matchesHotkey(event, ...commandIds);
      if (!id) return false;
      const execute = ctx.get(commandsCtx);
      if (id === 'markdownTextColor') {
        const markType = milkdownTextColorMark.type(ctx);
        const active = getActiveMilkdownTextColor(view.state, markType);
        if (active) {
          const changed = clearMilkdownTextColor(view, markType);
          if (changed) view.focus();
          return changed;
        }
        const color = readLastTextColor();
        const changed = applyMilkdownTextColor(view, markType, color);
        if (changed) {
          rememberTextColor(color);
          view.focus();
        }
        return changed;
      }
      if (navigation.includes(id)) {
        const forward = id === navigation[0];
        const inTable = editingTableContext(view.state);
        if (inTable && forward && handleTableKeyDown(view, event)) return true;
        if (!inTable) return forward ? execute.call(sinkListItemCommand.key) : liftMilkdownListItems(view);
        return execute.call(forward ? goToNextTableCellCommand.key : goToPrevTableCellCommand.key);
      }
      const [command, payload] = commands[id];
      return execute.call(command.key, payload);
    },
  },
}));
