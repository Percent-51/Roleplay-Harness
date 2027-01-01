import path from 'node:path';
import { readFile,mkdir,writeFile,readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const fail=message=>Object.assign(new Error(message),{code:'ST_EDIT_SOURCE_DRIFT'});
const characterMutations=new Set(['/create','/rename','/edit','/edit-avatar','/edit-attribute','/merge-attributes','/delete','/import','/duplicate']);
const characterReads=new Set(['/get','/all']);
const settingsMutations=new Set(['/save','/restore-snapshot']);
const settingsReads=new Set(['/get']);
const insertImport="import { stAuthorityRoute,recordStCommitted,recordStFailure,assertStWriteCurrent,recordStAccountReset,invalidateStAccountWitness } from '../native-editing/authority.mjs';\n";
function once(source,before,after){if(source.split(before).length!==2)throw fail('Exact source anchor missing/duplicate: '+before.slice(0,90));return source.replace(before,after);}
function routes(source,kind,parse,selected=null){
  const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'}),patches=[],observed=[];
  for(const statement of ast.body){
    const call=statement.type==='ExpressionStatement'?statement.expression:null;
    if(call?.type!=='CallExpression'||call.callee?.object?.name!=='router'||call.callee?.property?.name!=='post')continue;
    const route=call.arguments[0]?.value,mutation=(selected?.mutations??(kind==='card'?characterMutations:settingsMutations)).has(route),read=(selected?.reads??(kind==='card'?characterReads:settingsReads)).has(route);
    if(!mutation&&!read)continue;
    const handler=call.arguments.at(-1);
    if(!['FunctionExpression','ArrowFunctionExpression'].includes(handler.type))throw fail('Original route handler not direct: '+route);
    patches.push({start:handler.start,end:handler.end,text:`stAuthorityRoute(${JSON.stringify(kind)},${JSON.stringify(route)},${mutation},${source.slice(handler.start,handler.end)})`});observed.push(route);
  }
  const required=[...(selected?.mutations??(kind==='card'?characterMutations:settingsMutations)),...(selected?.reads??(kind==='card'?characterReads:settingsReads))];
  if(required.some(route=>observed.filter(value=>value===route).length!==1))throw fail('Original route inventory drift: '+kind);
  for(const patch of patches.sort((a,b)=>b.start-a.start))source=source.slice(0,patch.start)+patch.text+source.slice(patch.end);
  return {source:insertImport+source,routes:observed};
}
export function projectStEditingCharacters(source,parse){
  if(!source.includes("const BULK_MERGE_CONCURRENCY = 10;"))throw fail('Original bulk mutation contract drift');
  source=once(source,'async function readCharacterData(inputFile, inputFormat = \'png\') {',"export async function readCharacterData(inputFile, inputFormat = 'png') {");
  source=once(source,'async function writeCharacterData(inputFile, data, outputFile, request, crop = undefined) {','export async function writeCharacterData(inputFile, data, outputFile, request, crop = undefined) {');
  source=once(source,'        writeFileAtomicSync(outputImagePath, outputImage);','        assertStWriteCurrent(request, \'card\', `${outputFile}.png`);\n        writeFileAtomicSync(outputImagePath, outputImage);\n        recordStCommitted(request, \'card\', `${outputFile}.png`);');
  source=once(source,'        console.error(err);\n        return false;','        console.error(err);\n        recordStFailure(request, err);\n        return false;');
  source=once(source,'        fs.unlinkSync(oldAvatarPath);','        fs.unlinkSync(oldAvatarPath);\n        recordStCommitted(request, \'card\', oldAvatarName);');
  source=once(source,'    fs.unlinkSync(avatarPath);','    fs.unlinkSync(avatarPath);\n    recordStCommitted(request, \'card\', request.body.avatar_url);');
  source=once(source,'        fs.copyFileSync(filename, newFilename);','        fs.copyFileSync(filename, newFilename);\n        recordStCommitted(request, \'card\', path.basename(newFilename));');
  return routes(source,'card',parse);
}
export function projectStEditingSettings(source,parse){
  source="import { preserveStMemoryV2Controls } from '../native-editing/settings-owner.mjs';\n"+source;
  source=once(source,"        writeFileAtomicSync(pathToSettings, JSON.stringify(request.body, null, 4), 'utf8');","        writeFileAtomicSync(pathToSettings, JSON.stringify(preserveStMemoryV2Controls(request, request.body), null, 4), 'utf8');\n        recordStCommitted(request, 'settings');");
  source=once(source,'        response.send(err);','        recordStFailure(request, err);\n        response.send(err);');
  source=once(source,'        fs.rmSync(pathToSettings, { force: true });','        fs.rmSync(pathToSettings, { force: true });\n        recordStCommitted(request, \'settings\');');
  source=once(source,'        fs.copyFileSync(snapshotPath, pathToSettings);','        fs.copyFileSync(snapshotPath, pathToSettings);\n        recordStCommitted(request, \'settings\');');
  return routes(source,'settings',parse);
}
export function projectStEditingUsersPrivate(source,parse){
  source=once(source,'        await fsPromises.rm(pathToFile, { force: true });','        await fsPromises.rm(pathToFile, { force: true });\n        recordStCommitted(request, \'settings\');');
  source=once(source,'        await fsPromises.rm(request.user.directories.root, { recursive: true, force: true });','        try {\n            await fsPromises.rm(request.user.directories.root, { recursive: true, force: true });\n        } catch (error) {\n            invalidateStAccountWitness(request);\n            throw error;\n        }\n        recordStAccountReset(request);');
  const resetSettings=routes(source,'settings',parse,{mutations:new Set(['/reset-settings']),reads:new Set()});
  const resetAccount=routes(resetSettings.source,'account',parse,{mutations:new Set(['/reset-step2']),reads:new Set()});
  // The generic helper prepends imports; both route families share one import.
  resetAccount.source=resetAccount.source.replace(insertImport+insertImport,insertImport);
  resetAccount.routes=[...resetSettings.routes,...resetAccount.routes];return resetAccount;
}
export function projectStEditingContentManager(source){
  source="import { recordStSeededSettings } from '../native-editing/authority.mjs';\n"+source;
  source=once(source,'        fs.cpSync(contentPath, targetPath, { recursive: true, force: false });','        fs.cpSync(contentPath, targetPath, { recursive: true, force: false });\n        if (contentItem.type === CONTENT_TYPES.SETTINGS) recordStSeededSettings({ root: contentTarget });');
  return source;
}
function relativeImports(ast){
  const found=[];const visit=node=>{
    if(!node||typeof node!=='object')return;
    if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)&&node.source?.value)found.push(node.source.value);
    if(node.type==='ImportExpression'){
      if(typeof node.source?.value==='string')found.push(node.source.value);
      else throw fail('Nonliteral import in generated source');
    }
    for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);}
  };visit(ast);return found;
}
/** Build-only: outputs exact overlay files, never mutates sourceRoot or launches it. */
export async function buildStEditingSupply({sourceRoot}){
  if(typeof sourceRoot!=='string'||!path.isAbsolute(sourceRoot))throw fail('Explicit absolute ST sourceRoot required');
  sourceRoot=path.resolve(sourceRoot);
  const pkg=JSON.parse(await readFile(path.join(sourceRoot,'package.json'),'utf8'));
  if(pkg.name!=='sillytavern'||pkg.version!=='1.19.0'||pkg.license!=='AGPL-3.0')throw fail('Expected SillyTavern1.19.0 AGPL-3.0');
  const {parse}=createRequire(path.join(sourceRoot,'package.json'))('acorn');
  const files=new Map(),inputs=[];
  const native=async name=>{const body=await readFile(path.join(sourceRoot,name),'utf8');inputs.push({path:path.join(sourceRoot,name),bytes:Buffer.byteLength(body)});return body;};
  const characters=projectStEditingCharacters(await native('src/endpoints/characters.js'),parse);
  const settings=projectStEditingSettings(await native('src/endpoints/settings.js'),parse);
  files.set('src/endpoints/characters.js',characters.source);files.set('src/endpoints/settings.js',settings.source);
  const usersPrivate=projectStEditingUsersPrivate(await native('src/endpoints/users-private.js'),parse);
  files.set('src/endpoints/users-private.js',usersPrivate.source);
  files.set('src/endpoints/content-manager.js',projectStEditingContentManager(await native('src/endpoints/content-manager.js')));
  let startup=await native('src/server-startup.js');
  startup="import { router as nativeEditingRouter } from './native-editing/editing-router.mjs';\n"+startup;
  startup=once(startup,"    app.use('/api/settings', settingsRouter);","    app.use('/api/settings', settingsRouter);\n    app.use('/api/native-editing', nativeEditingRouter);");
  files.set('src/server-startup.js',startup);
  for(const name of ['authority.mjs','editing-router.mjs','settings-owner.mjs'])files.set('src/native-editing/'+name,await readFile(new URL(name,import.meta.url),'utf8'));
  for(const name of ['service.mjs','fields.mjs','failure-outcome.mjs'])files.set('src/native-editing/'+name,await readFile(new URL('../'+name,import.meta.url),'utf8'));
  files.set('public/scripts/native-editing.mjs',await readFile(new URL('browser.mjs',import.meta.url),'utf8'));
  const closure=[];
  for(const [name,source]of files){
    const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'});
    for(const specifier of relativeImports(ast)){
      if(!specifier.startsWith('.')){closure.push({from:name,specifier,external:true});continue;}
      const target=path.posix.normalize(path.posix.join(path.posix.dirname(name),specifier));
      if(target.startsWith('../'))throw fail('Generated import leaves distribution: '+target);
      if(!files.has(target))await readFile(path.join(sourceRoot,target));
      closure.push({from:name,specifier,target,supplied:files.has(target)});
    }
  }
  const license=await readFile(path.join(sourceRoot,'LICENSE'),'utf8');
  return {contract:'st-native-editing-supply@1',version:'1.19.0',files,closure,inputs,
    routes:{card:characters.routes,settings:settings.routes,usersPrivate:usersPrivate.routes},capabilities:{dtoReadSave:true,stockUiCas:false,presetSelection:false,scopedRegexGrant:false},
    licenses:[{name:'SillyTavern1.19.0',license:'AGPL-3.0',source:path.join(sourceRoot,'LICENSE'),body:license}]};
}
/** Only new/empty output allowed. Parent assembler overlays these files on original distribution. */
export async function writeStEditingSupply(supply,targetRoot){
  if(typeof targetRoot!=='string'||!path.isAbsolute(targetRoot))throw fail('Absolute new output required');
  targetRoot=path.resolve(targetRoot);
  try{if((await readdir(targetRoot)).length)throw fail('Output must be new or empty');}catch(error){if(error.code!=='ENOENT')throw error;}
  await mkdir(targetRoot,{recursive:true});
  const inventory=[];
  for(const [name,body]of supply.files){const target=path.join(targetRoot,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,body,{flag:'wx'});inventory.push({file:name,bytes:Buffer.byteLength(body)});}
  const manifest={contract:supply.contract,version:supply.version,inventory,routes:supply.routes,closure:supply.closure,inputs:supply.inputs,capabilities:supply.capabilities};
  await writeFile(path.join(targetRoot,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  for(const item of supply.licenses){await mkdir(path.join(targetRoot,'licenses'),{recursive:true});await writeFile(path.join(targetRoot,'licenses','SillyTavern-AGPL-3.0.txt'),item.body,{flag:'wx'});}
  return {root:targetRoot,manifest};
}
