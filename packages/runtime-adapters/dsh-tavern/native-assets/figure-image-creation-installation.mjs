import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFile} from 'node:fs/promises';
const ROOT='product/runtime/dsh-tavern/story-assets/';
const failure=(target,seam)=>Object.assign(new Error('人物图片工坊供应接头不匹配：'+target),{code:'DSHT_FIGURE_IMAGE_SOURCE_SEAM',target,seam});
const raw=value=>typeof value==='string'?Buffer.from(value):Buffer.isBuffer(value)?value:null;
/** Validate existing carriers independently without invoking any accessor. */
function carrier(value,target){
 const direct=raw(value);if(direct)return direct;
 if(!value||typeof value!=='object')throw failure(target,'invalid carrier');
 const descriptors=Object.getOwnPropertyDescriptors(value),mirrors=['source','body'].filter(key=>Object.hasOwn(descriptors,key));
 if(!mirrors.length)throw failure(target,'missing own source/body');
 const values=mirrors.map(key=>{const d=descriptors[key];if(!Object.hasOwn(d,'value'))throw failure(target,'accessor '+key);const bytes=raw(d.value);if(!bytes)throw failure(target,'invalid '+key);return bytes;});
 if(values.some(bytes=>!bytes.equals(values[0])))throw failure(target,'source/body mismatch');
 for(const key of ['bytes','sourceFile'])if(Object.hasOwn(descriptors,key)&&!Object.hasOwn(descriptors[key],'value'))throw failure(target,'accessor '+key);
 if(descriptors.bytes&&descriptors.bytes.value!==values[0].length)throw failure(target,'bytes mismatch');
 if(descriptors.sourceFile&&typeof descriptors.sourceFile.value!=='string')throw failure(target,'invalid sourceFile');
 return values[0];
}
function mirror(value,after,sourceFile,target){
 if(value===undefined||typeof value==='string')return after;
 if(Buffer.isBuffer(value))return Buffer.from(after);
 carrier(value,target);
 const descriptors=Object.getOwnPropertyDescriptors(value);
 for(const key of ['source','body'])if(Object.hasOwn(descriptors,key))descriptors[key]={...descriptors[key],value:Buffer.isBuffer(descriptors[key].value)?Buffer.from(after):after};
 const update=(key,next)=>{descriptors[key]=Object.hasOwn(descriptors,key)?{...descriptors[key],value:next}:{value:next,enumerable:true,writable:true,configurable:true};};
 update('bytes',Buffer.byteLength(after));update('sourceFile',sourceFile);
 return Object.create(Object.getPrototypeOf(value),descriptors);
}
const supplies = resolve(process.env.RPH_FIGURE_SUPPLY_ROOT || tmpdir());
const frozenRoot = join(supplies, 'RoleplayHarness-figure-authoring-workshop-20261126');
/** Exact first after -> authoring stage. No client, source-input or voice adoption. */
export async function supplyFigureAuthoringCreation({currentBodies,currentResources,currentSourceInputs,parse}={}){
 if(!(currentBodies instanceof Map)||currentResources!==undefined&&!(currentResources instanceof Map)||typeof parse!=='function')throw new TypeError('current Maps + original parser required');
 const resources=currentResources??currentBodies,targets=[],first=new Map(JSON.parse(await readFile(join(frozenRoot, 'FIRST-INPUTS.json'),'utf8')).targets.map(row=>[row.target,row.source]));
 const take=t=>{const a=currentBodies.has(t)?carrier(currentBodies.get(t),t):undefined,b=resources.has(t)?carrier(resources.get(t),t):undefined;if(a&&b&&!a.equals(b))throw failure(t,'body/resource mismatch');return(a??b)?.toString();};
 const put=(target,after,kind='resource')=>{const before=take(target)??null,expected=first.get(target)??null;if(before!==expected&&before!==after)throw failure(target,'unknown first/current after');if(target.endsWith('.mjs'))parse(after,{ecmaVersion:'latest',sourceType:'module'});targets.push({target,kind,before,after,beforeBytes:before===null?null:Buffer.byteLength(before),bytes:Buffer.byteLength(after)});};
 const replace=(source,from,to,target)=>{if(source.split(from).length!==2)throw failure(target,from);return source.replace(from,to);};
 let t=ROOT+'official-gal-pack-ui.mjs',b=first.get(t);
 b=replace(b,'prepareCgFiles,figure:',"prepareCgFiles,authoring:{isStill:(outfit,manifest)=>!!simpleSpriteImages(outfit,manifest),newFigure:(pack,name)=>({schemaVersion:1,name:typeof name==='string'&&name.trim()?name.trim():newEntryName(pack,'figures'),enabled:true,appearance:'sprite',recall:{mode:'keyword'},emotions:[{id:'calm'}],outfits:[{key:'default',label:'默认',enabled:true,defaultEmotion:'calm'}]}),newOutfit:figure=>({key:newResourceKey('outfit'),label:'新服装',enabled:false,defaultEmotion:figure.emotions?.[0]?.id}),emotionKey:()=>newResourceKey('e').slice(0,24)},figure:",t);put(t,b);
 t=ROOT+'unified-asset-panel.mjs';b=first.get(t);b=replace(b,"binding.figureImageCreation&&Object.keys(pack.figures||{}).length>0&&h('button'","binding.figureImageCreation&&(Object.keys(pack.figures||{}).length>0||binding.figureImageCreation.snapshot().canCreateFigure)&&h('button'",t);put(t,b);
 for(const name of ['figure-image-creation-control.mjs','figure-image-creation-panel.mjs','figure-image-creation-panel.css','figure-image-creation-authoring.mjs'])put(ROOT+name,await readFile(new URL(name,import.meta.url),'utf8'));
 t=ROOT+'BUILD.json';const original=first.get(t),build=JSON.parse(original);for(const row of targets){const name=row.target.slice(ROOT.length),exists=build.assets.find(a=>a.name===name);if(exists)exists.bytes=row.bytes;else build.assets.push({name,bytes:row.bytes});}build.assetWorkbench={...build.assetWorkbench,figureAuthoring:'own static new figure/outfit/emotion + existing File/original CAS + receipt/read + full close'};const after=JSON.stringify(build,null,2);put(t,after);
 t='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs';b=first.get(t);const ast=parse(b,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(n=>n.declarations??[]).find(n=>n.id?.name==='manifestSource')?.init;if(literal?.type!=='Literal'||literal.value!==original)throw failure(t,'manifestSource != first BUILD');put(t,b.slice(0,literal.start)+JSON.stringify(after)+b.slice(literal.end),'module');
 const nextBodies=new Map(currentBodies),nextResources=new Map(resources);for(const row of targets){row.sourceFile=join(frozenRoot, 'after', row.target.replaceAll('/','__'));const m=row.kind==='module'?nextBodies:nextResources;m.set(row.target,mirror(m.get(row.target),row.after,row.sourceFile,row.target));if(row.kind==='resource'&&nextBodies.has(row.target))nextBodies.set(row.target,mirror(nextBodies.get(row.target),row.after,row.sourceFile,row.target));}
 return{contract:'native-figure-authoring-workshop@1',currentSourceInputs,complete:true,activeWrites:0,targets,currentBodies:nextBodies,currentResources:nextResources,resourceTargets:targets.filter(v=>v.kind==='resource'),moduleSources:targets.filter(v=>v.kind==='module'),sourceInputs:[],authority:'original authenticated assetLibrary + original defaults/short IDs + pack CAS/publication',compileCalls:0,collectorCalls:0,modelCalls:0,hostStarts:0,actualInstalled:false};
}

/** Existing first-stage caller retains its frozen contract and modules. */
export async function supplyFigureImageCreation(options) {
  const entry = join(supplies, 'RoleplayHarness-figure-image-workshop-20261126', 'supplier.mjs');
  return (await import(pathToFileURL(entry).href)).supplyFigureImageCreation(options);
}
