import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, posix } from 'node:path';
import { FIXED_RUNTIME } from '../../../layout.mjs';
import { projectDesktopMainSource, projectDesktopQuitSource } from '../../../shell-projection.mjs';
import { projectDesktopMandatoryStatusSource } from '../../../mandatory-status-projection.mjs';
import { supplyStorageIntegratedSources, projectStorageIntegratedMain, createStorageIntegrationBuildPlugin } from '../../integration-projection.mjs';
const fail = message => Object.assign(new Error('storage current consumer 196: '+message), {code:'BROWSER_STORAGE_CURRENT_SOURCE'});
const json = async path => JSON.parse(await readFile(path,'utf8'));
const row = (path,source) => ({path,source,bytes:Buffer.byteLength(source)});
const releasePaths = ['compile-shell.mjs','layout.mjs','shell-projection.mjs','profile-recovery-projection.mjs','mandatory-status-projection.mjs'].map(name=>'packages/desktop-release/'+name);
const realmPaths = ['main.mjs','instance.mjs','protocol.mjs','ipc.mjs','guest-preload.cjs','supply.mjs','integration-runtime.mjs','integration-host.mjs','integration-projection.mjs'].map(name=>'packages/desktop-release/browser-storage-realm/'+name);
const supplierPath = 'packages/desktop-release/browser-storage-realm/integration/current-consumer-196/supplier.mjs';
const sourceAdapterPath = 'packages/runtime-adapters/rph/browser-storage-presentation/source-adapter.mjs';
const contractPath = 'packages/runtime-adapters/rph/browser-storage-presentation/contract.mjs';

/** 构建期读取已准current全文；只生成SOURCE对象，不写main/compile/资源树或用户盘。 */
export async function supplyCurrentStorageIntegration196({repositoryRoot,upstreamRoot,typescript}) {
  if(!isAbsolute(repositoryRoot)||!isAbsolute(upstreamRoot))throw fail('explicit absolute repositoryRoot/upstreamRoot required');
  const read = path => readFile(join(repositoryRoot,path),'utf8');
  const checks=[];
  const verify=async(path,expected,label)=>{const actual=await read(path);if(actual!==expected)throw fail(label+' full source changed: '+path);checks.push({path,bytes:Buffer.byteLength(actual),basis:label,fullEqual:true});return actual;};
  const r1=await json(join(repositoryRoot,'.local/desktop-release-20261124/browser-storage-main-candidate/integration/r1-channel-filter/SOURCE-INTEGRATION-R1.json'));
  for(const file of r1.files.filter(file=>file.path.endsWith('.mjs')&&file.path.startsWith('packages/')))await verify(file.path,file.source,'192 integration R1');
  const witness=await json(join(repositoryRoot,'.local/desktop-release-20261124/browser-storage-main-candidate/witness-closure/SOURCE-FROZEN.json'));
  await verify('packages/desktop-release/browser-storage-realm/guest-preload.cjs',witness.files.find(file=>file.path.endsWith('/guest-preload.cjs')).source,'195 preload');
  const core=await json(join(repositoryRoot,'.local/desktop-release-20261124/browser-storage-main-candidate/r2-ready/SOURCE-R2.json'));
  for(const file of core.files.filter(file=>file.path.startsWith('packages/')&&!file.path.endsWith('/guest-preload.cjs')))await verify(file.path,file.source,'185 unchanged core');
  const status=await json(join(repositoryRoot,'.local/desktop-release-20261124/mandatory-status-candidate/source-adoption/ACTUAL-SOURCE-ADOPTION.json'));
  for(const file of status.sourceFiles)await verify(file.path,file.afterSource,'183 current compiler/status');
  const welcome=await json(join(repositoryRoot,'.local/desktop-release-20261124/r2-welcome-stop-recovery-candidate/source-adoption/ACTUAL-SOURCE-ADOPTION.json'));
  // 此权威对象的source row字段按原合同读取；不按文件长度签新版。
  const welcomeRow=welcome.sourceFiles?.find(file=>file.path==='packages/desktop-release/shell-projection.mjs')??welcome;
  const welcomeAfter=welcomeRow.afterSource??welcomeRow.after?.source??welcomeRow.sourceAfter;
  if(typeof welcomeAfter!=='string')throw fail('189 authority source shape changed');
  await verify('packages/desktop-release/shell-projection.mjs',welcomeAfter,'189 welcome recovery');
  const presentationRoot='analysis/multi-runtime-20261115/rph/product-0.1-browser-storage-presentation-candidate-20261124/';
  const presentation=await json(join(repositoryRoot,presentationRoot+'CURRENT.json'));
  for(const file of presentation.files.filter(file=>file.path.startsWith('packages/'))){const expected=await read(file.after);await verify(file.path,expected,'196 presentation');}
  const staticSupply=await json(join(repositoryRoot,presentationRoot+'STATIC-SUPPLY.json'));
  const resources=[];
  for(const file of staticSupply.files){const source=await readFile(join(staticSupply.root,file.path),'utf8');if(Buffer.byteLength(source)!==file.bytes)throw fail('196 static file size changed');
    const path='packages/runtime-adapters/rph/'+file.path;await verify(path,source,'196 static canonical');
    resources.push({...row('product/resources/rph-browser-storage-presentation/'+file.path,source),originalPath:file.path,sourceFile:join(staticSupply.root,file.path)});}
  const supply=await supplyStorageIntegratedSources({upstreamRoot,typescript});
  const protocol=projectDesktopMainSource(supply.original['main.ts'],{typescript});
  const quit=projectDesktopQuitSource(protocol.source,{typescript});
  const mandatory=projectDesktopMandatoryStatusSource(quit.source,{typescript});
  supply.candidate['main.ts']=projectStorageIntegratedMain(mandatory.source,{typescript});
  supply.contract='browser-storage-current-consumer-196@1';
  const moduleSources=[];
  for(const path of [...releasePaths,...realmPaths,supplierPath,sourceAdapterPath,contractPath])moduleSources.push(row('product/'+path,await read(path)));
  const require=createRequire(join(upstreamRoot,'apps/desktop/package.json'));
  const desktopManifest=await json(join(upstreamRoot,'apps/desktop/package.json'));
  if(desktopManifest.name!=='@deepseek-ai/dsh-desktop'||desktopManifest.version!==FIXED_RUNTIME.dsh)throw fail('fixed Desktop manifest changed');
  const dependencies={};for(const name of Object.keys(desktopManifest.dependencies)){const path=require.resolve(name+'/package.json');dependencies[name]=(await json(path)).version;}
  return {...supply,moduleSources,resources,sourceChecks:checks,compilerSources:moduleSources.filter(file=>releasePaths.some(path=>file.path==='product/'+path)),
    projectionOrder:['original main.ts','projectDesktopMainSource','projectDesktopQuitSource/current189','projectDesktopMandatoryStatusSource/current183','projectStorageIntegratedMain/R1'],
    projectionStages:{protocol,quit,mandatory,storage:supply.candidate['main.ts']},
    desktopManifest,desktopDependencies:dependencies,
    dynamicInputs:{presentationConfiguration:staticSupply.runtimeConfiguration,wrapperURL:'approved stable origin + resource entry route; exact URL supplied by actual owner',authorURL:'actual approved same-origin author route',readCommittedSnapshot:'actual NativeStore committed public snapshot; no fixture grant',
      bridge:'main resolveBridge -> same owned child/generation correlated lease register/release; actual bridge remains child-owned',rootProps:'actual surface owner: full witness/lease/event/current presentation props'},
    connectedInCandidate:true,actualConnected:false,actualCompileExecuted:false};
}

