import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const fail = message => Object.assign(new Error(message),{code:'NATIVE_OPERATION_RESOURCE'});
const presetDirectories = Object.freeze({kobold:'koboldAI_Settings',koboldhorde:'koboldAI_Settings',novel:'novelAI_Settings',
  textgenerationwebui:'textGen_Settings',openai:'openAI_Settings',instruct:'instruct',context:'context',sysprompt:'sysprompt',reasoning:'reasoning'});
function fileFor(request,resource) {
  const dirs=request?.user?.directories, root=dirs?.root;
  if (!path.isAbsolute(root ?? '')) throw fail('原认证账号目录缺失');
  if (resource.kind === 'settings') return path.join(root,'settings.json');
  const card=resource.kind === 'card', name=card ? resource.workId : resource.name;
  const field=card ? 'characters' : resource.kind === 'worldbook' ? 'worlds' : resource.kind === 'preset' ? presetDirectories[resource.apiId] : null;
  if (typeof name !== 'string' || !name || path.basename(name) !== name || /[\\/\x00-\x1f\x80-\x9f<>:"|?*]/.test(name)
    || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(name) || /[. ]$/.test(name) || Buffer.byteLength(name+(card ? '' : '.json')) > 255 || ['.','..'].includes(name)
    || card && (!name.endsWith('.png') || name.length <= 4)
    || !field || !path.isAbsolute(dirs[field] ?? '')) throw fail('已批准资源须准确原单文件身份');
  const file=path.join(dirs[field],card ? name : name+'.json'), relative=path.relative(root,file);
  if (!relative || relative === '..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) throw fail('资源不属于当前认证账号');
  return file;
}
/** Original reader function is supplied from the same fixed ST endpoint module. */
export function createStNativeOperationReaders({readWorldInfoFile,readCharacterData,read=readFile} = {}) {
  if (typeof readWorldInfoFile !== 'function' || typeof read !== 'function') throw new TypeError('original worldbook reader and native file reader required');
  if (readCharacterData !== undefined && typeof readCharacterData !== 'function') throw new TypeError('same-source original character reader required');
  return Object.freeze({
    settings: async request => JSON.parse(await read(fileFor(request,{kind:'settings'}),'utf8')),
    worldbook: async (request,resource) => {
      fileFor(request,resource);
      const native=readWorldInfoFile(request.user.directories,resource.name,false);
      if (native === null) throw fail('已批准原世界书不存在');
      return native;
    },
    preset: async (request,resource) => JSON.parse(await read(fileFor(request,resource),'utf8')),
    ...(readCharacterData ? {card:async (request,resource) => JSON.parse(await readCharacterData(fileFor(request,resource)))} : {}),
  });
}
/** The lists are trusted Node permissions, never HTTP-provided enumeration or a new grant. */
export async function listStApprovedOperationResources(request,{worldbookNames,presets},check=stat) {
  if (!Array.isArray(worldbookNames) || !Array.isArray(presets) || typeof check !== 'function') throw new TypeError('exact trusted approved worldbook/preset lists required');
  const resources=[...worldbookNames.map(name=>({kind:'worldbook',name})),...presets.map(value=>({kind:'preset',name:value.name,apiId:value.apiId}))];
  const seen=new Set();
  for (const resource of resources) {
    const file=fileFor(request,resource);
    if (seen.has(file)) throw fail('已批准资源列表含重复身份');
    seen.add(file);
    if (!(await check(file)).isFile()) throw fail('已批准原资源不是文件');
  }
  return Object.freeze(resources.map(value=>Object.freeze(value)));
}
