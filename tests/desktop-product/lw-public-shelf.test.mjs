import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { extendedCatalog, loadDesktop02BuiltinLivingEntries } from '../../packages/desktop-product/rph-0.2-builtin-works.mjs';
import { BUILTIN_LW_STANDARD_PACKAGES } from '../../packages/cooperative-rp-runtime/work-package/desktop-host-adapter.mjs';

test('经典书架仅打开随发行供应的登记作品；标准包不补造缺席作品', async () => {
  const rows = await loadDesktop02BuiltinLivingEntries();
  const common = ['harbor-night', 'orbital-garden', 'lantern-marsh'];
  const ids = rows.map(row => row.work.id);
  assert.ok(rows.every(row => row.metadata.id === row.work.id && row.metadata.canOpen));
  if (existsSync(extendedCatalog)) {
    assert.equal(rows.length, 7);
    assert.deepEqual(ids.slice(0, 6), [...common, 'apocalypse-edge', 'yunyang-nurse', 'waterworld']);
  } else {
    assert.deepEqual(ids, common);
    assert.deepEqual(BUILTIN_LW_STANDARD_PACKAGES.map(row => row.key), ['apocalypse']);
  }
});
