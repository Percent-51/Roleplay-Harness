import { readFileSync, writeFileSync } from 'node:fs';
import { installCardPageFiguresSource } from './card-page-figures-source.candidate.mjs';

const file = process.env.DSH_TAVERN_CARD_PAGE_FIGURES_CONTROL;
if (!file || !process.send) throw new Error('立绘接口回移须由原 managed CLI 启动');
const config = JSON.parse(readFileSync(file, 'utf8'));
if (config.contract !== 'dsh-card-page-figures@1') throw new Error('立绘回移启动描述不匹配');
installCardPageFiguresSource(config.sourceRoot, value => writeFileSync(config.evidence, JSON.stringify({ ...value, pid: process.pid }), { flag: 'wx' }));
// Keep both original shutdown/IPC paths; the hook is installed before either imports the official CLI.
await import(process.env.DSH_CREATOR_OWNER_CONTROL ? './creator-owner-cli.candidate.mjs' : './native-cli.mjs');
