import { readFile } from 'node:fs/promises';

const fail = message => Object.assign(new Error(message),{code:'ST_OPERATION_SOURCE_DRIFT'});
const runtimeImport = "import { stOperationAccountRoute,recordStOperationFileCommitted } from '../native-editing/operations/st-account/runtime.mjs';\n";
function once(source,before,after) {
  if (source.split(before).length !== 2) throw fail('原源码锚缺失或重复：'+before.slice(0,90));
  return source.replace(before,after);
}
function wrapRoutes(source,parse,names) {
  if (typeof parse !== 'function') throw new TypeError('installed original AST parser required');
  const ast = parse(source,{ecmaVersion:'latest',sourceType:'module'}), patches = [], observed = [];
  for (const statement of ast.body) {
    const call = statement.type === 'ExpressionStatement' ? statement.expression : null;
    if (call?.type !== 'CallExpression' || call.callee?.object?.name !== 'router' || call.callee?.property?.name !== 'post') continue;
    const route = call.arguments[0]?.value, exported = names[route];
    if (!exported) continue;
    const handler = call.arguments.at(-1);
    if (!['FunctionExpression','ArrowFunctionExpression'].includes(handler?.type)) throw fail('原endpoint handler不再是完整直供函数：'+route);
    const args = handler.params.map(param => source.slice(param.start,param.end)).join(', ');
    const body = source.slice(handler.body.start,handler.body.end);
    if (handler.body.type !== 'BlockStatement') throw fail('原endpoint handler没有完整body：'+route);
    const declaration = `export ${handler.async ? 'async ' : ''}function ${exported}(${args}) ${body}\n`;
    patches.push({start:statement.start,end:statement.end,text:declaration+source.slice(statement.start,handler.start)
      +`stOperationAccountRoute(${exported})`+source.slice(handler.end,statement.end)});
    observed.push(route);
  }
  if (Object.keys(names).some(route => observed.filter(value => value === route).length !== 1)) throw fail('原endpoint route库存漂移');
  for (const patch of patches.sort((a,b) => b.start-a.start)) source = source.slice(0,patch.start)+patch.text+source.slice(patch.end);
  return {source:runtimeImport+source,routes:observed};
}
/** Build-only original route closure; all original file mutations invalidate same-account witnesses. */
export function projectStOperationWorldbook(source,parse) {
  source = once(source,'    fs.unlinkSync(pathToWorldInfo);','    fs.unlinkSync(pathToWorldInfo);\n    recordStOperationFileCommitted(request,pathToWorldInfo);');
  source = once(source,'    writeFileAtomicSync(pathToNewFile, fileContents);','    writeFileAtomicSync(pathToNewFile, fileContents);\n    recordStOperationFileCommitted(request,pathToNewFile);');
  source = once(source,'    writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));',
    '    writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));\n    recordStOperationFileCommitted(request,pathToFile);');
  return wrapRoutes(source,parse,{'/list':'originalOperationWorldbookList','/get':'originalOperationWorldbookGet',
    '/delete':'originalOperationWorldbookDelete','/import':'originalOperationWorldbookImport','/edit':'originalOperationWorldbookEdit'});
}
export function projectStOperationPresets(source,parse) {
  source = once(source,'function getPresetSettingsByAPI(apiId, directories) {','export function getPresetSettingsByAPI(apiId, directories) {');
  source = once(source,"    writeFileAtomicSync(fullpath, JSON.stringify(request.body.preset, null, 4), 'utf-8');",
    "    writeFileAtomicSync(fullpath, JSON.stringify(request.body.preset, null, 4), 'utf-8');\n    recordStOperationFileCommitted(request,fullpath);");
  source = once(source,'        fs.unlinkSync(fullpath);','        fs.unlinkSync(fullpath);\n        recordStOperationFileCommitted(request,fullpath);');
  return wrapRoutes(source,parse,{'/save':'originalOperationPresetSave','/delete':'originalOperationPresetDelete','/restore':'originalOperationPresetRestore'});
}
/** Accumulate over the supplied R4 settings handler; its existing writer/catch/CAS wrapper stay intact. */
export function projectStOperationSettings(source,parse) {
  const ast = parse(source,{ecmaVersion:'latest',sourceType:'module'});
  const statement = ast.body.find(node => node.type === 'ExpressionStatement' && node.expression?.callee?.object?.name === 'router'
    && node.expression.callee?.property?.name === 'post' && node.expression.arguments[0]?.value === '/save');
  const wrapper = statement?.expression.arguments.at(-1);
  if (wrapper?.type !== 'CallExpression' || wrapper.callee?.name !== 'stAuthorityRoute') throw fail('准确R4 settings保存wrapper缺失');
  const handler = wrapper.arguments.at(-1);
  if (handler?.type === 'Identifier' && handler.name === 'originalOperationSettingsSave'
    && ast.body.filter(node => node.type === 'ExportNamedDeclaration' && node.declaration?.id?.name === handler.name).length === 1) {
    return {source,routes:['/save']};
  }
  if (handler?.type !== 'FunctionExpression' || handler.body.type !== 'BlockStatement') throw fail('准确R4 settings保存函数漂移');
  const args = handler.params.map(param => source.slice(param.start,param.end)).join(', ');
  const declaration = `export function originalOperationSettingsSave(${args}) ${source.slice(handler.body.start,handler.body.end)}\n`;
  const changed = source.slice(0,handler.start)+'originalOperationSettingsSave'+source.slice(handler.end);
  return {source:declaration+changed,routes:['/save']};
}

