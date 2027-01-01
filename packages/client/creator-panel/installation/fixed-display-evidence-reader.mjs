import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
export * from 'node:fs';

const directory = path.dirname(fileURLToPath(import.meta.url));
let inventory;
function fixedInventory() {
  inventory ??= JSON.parse(fs.readFileSync(path.join(directory, 'fixed-display-resources/router-addresses.json'), 'utf8'));
  if (inventory.contract !== 'c01-fixed-resource-addresses@1') throw Object.assign(new Error('固定显示寻址库存合同错误。'), { code: 'C01_FIXED_DISPLAY_RESOURCE' });
  return inventory;
}
export function fixedDisplaySourceString(index) {
  const value = fixedInventory().sourceStrings[index];
  if (typeof value !== 'string') throw Object.assign(new Error('未登记固定显示源码地址。'), { code: 'C01_FIXED_DISPLAY_RESOURCE' });
  return value;
}
export function fixedDisplaySourceUrl(index) { return new URL(fixedDisplaySourceString(index)); }
export function fixedDisplayPolicyRegistry() { return fixedInventory().policyValidators; }
export function fixedDisplayDeploymentIdentity(file, pin) {
  const value = mapped(file);
  if (!fixedInventory().normalDeploymentIdentity || !value?.row) return pin;
  const same = expected => pin?.bytes === expected?.bytes && pin?.sha256 === expected?.sha256;
  if (!same(value.row) && !same(value.row.audit))
    throw Object.assign(new Error('固定显示部署身份未对应原审核或同版部署pin。'), { code: 'C01_FIXED_DISPLAY_RESOURCE' });
  return { bytes: value.row.bytes, sha256: value.row.sha256, audit: value.row.audit };
}
function mapped(file) {
  const original = file instanceof URL ? fileURLToPath(file) : file;
  if (typeof original !== 'string') return file;
  const value = fixedInventory().resources.find(row => path.resolve(row.original) === path.resolve(original));
  let selected = value;
  if (!selected && fixedInventory().normalDeploymentIdentity) {
    const normalized = path.resolve(original);
    if (normalized.startsWith(path.resolve('C:/', '__rph_fixed_source__') + path.sep)
      && fixedInventory().resources.some(row => path.resolve(row.original).startsWith(normalized + path.sep)))
      selected = { relative: 'fixed-display-resources', directory: true, inventoryOnly: true };
  }
  if (!selected && fixedInventory().normalDeploymentIdentity) {
    const parent = fixedInventory().resources.filter(row => row.directory).find(row => {
      const rel = path.relative(path.resolve(row.original), path.resolve(original));
      return rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
    });
    if (parent) {
      const rel = path.relative(path.resolve(parent.original), path.resolve(original)).replaceAll('\\', '/');
      const child = parent.relative + '/' + rel;
      if (fixedInventory().resources.some(row => row.relative.startsWith(child + '/'))) selected = { relative: child, directory: true };
    }
  }
  if (!selected) return file; // Current user scope remains the original filesystem owner.
  const selectedValue = selected;
  const target = path.resolve(directory, ...selectedValue.relative.split('/'));
  if (!path.relative(directory, target) || path.relative(directory, target).startsWith('..') || path.isAbsolute(path.relative(directory, target)))
    throw Object.assign(new Error('固定显示资源越出产品目录。'), { code: 'C01_FIXED_DISPLAY_RESOURCE' });
  return { target, row: selectedValue };
}

/** Only fixed source locators are remapped; user scope and original FS failures retain their original owner. */
const targetOf = file => { const value = mapped(file); return value?.target ?? value; };
export const readFileSync = (file, ...args) => {
  const value = mapped(file);
  if (!value?.target) return fs.readFileSync(value, ...args);
  const bytes = fs.readFileSync(value.target);
  if (bytes.length !== value.row.bytes || createHash('sha256').update(bytes).digest('hex') !== value.row.sha256)
    throw Object.assign(new Error('固定显示原来源内容已漂移。'), { code: 'C01_FIXED_DISPLAY_RESOURCE' });
  const encoding = typeof args[0] === 'string' ? args[0] : args[0]?.encoding;
  return encoding ? bytes.toString(encoding) : bytes;
};
export const statSync = (file, ...args) => fs.statSync(targetOf(file), ...args);
export const lstatSync = (file, ...args) => fs.lstatSync(targetOf(file), ...args);
export const existsSync = file => fs.existsSync(targetOf(file));
export const readdirSync = (file, ...args) => {
  const value = mapped(file);
  if (fixedInventory().normalDeploymentIdentity && value?.row?.directory) {
    const original = file instanceof URL ? fileURLToPath(file) : file;
    const children = new Map();
    for (const row of fixedInventory().resources) {
      const rel = path.relative(path.resolve(original), path.resolve(row.original));
      if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) continue;
      const segments = rel.split(path.sep), name = segments[0];
      const directory = segments.length > 1 || row.directory === true;
      if (!children.has(name) || directory) children.set(name, directory);
    }
    return [...children].sort(([a], [b]) => a.localeCompare(b)).map(([name, directory]) => args[0]?.withFileTypes
      ? { name, isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
        isBlockDevice: () => false, isCharacterDevice: () => false, isFIFO: () => false, isSocket: () => false }
      : args[0]?.encoding === 'buffer' || args[0] === 'buffer' ? Buffer.from(name) : name);
  }
  return fs.readdirSync(value?.target ?? value, ...args);
};
export const realpathSync = (file, ...args) => fs.realpathSync(targetOf(file), ...args);
export const writeFileSync = fs.writeFileSync;
export const mkdirSync = fs.mkdirSync;
export default Object.freeze({ ...fs, readFileSync, statSync, lstatSync, existsSync, readdirSync, realpathSync });
