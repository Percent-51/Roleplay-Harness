import { readFile } from 'node:fs/promises';
import { resolve, posix, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isBuiltin } from 'node:module';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const CONTRACT = 'desktop-product-source-assembly@1';
const privateExecution = path => /(?:^|\/)(?:analysis|tests|\.local)(?:\/|$)/u.test(path);
const normalize = value => {
  if (typeof value !== 'string' || !value || value.includes('\\') || isAbsolute(value) || /^[A-Za-z]:/u.test(value)) throw new TypeError('源码target必须为规范产品相对路径。');
  const path = posix.normalize(value);
  if (path.startsWith('../') || path === '..' || path !== value) throw new TypeError('源码target不得越界或含不规范段。');
  return path;
};
const text = value => typeof value === 'string' ? value : Buffer.from(value).toString('utf8');
const same = (a,b) => Buffer.from(a).equals(Buffer.from(b));
const specBetween = (from,to) => { const value=posix.relative(posix.dirname(from),to);return value.startsWith('.')?value:'./'+value; };

/** Return-only assembly over explicit frozen suppliers. No host-wide bundle or filesystem output. */
export async function buildProductSource({ typescript:ts, sourceRoot=repository, productModulesTargetRoot='product',
  roots, moduleSources=[], resources=[], replacementSources=[], replacementMap=new Map(), nativeSupplies=[], externalPackages=[], externalModuleTargets=[],
  executionRegistrations=[], fixedDisplay, fixedWork, iframeSupplier, inspectOnly=false }={}, {read=readFile}={}) {
  if (!ts?.createSourceFile || !Array.isArray(roots) || !roots.length || productModulesTargetRoot!=='product') throw new TypeError('须TS AST、明确入口与product模块根。');
  const prefix=normalize(productModulesTargetRoot), table=new Map(), resourceTable=new Map(), replacements=new Map(), projections=[], diagnostics=[], modules=new Map(), visiting=new Set(),adjacent=[];
  const full=value=>{const path=normalize(value);return path.startsWith(prefix+'/')||path.startsWith('runtime/')?path:normalize(prefix+'/'+path);};
  const moduleRow=row=>({path:full(row.path??row.target),source:text(row.source??row.bytes),origin:row.origin??'explicit-supplier'});
  const resourceRow=row=>({path:full(row.path??row.target),source:row.source??row.bytes,origin:row.origin??'explicit-resource'});
  function merge(table,row){const old=table.get(row.path);if(old&&!same(old.source,row.source))throw Object.assign(new Error('不同SOURCE重复安装target。'),{code:'DESKTOP_PRODUCT_SOURCE_CONFLICT',target:row.path});table.set(row.path,old??row);}
  for(const row of moduleSources)merge(table,moduleRow(row));
  for(const row of resources)merge(resourceTable,resourceRow(row));
  for(const [kind,supply] of [['fixed-display-condition',fixedDisplay?.condition],['fixed-display-router',fixedDisplay?.router],['fixed-work',fixedWork]])if(supply){merge(table,moduleRow({path:supply.target,source:supply.source,origin:kind}));for(const row of supply.resources??[])merge(resourceTable,resourceRow({...row,origin:kind}));}
  const nativeReplacementTargets=new Set(nativeSupplies.flatMap(supply=>(supply.files??[]).filter(row=>row.kind.startsWith('replace-')).map(row=>row.target)));
  const replacementRows=[...replacementSources,...[...replacementMap].filter(([path,row])=>row.after!==undefined||row.source!==undefined||!nativeReplacementTargets.has(path)).map(([path,row])=>({path,...row}))];
  for(const native of nativeSupplies){if(native.productModulesTargetRoot!=='product'||!Array.isArray(native.files))throw new TypeError('native SOURCE须product最终根与实际files。');for(const row of native.files){if(row.kind.startsWith('replace-')){const before=replacementMap.get(row.target)?.before;if(before===undefined)throw new TypeError('native patched target须主控冻结完整前像Map。');replacementRows.push({...row,before,after:row.bytes,origin:'native-source-35-38'});}else merge(table,moduleRow({...row,origin:row.kind}));}}
  for(const row of replacementRows){const path=full(row.path??row.target);if(row.before===undefined)throw new TypeError('replacement必须供应完整冻结前像。');const after=text(row.after??row.source??row.bytes),before=text(row.before),old=replacements.get(path);if(old&&(!same(old.after,after)||!same(old.before,before)))throw Object.assign(new Error('重复替换target存在不同前后像。'),{code:'DESKTOP_PRODUCT_SOURCE_CONFLICT',target:path});replacements.set(path,old??{path,before,after,origin:row.origin??'admitted-replacement'});}
  for(const [path,row] of resourceTable){const module=table.get(path);if(module&&!same(module.source,row.source))throw Object.assign(new Error('资源与执行source同target不同正文。'),{code:'DESKTOP_PRODUCT_SOURCE_CONFLICT',target:path});}
  const allowedExternal=new Set(externalModuleTargets.map(full));
  const exactRegistrations=new Map(),consumedRegistrations=new Set();
  for(const row of executionRegistrations){
    if(!row||row.role!=='explicit-original-controlled-loader'||typeof row.source!=='string'||!row.source||typeof row.expression!=='string'||!row.expression||typeof row.path!=='string'||!row.path.startsWith(prefix+'/'))throw new TypeError('执行登记须规范product/path、完整最终source/expression与explicit-original-controlled-loader角色。');
    const path=normalize(row.path),key=path+'\0'+row.expression;
    if(exactRegistrations.has(key))throw Object.assign(new Error('执行登记重复。'),{code:'DESKTOP_PRODUCT_EXECUTION_REGISTRATION',path,expression:row.expression});
    exactRegistrations.set(key,row);
  }
  const logical=target=>target.startsWith(prefix+'/')?target.slice(prefix.length+1):null;
  const location=(ast,node)=>({line:ast.getLineAndCharacterOfPosition(node.getStart(ast)).line+1,expression:node.getText(ast)});
  function projectImport(source,path,rules,kind){const ast=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true),edits=[];for(const node of ast.statements)if(ts.isImportDeclaration(node)&&ts.isStringLiteralLike(node.moduleSpecifier)&&rules.has(node.moduleSpecifier.text)){const item=node.moduleSpecifier;edits.push({start:item.getStart(ast),end:item.end,before:item.getText(ast),after:JSON.stringify(specBetween(path,full(rules.get(item.text))))});}if(edits.length!==rules.size)throw Object.assign(new Error('settled consumer import前像已变化。'),{code:'DESKTOP_PRODUCT_SOURCE_PROJECTION',path,kind});let after=source;for(const edit of edits.sort((a,b)=>b.start-a.start))after=after.slice(0,edit.start)+edit.after+after.slice(edit.end);projections.push({path,kind,before:source,after,edits});return after;}
  async function load(path){
    const supplied=table.get(path)??resourceTable.get(path);let source=supplied?.source;
    if(source===undefined){const relative=logical(path);if(!relative){diagnostics.push({code:'EXTERNAL_FIXED_SOURCE_MISSING',path});return null;}if(privateExecution(relative)){diagnostics.push({code:'PRIVATE_EXECUTION_SOURCE',path});return null;}try{source=await read(resolve(sourceRoot,...relative.split('/')),'utf8');}catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;diagnostics.push({code:'SOURCE_MISSING',path,causeCode:error.code});return null;}}
    const replacement=replacements.get(path);if(replacement){if(!same(source,replacement.before)){diagnostics.push({code:'REPLACEMENT_PREIMAGE_DRIFT',path,origin:replacement.origin});return null;}source=replacement.after;}
    if(path===full('packages/client/creator-panel/src/host/creator-query-service.mjs')&&fixedDisplay)source=projectImport(source,path,new Map([['./condition-preview-provider.mjs',fixedDisplay.condition.target],['./c01-fidelity-host-bridge.mjs',fixedDisplay.router.target]]),'query-fixed-display');
    if(path===full('packages/client/creator-panel/src/host/configured-product-host.mjs')&&fixedWork)source=projectImport(source,path,new Map([['./yunyang-composed/native-inputs.mjs',fixedWork.target]]),'configured-fixed-work');
    if(path===full('packages/work-carrier/iframe/default-parser-loader.mjs')&&iframeSupplier){if(typeof iframeSupplier.parserSpecifier!=='string')throw new TypeError('须117准确安装parserSpecifier。');const before=source;source=iframeSupplier.supplier.projectDefaultLoader({moduleUrl:pathToFileURL(resolve(sourceRoot,'packages/work-carrier/iframe/default-parser-loader.mjs')).href,source,parserSpecifier:iframeSupplier.parserSpecifier});if(source===null)throw new TypeError('不是117准确loader来源。');projections.push({path,kind:'iframe-default-117',before,after:source});}
    return {path,source:text(source),origin:supplied?.origin??replacement?.origin??'repository-relative'};
  }
  async function visit(path,consumer){
    path=normalize(path);if(privateExecution(path)){diagnostics.push({code:'PRIVATE_EXECUTION_SOURCE',path,consumer});return;}if(modules.has(path)||visiting.has(path)||allowedExternal.has(path))return;visiting.add(path);
    const row=await load(path);if(!row)return;modules.set(path,row);
    if(!/\.(?:mjs|cjs|js|ts)$/u.test(path))return;
    const ast=ts.createSourceFile(path,row.source,ts.ScriptTarget.Latest,true),pending=[];
    if(ast.parseDiagnostics.length){diagnostics.push({code:'SOURCE_SYNTAX',path,consumer});return;}
    function dependency(node,literal){const where=location(ast,node);if(!literal||!ts.isStringLiteralLike(literal)){const key=path+'\0'+where.expression,registration=exactRegistrations.get(key);if(!registration||!same(registration.source,row.source))diagnostics.push({code:'UNREGISTERED_EXECUTABLE_IMPORT',path,consumer,...where});else consumedRegistrations.add(key);return;}const spec=literal.text;if(isBuiltin(spec))return;if(spec.startsWith('.')){const target=posix.normalize(posix.join(posix.dirname(path),spec));if(target.startsWith('../')||privateExecution(target)){diagnostics.push({code:'PRIVATE_OR_ESCAPING_IMPORT',path,consumer,target,...where});return;}pending.push({target,consumer:path});}else if(!externalPackages.some(name=>spec===name||spec.startsWith(name+'/')))diagnostics.push({code:'UNDECLARED_EXTERNAL_IMPORT',path,consumer,specifier:spec,...where});}
    function walk(node){if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier)dependency(node,node.moduleSpecifier);else if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(node.expression)&&node.expression.text==='require'))dependency(node,node.arguments[0]);else if(ts.isNewExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='URL'&&node.arguments?.length===2&&ts.isStringLiteralLike(node.arguments[0])&&ts.isPropertyAccessExpression(node.arguments[1])&&node.arguments[1].name.text==='url'&&ts.isMetaProperty(node.arguments[1].expression)&&node.arguments[0].text.startsWith('.')){const target=posix.normalize(posix.join(posix.dirname(path),node.arguments[0].text));adjacent.push({code:'ADJACENT_RESOURCE_NOT_SUPPLIED',path,target,directory:node.arguments[0].text.endsWith('/'),consumer,...location(ast,node)});}ts.forEachChild(node,walk);}
    walk(ast);for(const next of pending)await visit(next.target,next.consumer);
  }
  for(const path of roots)await visit(full(path),'root');
  for(const item of adjacent){const supplied=resourceTable.has(item.target)||table.has(item.target)||modules.has(item.target)||allowedExternal.has(item.target)
    ||item.directory&&[...resourceTable.keys()].some(path=>path.startsWith(item.target.replace(/\/$/u,'')+'/'));
    if(!supplied)diagnostics.push(item);}
  for(const path of replacements.keys())if(!modules.has(path)){diagnostics.push({code:'REPLACEMENT_TARGET_NOT_CONSUMED',path});}
  for(const[key,row]of exactRegistrations)if(!consumedRegistrations.has(key))diagnostics.push({code:'EXECUTION_REGISTRATION_NOT_CONSUMED',path:row.path,expression:row.expression});
  const ready=diagnostics.length===0,result={contract:CONTRACT,ready,roots:roots.map(full),productModulesTargetRoot:prefix,
    productModules:ready?[...modules.values()]:[],candidateGraph:[...modules.values()],resources:[...resourceTable.values()],projections,
    replacements:[...replacements.values()],diagnostics,executionRegistrations,consumedExecutionRegistrations:[...consumedRegistrations].map(key=>exactRegistrations.get(key)),externalPackages,externalModuleTargets:[...allowedExternal],writeMode:'return-only'};
  if(!ready&&!inspectOnly)throw Object.assign(new Error('正常产品SOURCE仍有实际未决依赖。'),{code:'DESKTOP_PRODUCT_SOURCE_ASSEMBLY',diagnostics,intake:result});
  return result;
}
