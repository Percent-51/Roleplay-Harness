import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dossierStage } from './apocalypse-anchor-stage.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGES_DIR = resolve(HERE, '../works/packages');

/**
 * 桌面端内建 Living-World 标准作品包（lw-work/v1）静态登记表：
 * 路径均为模块相对解析的静态入口，供桌面端书架与 rph-0.2-builtin-works.mjs 直接消费。
 */
export const BUILTIN_LW_STANDARD_PACKAGES = Object.freeze([
  Object.freeze({
    id: 'waterworld-v3',
    key: 'waterworld',
    optional: true, workJsonPath: resolve(PACKAGES_DIR, 'waterworld/work.json'),
    uiRootDir: resolve(PACKAGES_DIR, 'waterworld/ui'),
    defaultPresetId: 'lw-cinematic-adventure',
  }),
  Object.freeze({
    id: 'yunyang-v3',
    key: 'yunyang',
    optional: true, workJsonPath: resolve(PACKAGES_DIR, 'yunyang/work.json'),
    uiRootDir: resolve(PACKAGES_DIR, 'yunyang/ui'),
    defaultPresetId: 'lw-balanced',
  }),
  Object.freeze({
    id: 'apocalypse-v3',
    key: 'apocalypse',
    anchorStage: dossierStage,
    workJsonPath: resolve(PACKAGES_DIR, 'apocalypse/work.json'),
    uiRootDir: resolve(PACKAGES_DIR, 'apocalypse/ui'),
    defaultPresetId: 'lw-hardcore-realism',
  }),
].filter(entry => !entry.optional || existsSync(dirname(entry.workJsonPath))));
