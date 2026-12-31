import { expect, it } from 'vitest';
import { normalizeServiceEndpoint, serviceAuth } from './serviceEndpoint';

const pkg = { id: 'example.local', configuration: { localAccess: 'auto' } };

it.each([
  ['4320', 'http://127.0.0.1:4320'],
  [':4319', 'http://127.0.0.1:4319'],
  ['localhost:8787/api/', 'http://localhost:8787/api'],
  ['127.0.0.1:4320/', 'http://127.0.0.1:4320'],
  ['[::1]:4320', 'http://[::1]:4320'],
  ['https://localhost:8787', 'https://localhost:8787'],
])('本机端口或地址 %s 可使用自动连接', (endpoint, expected) => {
  expect(normalizeServiceEndpoint(endpoint)).toBe(expected);
  expect(serviceAuth(pkg, { endpoint })).toEqual({ credentialId: pkg.id, localAccess: true });
  expect(serviceAuth(pkg, { endpoint, manualLocalAccess: true })).toEqual({ credentialId: pkg.id });
  expect(serviceAuth({ id: pkg.id }, { endpoint })).toEqual({ credentialId: pkg.id });
});

it.each([
  '0',
  '65536',
  'localhost:0',
  'https://guest@example.com',
  'https://example.com/?key=value',
  'file:///notes',
  '127.0.0.1:99999',
])('拒绝无效服务地址 %s', (value) => {
  expect(() => normalizeServiceEndpoint(value)).toThrow();
});

it.each([
  'http://127.example.test:4320',
  'http://localhost.example.org:4320',
  'http://192.168.0.2:4320',
  'http://0.0.0.0:4319',
  'https://example.com',
  'http://[fd00::1]:8787',
])('远程和局域网地址 %s 保留普通认证', (endpoint) => {
  expect(serviceAuth(pkg, { endpoint })).toEqual({ credentialId: pkg.id });
});
