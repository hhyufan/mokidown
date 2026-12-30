import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ui, SDK_VERSION } from '../../../plugins/sdk/index.mjs';
import { SDK_VERSION as hostVersion } from '../../../shared/plugin-api.mjs';
import { components, getComponent } from './registry';
import PluginUiBlocks from '../editor/PluginUiBlocks';

afterEach(cleanup);

it('keeps the public UI catalog identical in the plugin SDK and host', () => {
  expect(SDK_VERSION).toBe(hostVersion);
  expect(Object.keys(components).sort()).toEqual([...ui.components].sort());
  expect(Object.isFrozen(components)).toBe(true);
  expect(getComponent('constructor')).toBeUndefined();
  expect(() => ui.component('script')).toThrow(TypeError);
});

it('renders nested controls with host styling and serializable actions', () => {
  const onAction = vi.fn();
  const blocks = [
    ui.component('Space', { vertical: true }, [
      ui.component('Button', {
        id: 'save',
        label: '保存',
        variant: 'primary',
        icon: 'SaveOutlined',
      }),
      ui.component('Switch', { id: 'sync', label: '同步' }),
      ui.component('Input', { id: 'title', label: '标题' }),
    ]),
  ];
  render(<PluginUiBlocks viewModel={JSON.parse(JSON.stringify({ blocks }))} onAction={onAction} />);
  const button = screen.getByRole('button', { name: '保存' });
  expect(button).toHaveClass('moki-ui-btn-primary');
  expect(button.querySelector('svg')).toBeTruthy();
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('switch', { name: '同步' }));
  fireEvent.change(screen.getByRole('textbox', { name: '标题' }), { target: { value: '笔记' } });
  expect(onAction.mock.calls.map(([event]) => event)).toEqual([
    { type: 'uiAction', actionId: 'save', value: undefined },
    { type: 'uiAction', actionId: 'sync', value: true },
    { type: 'uiAction', actionId: 'title', value: '笔记' },
  ]);
});

it('rejects unknown controls and ignores plugin-supplied DOM attributes', () => {
  const blocks = [
    { type: 'component', component: '__proto__' },
    { type: 'component', component: 'script' },
    {
      type: 'component',
      component: 'Button',
      props: {
        label: 'Safe',
        href: 'http://example.invalid',
        className: 'override',
        dangerouslySetInnerHTML: { __html: '<b>Injected</b>' },
      },
    },
  ];
  render(<PluginUiBlocks viewModel={{ blocks }} />);
  const button = screen.getByRole('button', { name: 'Safe' });
  expect(button).not.toHaveAttribute('href');
  expect(button).not.toHaveClass('override');
  expect(screen.queryByText('Injected')).toBeNull();
});
