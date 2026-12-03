import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExtensionSettings from './ExtensionSettings';
import useExtensionStore from '@store/useExtensionStore';
import { registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import novelaiManifest from '../../../tests/fixtures/novelaiv5-prompt/manifest.json';
globalThis.React=React;
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
vi.mock('react-i18next', async (importOriginal) => ({ ...(await importOriginal()), useTranslation: () => ({ t: (key) => key }) }));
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

it('groups the rating setting, quotes its help, and persists selections immediately', async () => {
  const pkg = { ...novelaiManifest, apiVersion: 1, assets: { script: '' } };
  const { groupLabel, help, fields: [rating] } = pkg.configuration;
  const store = useExtensionStore.getState();
  store.install(pkg);
  store.toggle(pkg.id, true);
  const send = vi.fn();
  registerPluginSender(pkg.id, send);
  try {
    render(<ExtensionSettings entry={useExtensionStore.getState().installed[0]} act={(action) => action()} />);
    expect(screen.getByText(groupLabel)).toHaveClass('settings-group__label');
    expect(screen.getByText(rating.label)).toHaveClass('setting-row__label');
    expect(screen.getByText(rating.description)).toHaveClass('setting-row__desc');
    expect(screen.getByText(help, { selector: 'blockquote' })).toHaveClass('extension-settings__help');
    expect(screen.queryByRole('button', { name: 'extensions.saveConfiguration' })).toBeNull();
    const select = screen.getByRole('button', { name: rating.label });
    expect(select).toHaveAccessibleDescription(rating.description);
    expect(select).toHaveClass('moki-rating-trigger');
    expect(select.querySelector('.moki-rating-label__dot')).toBeInTheDocument();
    fireEvent.click(select);
    const option = await screen.findByRole('menuitem', { name: rating.options.find(({ value }) => value === 'R-18').label });
    expect(option.closest('.ant-dropdown')).toHaveClass('moki-rating-dropdown');
    fireEvent.click(option);

    await waitFor(() => expect(useExtensionStore.getState().installed[0].settings).toEqual({ maxRatingLevel: 'R-18' }));
    expect(screen.queryByText('extensions.configurationSaved')).toBeNull();
    const persisted = JSON.parse(localStorage.getItem('mokidown-service-extensions'));
    expect(persisted.state.installed[0].settings.maxRatingLevel).toBe('R-18');
    expect(send).toHaveBeenCalledWith({
      type: 'event', name: 'configurationChanged', payload: { maxRatingLevel: 'R-18' },
    });
  } finally {
    unregisterPluginSender(pkg.id);
  }
});
