import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { checkOfficialPluginResources } from './official-plugin-resources.mjs';
test('production builds reject stale bundled plugin descriptors before emitting assets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moki-builtin-check-'));
  try {
    const text = JSON.stringify({
      format: 'mokidown-extension-v1',
      id: 'example.builtin',
      name: 'Builtin',
      version: '1.0.0',
      script: '',
      fileExtensions: [],
      permissions: [],
    });
    await writeFile(join(dir, 'package.json'), text);
    const entry = {
      id: 'example.builtin',
      version: '1.0.0',
      bundledUrl: 'package.json',
      sha256: createHash('sha256').update(text).digest('hex'),
    };
    await checkOfficialPluginResources([entry], dir);
    await assert.rejects(
      checkOfficialPluginResources([{ ...entry, sha256: '0'.repeat(64) }], dir),
      /BUILTIN_PLUGIN_MISMATCH/,
    );
    await assert.rejects(
      checkOfficialPluginResources([{ ...entry, bundledUrl: '../outside.json' }], dir),
      /escaped/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
