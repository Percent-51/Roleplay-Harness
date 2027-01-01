import path from 'node:path';
import {readFile,writeFile,mkdir,copyFile,constants} from 'node:fs/promises';

const fail=message=>Object.assign(new Error(message),{code:'ST_NATIVE_LIFECYCLE_SOURCE_DRIFT'});
export const ST_NATIVE_LIFECYCLE_REVISION='st-native-normal-stop-package-version@1';

/** 正式build-time单条件修件，保原getVersion主体和开发checkout调用。 */
export function projectStDistributionVersion(source){
  const before="        if (commandExistsSync('git')) {";
  if(source.split(before).length!==2||!source.includes('export async function getVersion() {')||
    !source.includes("import fs from 'node:fs';"))throw fail('Original ST getVersion source changed');
  return source.replace(before,"        if (fs.existsSync(path.join(serverDirectory, '.git')) && commandExistsSync('git')) {");
}

/** 原正式库存的新增不可覆盖供应；不是安装树叠加或运行时改源码。 */
export async function buildStNativeLifecycleSupply({distributionRoot,runtimeFiles,outputRoot}){
  const pkg=JSON.parse(await readFile(path.join(distributionRoot,'package.json'),'utf8'));
  if(pkg.name!=='sillytavern'||pkg.version!=='1.19.0'||pkg.license!=='AGPL-3.0')throw fail('Expected retained SillyTavern 1.19.0 AGPL-3.0 runtime');
  if(!Array.isArray(runtimeFiles)||new Set(runtimeFiles).size!==runtimeFiles.length||
    ['package.json','server.js','src/util.js','src/server-main.js','LICENSE'].some(name=>!runtimeFiles.includes(name))||
    runtimeFiles.some(name=>typeof name!=='string'||!name||name.includes('\\')||path.isAbsolute(name)||name.split('/').some(part=>!part||part==='.'||part==='..'||part==='.git')))
    throw fail('Explicit original non-repository ST runtime inventory is required');
  const util=await readFile(path.join(distributionRoot,'src/util.js'),'utf8');
  const projected=projectStDistributionVersion(util);
  const root=path.resolve(outputRoot);await mkdir(root); // EEXIST保原，不覆写。
  const product=path.join(root,'product'),runtimeRoot=path.join(product,'runtime/sillytavern');
  const files=[];
  for(const name of runtimeFiles){
    const target=path.join(runtimeRoot,name);await mkdir(path.dirname(target),{recursive:true});
    if(name==='src/util.js')await writeFile(target,projected,{flag:'wx'});
    else await copyFile(path.join(distributionRoot,name),target,constants.COPYFILE_EXCL);
    files.push({path:'runtime/sillytavern/'+name,bytes:(await readFile(target)).length,changed:name==='src/util.js'});
  }
  for(const name of ['managed-service.mjs','managed-native-stop.mjs']){
    const body=await readFile(new URL('../'+name,import.meta.url));
    const target=path.join(product,'packages/runtime-adapters/sillytavern',name);
    await mkdir(path.dirname(target),{recursive:true});await writeFile(target,body,{flag:'wx'});
    files.push({path:'packages/runtime-adapters/sillytavern/'+name,bytes:body.length,changed:true});
  }
  const manifest={contract:'st-native-lifecycle-source@1',revision:ST_NATIVE_LIFECYCLE_REVISION,
    runtime:{name:pkg.name,version:pkg.version,license:pkg.license},productRoot:product,distributionRoot:runtimeRoot,
    files,licenseFiles:files.filter(item=>/(?:^|\/)(?:license|notice|copying|copyright)(?:[.-]|$)/i.test(item.path)).map(item=>item.path),
    sourceInputs:[{path:distributionRoot,role:'explicit-approved-runtime-inventory'},
      {path:new URL('../managed-service.mjs',import.meta.url).href},{path:new URL('../managed-native-stop.mjs',import.meta.url).href},{path:import.meta.url}],
    versionChange:{path:'runtime/sillytavern/src/util.js',before:"if (commandExistsSync('git'))",after:"if (fs.existsSync(path.join(serverDirectory, '.git')) && commandExistsSync('git'))"},
    installed:false,actualModelRequests:0};
  await writeFile(path.join(root,'ST-NATIVE-LIFECYCLE-SUPPLY.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  return manifest;
}
