// SPDX-License-Identifier: AGPL-3.0
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { coldGate } from './public-source-export/gates.mjs';

const root = resolve(import.meta.dirname, '..');
const { status, results } = coldGate(root, tmpdir());
for (const suite of results) {
  const { path, pass, tests, codes, failed, frames } = suite;
  if (suite.status === 'PASS') {
    console.log(`PASS  ${path}  ${pass}/${tests}`);
  } else {
    console.error(`BLOCK  ${path}`, { exit: suite.exit, codes, failed, frames });
  }
}
if (results.length !== 7) console.error('BLOCK  应运行七组离线测试，实际运行了 ' + results.length + ' 组。');
if (status !== 'PASS' || results.length !== 7) process.exitCode = 1;
