/** 构建期供应接口；不属于安装后运行时闭包，不写文件、不发现替代 parser。 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CARRIER_IFRAME_INSTALL_SUPPLIER_CONTRACT = 'work-carrier-iframe-install-supplier@1';
export const CARRIER_IFRAME_INSTALL_PARSE5_ROOT = path.resolve(process.env.RPH_PARSE5_ROOT ||
  path.join(import.meta.dirname, '../../../../dsh-builds/rc2-ddac9676/node_modules/.pnpm/parse5@8.0.1/node_modules/parse5'));
const defaultLoaderUrl = new URL('./default-parser-loader.mjs', import.meta.url).href;
const fail = (message) => { throw Object.assign(new Error(message), { code: 'CARRIER_IFRAME_INSTALL_SUPPLY_INVALID' }); };

function resource(root, name, version) {
  const packageJson = path.join(root, 'package.json');
  const data = JSON.parse(fs.readFileSync(packageJson, 'utf8'));
  if (data.name !== name || data.version !== version) fail(`${name}@${version} required`);
  const licenseFile = path.join(root, 'LICENSE');
  const licenseText = fs.readFileSync(licenseFile, 'utf8');
  if (licenseText.trim() === '') fail(`${name} LICENSE required`);
  const entry = path.join(root, 'dist', 'index.js');
  fs.readFileSync(entry);
  return Object.freeze({ name, version, root, packageJson, entry, license: data.license, licenseFile, licenseText });
}

export function createCarrierIframeInstallSupplier() {
  const parser = resource(CARRIER_IFRAME_INSTALL_PARSE5_ROOT, 'parse5', '8.0.1');
  // 沿原 parser 的实际依赖 resolution，而不是 carrier codec 的 node_modules。
  const require = createRequire(pathToFileURL(parser.packageJson));
  const entitiesEntry = require.resolve('entities');
  const entities = resource(path.resolve(path.dirname(entitiesEntry), '..'), 'entities', '8.0.0');
  const before = fs.readFileSync(fileURLToPath(defaultLoaderUrl), 'utf8');
  return Object.freeze({
    contract: CARRIER_IFRAME_INSTALL_SUPPLIER_CONTRACT,
    defaultLoaderUrl,
    parser,
    resources: Object.freeze([parser, entities]),
    projectDefaultLoader({ moduleUrl, source, parserSpecifier } = {}) {
      if (moduleUrl !== defaultLoaderUrl) return null;
      if (source !== before) fail('default parser loader source differs from the supplier read');
      if (typeof parserSpecifier !== 'string' || parserSpecifier.trim() === '') fail('installed parser specifier required');
      return `import * as parser from ${JSON.stringify(parserSpecifier)};\nexport async function loadDefaultCarrierIframeParser() { return parser; }\n`;
    }
  });
}
