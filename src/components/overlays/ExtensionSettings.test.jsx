import * as React from 'react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExtensionSettings from './ExtensionSettings';
import useExtensionStore from '@store/useExtensionStore';
import { registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import exampleManifest from '../../../tests/fixtures/example-editor-plugin/manifest.json';
globalThis.React=React;
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
}));
afterEach(()=>{cleanup();useExtensionStore.setState({installed:[]});});
it('saves typed configuration fields independently and preserves the enabled plugin',async()=>{
 const pkg={format:'mokidown-extension-v1',id:'example.settings',name:'Settings',version:'1.0.0',script:'',permissions:[],fileExtensions:[],configuration:{fields:[{key:'label',label:'Display label',type:'text',default:'Read'},{key:'fontSize',label:'Font size',type:'number',default:16,min:12,max:28},{key:'showCount',label:'Show count',type:'boolean',default:true},{key:'density',label:'Density',type:'select',default:'compact',options:[{label:'Compact',value:'compact'},{label:'Comfortable',value:'comfortable'}]}]}};
 useExtensionStore.getState().install(pkg);useExtensionStore.getState().toggle(pkg.id,true);
 render(<ExtensionSettings entry={useExtensionStore.getState().installed[0]} act={action=>action()}/>);
 fireEvent.change(screen.getByLabelText('Display label'),{target:{value:'Custom'}});fireEvent.change(screen.getByLabelText('Font size'),{target:{value:'24'}});fireEvent.click(screen.getByRole('switch',{name:'Show count'}));
 fireEvent.click(screen.getByRole('button',{name:'extensions.saveConfiguration'}));
 await waitFor(()=>expect(useExtensionStore.getState().installed[0].settings).toEqual({label:'Custom',fontSize:24,showCount:false,density:'compact'}));
 expect(useExtensionStore.getState().installed[0].enabled).toBe(true);expect(screen.getByRole('status')).toHaveTextContent('extensions.configurationSaved');
});

it('groups a colored select setting, quotes its help, and persists selections immediately', async () => {
  const pkg = { ...exampleManifest, apiVersion: 1, assets: { script: '' } };
  const { groupLabel, help, fields: [density] } = pkg.configuration;
  const store = useExtensionStore.getState();
  store.install(pkg);
  store.toggle(pkg.id, true);
  const send = vi.fn();
  registerPluginSender(pkg.id, send);
  try {
    render(<ExtensionSettings entry={useExtensionStore.getState().installed[0]} act={(action) => action()} />);
    expect(screen.getByText(groupLabel)).toHaveClass('settings-group__label');
    expect(screen.getByText(density.label)).toHaveClass('setting-row__label');
    expect(screen.getByText(density.description)).toHaveClass('setting-row__desc');
    expect(screen.getByText(help, { selector: 'blockquote' })).toHaveClass('extension-settings__help');
    expect(screen.queryByRole('button', { name: 'extensions.saveConfiguration' })).toBeNull();
    const select = screen.getByRole('button', { name: density.label });
    expect(select).toHaveAccessibleDescription(density.description);
    expect(select).toHaveClass('moki-colored-option-trigger');
    expect(select.querySelector('.moki-colored-option-label__dot')).toBeInTheDocument();
    fireEvent.click(select);
    const option = await screen.findByRole('menuitem', { name: density.options.find(({ value }) => value === 'comfortable').label });
    expect(option.closest('.moki-ui-dropdown')).toHaveClass('moki-colored-option-dropdown');
    fireEvent.click(option);

    await waitFor(() => expect(useExtensionStore.getState().installed[0].settings).toEqual({ density: 'comfortable' }));
    expect(screen.queryByText('extensions.configurationSaved')).toBeNull();
    const persisted = JSON.parse(localStorage.getItem('mokidown-service-extensions'));
    expect(persisted.state.installed[0].settings.density).toBe('comfortable');
    expect(send).toHaveBeenCalledWith({
      type: 'event', name: 'configurationChanged', payload: { density: 'comfortable' },
    });
  } finally {
    unregisterPluginSender(pkg.id);
  }
});

it('输入本机端口后保存和测试都使用自动连接，切换到远程服务后恢复密钥输入', async () => {
  const pkg = {
    format: 'mokidown-extension-v1', id: 'example.local', name: 'Local', version: '1.0.0',
    permissions: ['network'], fileExtensions: [], script: '',
    configuration: {
      localAccess: 'auto',
      fields: [
        { key: 'endpoint', type: 'url', label: '连接地址' },
        { key: 'credential', type: 'secret', label: '手动密钥' },
      ],
      actions: { test: '测试连接' },
      test: { path: '/capabilities', check: ['service'], success: '已连通' },
    },
  };
  const store = useExtensionStore.getState();
  store.install(pkg);
  store.toggle(pkg.id, true);
  vi.mocked(invoke).mockReset().mockResolvedValue({status: 200, body: '{"service":"ok"}'});
  render(<ExtensionSettings entry={useExtensionStore.getState().installed[0]} act={action => action()} />);
  fireEvent.change(screen.getByLabelText('手动密钥'), {target:{value:'old'}});
  fireEvent.change(screen.getByLabelText('连接地址'), {target:{value:' 4320 '}});
  expect(screen.queryByLabelText('手动密钥')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name:'测试连接'}));
  expect(await screen.findByText('已连通')).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledExactlyOnceWith('extension_http_request', {
    url: 'http://127.0.0.1:4320/capabilities', method:'GET', body:null, credentialId:pkg.id, localAccess:true,
  });
  expect(useExtensionStore.getState().installed[0]).toMatchObject({enabled:true, settings:{endpoint:'http://127.0.0.1:4320'}});
  vi.mocked(invoke).mockResolvedValueOnce({offline:'本机服务 4320 未启动'});
  fireEvent.click(screen.getByRole('button', {name:'测试连接'}));
  expect(await screen.findByText('本机服务 4320 未启动')).toBeInTheDocument();
  expect(screen.queryByText('已连通')).toBeNull();
  fireEvent.click(screen.getByRole('switch'));
  expect(screen.getByLabelText('手动密钥')).toHaveValue('');
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.change(screen.getByLabelText('连接地址'), {target:{value:'http://192.168.1.5:4320'}});
  expect(screen.getByLabelText('手动密钥')).toHaveValue('');
  expect(screen.queryByRole('switch')).toBeNull();
});