/** Takes immutable supplied endpoint bodies. It never scans a user directory or writes a source tree. */
export async function supplyStOperationAccountSources({worldbookSource,presetsSource,settingsSource,charactersSource,parse,read=readFile} = {}) {
  if (typeof worldbookSource !== 'string' || typeof presetsSource !== 'string') throw new TypeError('complete frozen original endpoint bodies required');
  const worldbook = projectStOperationWorldbook(worldbookSource,parse), presets = projectStOperationPresets(presetsSource,parse);
  const files = new Map([['src/endpoints/worldinfo.js',worldbook.source],['src/endpoints/presets.js',presets.source]]);
  if (settingsSource !== undefined) files.set('src/endpoints/settings.js',projectStOperationSettings(settingsSource,parse).source);
  if (charactersSource !== undefined) {
    if (typeof charactersSource !== 'string') throw new TypeError('complete frozen original character endpoint body required');
    const ast=parse(charactersSource,{ecmaVersion:'latest',sourceType:'module'});
    for (const name of ['readCharacterData','writeCharacterData']) {
      if (ast.body.filter(node => node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'FunctionDeclaration' && node.declaration.id?.name === name).length !== 1) throw fail('准确累计原PNG export缺失：'+name);
    }
    // These complete original functions are already exported by the supplied
    // editing endpoint. No second PNG serializer or runtime source projector.
    files.set('src/endpoints/characters.js',charactersSource);
  }
  for (const name of ['authority.mjs','runtime.mjs','readers.mjs']) files.set('src/native-editing/operations/st-account/'+name,await read(new URL(name,import.meta.url),'utf8'));
  return Object.freeze({contract:'st-native-operation-account-source@1',files,
    routes:Object.freeze({worldbook:worldbook.routes,preset:presets.routes}),
    exports:Object.freeze({worldbookWriter:{path:'src/endpoints/worldinfo.js',name:'originalOperationWorldbookEdit'},
      worldbookReader:{path:'src/endpoints/worldinfo.js',name:'readWorldInfoFile'},presetWriter:{path:'src/endpoints/presets.js',name:'originalOperationPresetSave'},
      factory:{path:'src/native-editing/operations/st-account/authority.mjs',name:'createStNativeOperationAuthority'},
      readers:{path:'src/native-editing/operations/st-account/readers.mjs',name:'createStNativeOperationReaders'},
      ...(settingsSource !== undefined ? {settingsWriter:{path:'src/endpoints/settings.js',name:'originalOperationSettingsSave'}} : {}),
      ...(charactersSource !== undefined ? {cardWriter:{path:'src/endpoints/characters.js',name:'writeCharacterData'},
        cardReader:{path:'src/endpoints/characters.js',name:'readCharacterData'}} : {}),
      configure:{path:'src/native-editing/operations/st-account/runtime.mjs',name:'configureStNativeOperationAuthority'}}),
    inventory:Object.freeze([...files].map(([target,body]) => Object.freeze({target,bytes:Buffer.byteLength(body)}))),
    defaultOmissionUnchanged:true,runtimeHooks:0,writeMode:'return-only'});
}