/** 计划只吃同次完整SOURCE；原compiler source plugin与本plugin互斥，不能抢先吞新main。 */
export function createCurrentStorageIntegrationCompilePlan196({supply,upstreamRoot}) {
  if(supply.contract!=='browser-storage-current-consumer-196@1')throw fail('complete current SOURCE required');
  const dir=join(upstreamRoot,'apps/desktop');
  const shared={absWorkingDir:dir,bundle:true,write:false,platform:'node',target:'es2024',tsconfigRaw:{compilerOptions:{paths:{}}},
    define:{'process.env.DSH_CLIENT_VERSION':JSON.stringify(FIXED_RUNTIME.dsh)},external:['electron',...Object.keys(supply.desktopManifest.dependencies)],
    plugins:[createStorageIntegrationBuildPlugin(supply,upstreamRoot)]};
  return {main:{...shared,entryPoints:[join(dir,'src/main.ts')],outfile:'main.js',format:'esm'},shellPreload:{...shared,entryPoints:[join(dir,'src/preload-app.ts')],outfile:'preload-app.cjs',format:'cjs'},
    guestPreload:{write:false,platform:'node',target:'es2024',format:'cjs',bundle:true,external:['electron'],stdin:{contents:supply.guestPreload,sourcefile:'preload-storage-guest.cjs',loader:'js'}},
    dependencies:supply.desktopDependencies,actualCompileExecuted:false};
}

/** 所供构建期module及浏览器五静态的完整literal边；不扫描浮动仓库/外包或放宽runtime resolver。 */
export function inspectCurrentStorageIntegrationClosure196({supply,typescript:ts}) {
  const nodes=new Map([...supply.moduleSources,...supply.resources].map(file=>[file.path,file]));const edges=[];
  for(const file of nodes.values()){
    if(!/\.(?:mjs|cjs)$/.test(file.path))continue;
    const ast=ts.createSourceFile(file.path,file.source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);if(ast.parseDiagnostics.length)throw fail('parse '+file.path);
    const visit=node=>{let spec;
      if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier))spec=node.moduleSpecifier.text;
      else if(ts.isCallExpression(node)&&node.arguments.length&&ts.isStringLiteral(node.arguments[0])&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||node.expression.getText(ast)==='require'))spec=node.arguments[0].text;
      if(spec!==undefined){const target=spec.startsWith('.')?posix.normalize(posix.join(posix.dirname(file.path),spec)):spec;
        const external=spec.startsWith('node:')||spec==='electron';if(!external&&!nodes.has(target))throw fail('unprovided literal '+file.path+' -> '+spec);
        edges.push({importer:file.path,specifier:spec,target,external});}ts.forEachChild(node,visit);};visit(ast);
  }
  const html=supply.resources.find(file=>file.path.endsWith('/presentation.html'));const entry=posix.join(posix.dirname(html.path),'browser-entry.mjs');
  if(!html.source.includes('src="./browser-entry.mjs"')||!nodes.has(entry))throw fail('static HTML module entry changed');edges.push({importer:html.path,specifier:'./browser-entry.mjs',target:entry,external:false});
  return {nodes:nodes.size,edges,literalMissing:0,actualCompileExecuted:false};
}
