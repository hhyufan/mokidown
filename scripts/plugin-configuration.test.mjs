import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePluginConfiguration } from '../shared/plugin-package.mjs';
test('configuration schemas validate typed fields, duplicate keys and service-relative test paths', () => {
  validatePluginConfiguration({
    fields: [
      { key: 'fontSize', type: 'number', label: 'Size', min: 12, max: 28 },
      { key: 'enabled', type: 'boolean', label: 'Enabled' },
      {
        key: 'mode',
        type: 'select',
        label: 'Mode',
        options: [{ label: 'Compact', value: 'compact' }],
      },
    ],
    test: { path: '/capabilities' },
  });
  for (const configuration of [
    {
      fields: [
        { key: 'a', type: 'text', label: 'A' },
        { key: 'a', type: 'text', label: 'Again' },
      ],
    },
    { fields: [{ key: 'token', type: 'secret', label: 'Token' }] },
    { fields: [{ key: 'number', type: 'number', label: 'Number', min: 28, max: 12 }] },
    { test: { path: '@evil.example/' } },
    { test: { path: '//evil.example/' } },
  ])
    assert.throws(() => validatePluginConfiguration(configuration));
});

test('连接保留字段必须使用对应类型，普通字段可保留相近名称', () => {
  const expected = { endpoint: 'url', credential: 'secret', workspace: 'directory' };
  const fields = Object.entries(expected).map(([key, type]) => ({ key, type, label: key }));
  validatePluginConfiguration({
    fields: [...fields, { key: 'workspaceLabel', type: 'text', label: 'Name' }],
  });
  for (const field of fields) {
    assert.throws(() => validatePluginConfiguration({ fields: [{ ...field, type: 'text' }] }));
  }
  assert.throws(() =>
    validatePluginConfiguration({ fields: [{ key: ['workspace'], type: 'text', label: 'Name' }] }),
  );
});
