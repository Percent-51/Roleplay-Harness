import path from 'node:path';
import { readFile,mkdir,writeFile,readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const fail=message=>Object.assign(new Error(message),{code:'ST_CHAT_BUILD_SOURCE'});
const once=(source,before,after)=>{if(source.split(before).length!==2)throw fail('Original source anchor drift: '+before);return source.replace(before,after);};
const header="import { stChatRoute,stChatMutation,stChatAccountDirectories,stChatPrepareRecords,stChatPrepareSerialized,stChatStripPublic,stChatCopy,stChatAdminRoute,stChatExportSerialized,stChatCopyTree } from '../native-editing/chat-resource-owner.mjs';\n";
const routeSets={
 'src/endpoints/chats.js':['/save','/get','/rename','/delete','/group/import','/import','/group/get','/group/save','/group/delete'],
 'src/endpoints/characters.js':['/import','/rename','/delete','/duplicate'],
 'src/endpoints/groups.js':['/delete'],
};
function walk(node,visit){if(!node||typeof node!=='object')return;visit(node);for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(child=>walk(child,visit));else if(value&&typeof value==='object')walk(value,visit);}}
function wrapRoutes(source,parse,required){
 const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'}),patches=[],routes=[];
 for(const statement of ast.body){const call=statement.expression;if(call?.callee?.object?.name!=='router'||call.callee?.property?.name!=='post')continue;const route=call.arguments[0]?.value;if(!required.includes(route))continue;const handler=call.arguments.at(-1);patches.push({start:handler.start,end:handler.end,text:`stChatRoute(${source.slice(handler.start,handler.end)})`});routes.push(route);}
 if(required.some(route=>routes.filter(value=>value===route).length!==1))throw fail('Chat route inventory drift');
 for(const patch of patches.sort((a,b)=>b.start-a.start))source=source.slice(0,patch.start)+patch.text+source.slice(patch.end);return {source,routes};
}
function instrument(source,parse,kind){
 const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'}),patches=[],writers=[];
 walk(ast,node=>{
  if(node.type!=='CallExpression')return;const callee=source.slice(node.callee.start,node.callee.end),arg=node.arguments[0],target=arg&&source.slice(arg.start,arg.end);let targets=null,subtree=false,copy=false,copyTree=false,serialized=false;
  if(kind==='chats'){
   if(callee==='tryWriteFileSync'&&target==='filePath')targets=[target];
   else if(callee==='tryDeleteFile'&&target==='chatFilePath')targets=[target];
   else if(callee==='writeFileAtomicSync'&&target==='filePath'){targets=[target];serialized=true;}
   else if(callee==='fs.copyFileSync'){const destination=source.slice(node.arguments[1].start,node.arguments[1].end);if(['pathToRenamedFile','pathToNewFile','filePath'].includes(destination)){targets=[destination];copy=true;}}
   else if(callee==='fs.unlinkSync'&&target==='pathToOriginalFile')targets=[target];
  }
  if(kind==='characters'){
   if(callee==='writeFileAtomicSync'&&target==='filePath'&&source.slice(node.start,node.end).includes('ByafParser')){targets=[target];serialized=true;}
   if(callee==='fs.cpSync'&&target==='oldChatsPath'){targets=['newChatsPath'];subtree=true;copyTree=true;}
   if(callee==='fs.rmSync'&&target==='oldChatsPath'){targets=[target];subtree=true;}
   if(callee==='fs.promises.rm'&&target?.includes('request.user.directories.chats')){targets=[target];subtree=true;}
  }
  if(kind==='groups'){
   if(callee==='writeFileAtomic'&&target==='chatFilePath'){targets=[target];serialized=true;}
   if(callee==='fs.unlinkSync'&&target==='pathToFile')targets=[target];
  }
  if(kind==='admin'&&callee==='fsPromises.rm'&&target==='directories.root'){
   patches.push({start:node.start,end:node.end,text:`stChatAccountDirectories(directories,()=>stChatMutation([directories.root],()=>${source.slice(node.start,node.end)},{subtree:true}))`});writers.push({callee,target,accountTarget:true});return;
  }
  if(!targets)return;let original=source.slice(node.start,node.end);
  if(serialized){const payload=node.arguments[1];original=source.slice(node.start,payload.start)+`stChatPrepareSerialized(${target},${source.slice(payload.start,payload.end)})`+source.slice(payload.end,node.end);}
  const text=copyTree?`stChatCopyTree(${targets[0]},()=>${original})`:copy?`stChatCopy(${targets[0]},()=>${original})`:`stChatMutation([${targets.join(',')}],()=>${original}${subtree?',{subtree:true}':''})`;
  patches.push({start:node.start,end:node.end,text});writers.push({callee,target:targets.join(','),subtree,copy,serialized});
 });
 for(const patch of patches.sort((a,b)=>b.start-a.start))source=source.slice(0,patch.start)+patch.text+source.slice(patch.end);return {source,writers};
}
/** Build-only fixed source tree. Takes immutable complete R4 editing supply, never rereads scattered shared current. */
export async function buildStChatSourceSupply({sourceRoot,editingSupply}){
 if(typeof sourceRoot!=='string'||!path.isAbsolute(sourceRoot)||!(editingSupply?.files instanceof Map)||editingSupply.contract!=='st-native-editing-supply@1')throw fail('Explicit ST root and complete immutable R4 supply required');
 const pkg=JSON.parse(await readFile(path.join(sourceRoot,'package.json'),'utf8'));if(pkg.name!=='sillytavern'||pkg.version!=='1.19.0'||pkg.license!=='AGPL-3.0')throw fail('Expected SillyTavern1.19.0 AGPL-3.0');
 const {parse}=createRequire(path.join(sourceRoot,'package.json'))('acorn');const files=new Map(editingSupply.files),inputs=[],inventory={routes:[],writers:[]};
 for(const [name,kind]of [['src/endpoints/chats.js','chats'],['src/endpoints/characters.js','characters'],['src/endpoints/groups.js','groups'],['src/endpoints/users-admin.js','admin']]){
  const original=files.get(name)??await readFile(path.join(sourceRoot,name),'utf8');inputs.push({file:path.join(sourceRoot,name),bytes:Buffer.byteLength(original),editingBase:files.has(name)});let source=original;
  if(kind==='chats'){
   source=once(source,"    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');","    const jsonlData = stChatPrepareRecords(filePath, chatData)?.map(m => JSON.stringify(m)).join('\\n');");
   source=once(source,"    return chatData;\n}\n\nrouter.post('/get'", "    return stChatStripPublic(chatData);\n}\n\nrouter.post('/get'");
   source=once(source,"                const rawFile = fs.readFileSync(filename, 'utf8');","                const rawFile = stChatExportSerialized(fs.readFileSync(filename, 'utf8'));");
  }
  const supplied=instrument(source,parse,kind);if(supplied.writers.length!==({chats:9,characters:4,groups:2,admin:1})[kind])throw fail('Original writer inventory drift: '+kind);source=supplied.source;inventory.writers.push(...supplied.writers.map(writer=>({file:name,...writer})));
  if(kind==='groups'){
   source=once(source,'        try {\n            let anyDataMigrated = false;', '        await stChatAccountDirectories(userDirs,async()=>{\n        try {\n            let anyDataMigrated = false;');
   source=once(source,'            console.error(color.red(`Error migrating group chats metadata for user at ${userDirs.root}`), directoryError);\n        }','            console.error(color.red(`Error migrating group chats metadata for user at ${userDirs.root}`), directoryError);\n        }\n        });');
  }
  if(kind==='admin'){
   const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'});const call=ast.body.find(statement=>statement.expression?.callee?.object?.name==='router'&&statement.expression?.arguments?.[0]?.value==='/delete')?.expression;
   if(!call)throw fail('Original admin delete route missing');const handler=call.arguments.at(-1);source=source.slice(0,handler.start)+'stChatAdminRoute(getUserDirectories,'+source.slice(handler.start,handler.end)+')'+source.slice(handler.end);inventory.routes.push({file:name,route:'/delete',targetAccount:true});
  }
  if(routeSets[name]){const wrapped=wrapRoutes(source,parse,routeSets[name]);source=wrapped.source;inventory.routes.push(...wrapped.routes.map(route=>({file:name,route})));}
  source=header+source;parse(source,{ecmaVersion:'latest',sourceType:'module'});files.set(name,source);
 }
 // Fixed generation fetch sites, not status/model-list/proxy probes. Parent
 // must bind the exact authenticated Request through the private Node port.
 const backendName='src/endpoints/backends/chat-completions.js';let backend=await readFile(path.join(sourceRoot,backendName),'utf8');inputs.push({file:path.join(sourceRoot,backendName),bytes:Buffer.byteLength(backend)});
 const backendAst=parse(backend,{ecmaVersion:'latest',sourceType:'module'}),generationBodies=[];
 for(const statement of backendAst.body){if(statement.type==='FunctionDeclaration'&&statement.id?.name?.startsWith('send')&&statement.id.name.endsWith('Request'))generationBodies.push(statement.body);const call=statement.expression;if(call?.callee?.object?.name==='router'&&call.arguments?.[0]?.value==='/generate')generationBodies.push(call.arguments.at(-1).body);}
 const fetchPatches=[];for(const body of generationBodies)walk(body,node=>{if(node.type==='CallExpression'&&node.callee?.name==='fetch')fetchPatches.push({start:node.start,end:node.end,text:'stChatProviderStart(request,()=>'+backend.slice(node.start,node.end)+')'});});
 if(fetchPatches.length!==14)throw fail('Generation provider start inventory drift');for(const patch of fetchPatches.sort((a,b)=>b.start-a.start))backend=backend.slice(0,patch.start)+patch.text+backend.slice(patch.end);backend="import { stChatProviderStart } from '../../native-editing/chat-proof-port.mjs';\n"+backend;files.set(backendName,backend);inventory.providerStarts=fetchPatches.length;
  // R4 reset already uses the original account context and invalidates partial removals.
 if(!files.get('src/endpoints/users-private.js')?.includes('invalidateStAccountWitness(request)'))throw fail('R4 reset coverage missing');
 const base='src/native-editing/';for(const name of ['authority.mjs','chat-resource-owner.mjs','chat-proof-port.mjs'])files.set(base+name,await readFile(new URL(name,import.meta.url),'utf8'));
 const closure=[];for(const [name,body]of files){const ast=parse(body,{ecmaVersion:'latest',sourceType:'module'});walk(ast,node=>{if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)&&node.source){const specifier=node.source.value;if(!specifier.startsWith('.'))closure.push({from:name,specifier,external:true});else{const target=path.posix.normalize(path.posix.join(path.posix.dirname(name),specifier));if(target.startsWith('../'))throw fail('Import escapes distribution');closure.push({from:name,specifier,target,supplied:files.has(target)});}}if(node.type==='ImportExpression'&&typeof node.source?.value!=='string')throw fail('Dynamic generated import');});}
 for(const edge of closure)if(edge.target&&!edge.supplied)await readFile(path.join(sourceRoot,edge.target));
 return {contract:'st-chat-source-supply@1',version:'1.19.0',files,inputs,closure,inventory,capabilities:{writerCoverage:'st-chat-writers@1',resourceProof:true,trustedTerminal:false,providerStartSource:true,actualGenerateCaller:false},licenses:editingSupply.licenses};
}
export async function writeStChatSourceSupply(supply,targetRoot){
 if(!path.isAbsolute(targetRoot))throw fail('Explicit new output required');try{if((await readdir(targetRoot)).length)throw fail('Output is not empty');}catch(error){if(error.code!=='ENOENT')throw error;}
 const inventory=[];await mkdir(targetRoot,{recursive:true});for(const [name,body]of supply.files){const target=path.join(targetRoot,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,body,{flag:'wx'});inventory.push({file:name,bytes:Buffer.byteLength(body)});}
 for(const item of supply.licenses||[]){await mkdir(path.join(targetRoot,'licenses'),{recursive:true});await writeFile(path.join(targetRoot,'licenses','SillyTavern-AGPL-3.0.txt'),item.body,{flag:'wx'});}
 const manifest={contract:supply.contract,version:supply.version,inventory,closure:supply.closure,inputs:supply.inputs,writerInventory:supply.inventory,capabilities:supply.capabilities};await writeFile(path.join(targetRoot,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});return {root:targetRoot,manifest};
}
