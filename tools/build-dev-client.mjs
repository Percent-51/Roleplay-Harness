import { join } from 'node:path';
import { buildRph02Client } from '../packages/desktop-product/build-rph-0.2-client.mjs';

const entries = { v17: '../client/v17-desktop-ui/entry.mjs', v27: '../client/v27-mobile-ui/entry.mjs' };
const version = process.argv[2];
const root = process.env.RPH_PROJECT_BUILD_ROOT;
if (!root || !Object.hasOwn(entries, version)) throw Error('请通过 npm run build:dev:v17 或 build:dev:v27 启动。');
const result = await buildRph02Client({ entry: entries[version], output: join(root, 'client.js') });
console.log(JSON.stringify(result));
