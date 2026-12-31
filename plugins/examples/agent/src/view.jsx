/** 添加逐行差异标记，空白与原文缩进保留给用户核对。 */
function diff({ before, edit }) {
  return [
    ...before.split('\n').map((line) => '- ' + line),
    ...edit.text.split('\n').map((line) => '+ ' + line),
  ].join('\n');
}

/** 用 SDK 原生控件构建抽屉，稳定输入框层级，重绘时保留用户的下一条草稿。 */
export function drawer({ history, attached, task, status, change }) {
  return (
    <editorDrawer title="文档助手">
      <space>
        <switch
          id="agent.attach"
          label="附带当前文档"
          checked={attached}
          disabled={!!task || !!change}
        />
        <text text="附带当前文档" />
        <button id="agent.clear" label="清空" variant="text" disabled={!!task} />
      </space>
      <messageList label="对话记录">
        {!history.length && (
          <messageBubble
            role="system"
            text="可以直接提问。附带文档后，模型可按需读取当前文档片段。修改须经你确认。"
          />
        )}
        {history.map(({ role, content }, index) => (
          <messageBubble
            role={role}
            label={role === 'assistant' ? '助手' : role === 'user' ? '你' : ''}
          >
            {role === 'assistant' && index === history.length - 1 ? (
              <typewriter text={content} speed={16} />
            ) : (
              <text text={content} />
            )}
          </messageBubble>
        ))}
        {!!status && <messageBubble role="system" text={status} />}
        {!!change && <diffBlock title={change.name} text={diff(change)} />}
      </messageList>
      <space>
        {!!change && (
          <button id="agent.apply" label="应用修改" variant="primary" disabled={!!task} />
        )}
        {!!change && <button id="agent.discard" label="放弃" disabled={!!task} />}
      </space>
      <messageComposer
        id="agent.message"
        label="发送消息"
        placeholder="提问或描述要修改的内容…"
        loading={!!task}
        disabled={!!change}
      />
    </editorDrawer>
  );
}
