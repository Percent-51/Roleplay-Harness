import {readFile} from 'node:fs/promises';
const root='product/runtime/dsh-tavern/story-assets/';
const replace=(body,from,to,target)=>{if(body.split(from).length!==2)throw Object.assign(new Error('静态图片同版接头已漂移'),{code:'DSHT_IMAGE_SOURCE_SEAM',target,seam:from});return body.replace(from,to);};
export async function supplyStaticImagePreview({currentBodies,parse}){
  const targets=[],take=target=>{const body=currentBodies.get(target);if(typeof body!=='string'&&!Buffer.isBuffer(body))throw Object.assign(new Error('缺少静态图片同版源'),{code:'DSHT_IMAGE_SOURCE_MISSING',target});return body.toString();};
  const put=(target,after)=>targets.push({target,before:currentBodies.has(target)?take(target):null,after,kind:target.startsWith(root)?'resource':'module'});
  let target=root+'official-gal-pack-ui.mjs',body=take(target);
  body=replace(body,'assetPreview:{useAudioPreview,entryView},','assetPreview:{useAudioPreview,entryView,spriteImageTable,spriteStateStatic},',target);put(target,body);
  target=root+'unified-asset-panel.mjs';body=take(target);
  body="import {createStaticImagePreviewPanel} from './static-image-preview-panel.mjs';\n"+body;
  body=replace(body,'GenericImport=createGenericPackImportPanel(React);','GenericImport=createGenericPackImportPanel(React), Images=createStaticImagePreviewPanel(React);',target);
  body=replace(body,'h(Health,{binding,pack}),h(AudioEntries,{binding,pack}),','h(Health,{binding,pack}),h(AudioEntries,{binding,pack}),h(Images,{binding,pack}),',target);put(target,body);
  const imports="import {createStaticImagePreview} from './static-image-preview.mjs';\nimport {collectStaticImageEntries} from './static-image-references.mjs';\n";
  target=root+'asset-workbench-client.mjs';body=imports+take(target);
  body=replace(body,'binding.mediaHealth=mediaHealth;',`binding.mediaHealth=mediaHealth;
    binding.imagePreview=createStaticImagePreview({service:{getPackSnapshot:args=>port.service.readMediaHealthSnapshot(args),leaseMedia:args=>port.service.leaseMedia(args),releaseLease:ticket=>invoke('release',{ticket})},collect:pack=>collectStaticImageEntries(pack,packed.packUi.assetPreview),read:async url=>{const response=await request(url,{credentials:'same-origin'});if(!response.ok)throw Object.assign(new Error('原图片读取失败'),{code:'DSHT_IMAGE_HTTP'});return new Uint8Array(await response.arrayBuffer());},report});`,target);
  body=replace(body,"state='closing';binding.genericPackImport.beginRetire();", "state='closing';binding.imagePreview.beginRetire();binding.genericPackImport.beginRetire();",target);
  body=replace(body,'await binding.genericPackImport.quiesce();await mediaHealth.quiesce();','await binding.imagePreview.quiesce();await binding.genericPackImport.quiesce();await mediaHealth.quiesce();',target);
  body=replace(body,'try{await mediaHealth?.quiesce();}','try{await binding?.imagePreview?.quiesce();await mediaHealth?.quiesce();}',target);put(target,body);
  target=root+'gal-workbench-client.mjs';body=imports+take(target);
  const anchor='next.mediaHealth=createPackMediaHealth({service:{getPackSnapshot:args=>port.service.readMediaHealthSnapshot(args),leaseMedia:args=>port.service.leaseMedia(args),releaseLease:ticket=>port.service.releaseMediaHealthLease(ticket)},report});';
  body=replace(body,anchor,anchor+`\n    next.imagePreview=createStaticImagePreview({service:{getPackSnapshot:args=>port.service.readMediaHealthSnapshot(args),leaseMedia:args=>port.service.leaseMedia(args),releaseLease:ticket=>port.service.releaseMediaHealthLease(ticket)},collect:pack=>collectStaticImageEntries(pack,packUi.assetPreview),report});`,target);
  body=replace(body,"state = 'draining';binding?.genericPackImport.beginRetire();","state = 'draining';binding?.imagePreview.beginRetire();binding?.genericPackImport.beginRetire();",target);
  body=replace(body,'await binding?.genericPackImport.quiesce();await jobs.quiesce();','await binding?.imagePreview.quiesce();await binding?.genericPackImport.quiesce();await jobs.quiesce();',target);
  body=replace(body,'resume() { binding?.genericPackImport.resume();','resume() { binding?.imagePreview.resume();binding?.genericPackImport.resume();',target);put(target,body);
  for(const name of ['static-image-references.mjs','static-image-preview.mjs','static-image-preview-panel.mjs','static-image-preview-panel.css'])put(root+name,await readFile(new URL(name,import.meta.url),'utf8'));
  target=root+'BUILD.json';const before=take(target),build=JSON.parse(before);
  for(const row of targets){const name=row.target.slice(root.length),entry=build.assets.find(value=>value.name===name);if(entry)entry.bytes=Buffer.byteLength(row.after);else build.assets.push({name,bytes:Buffer.byteLength(row.after)});}
  if(!build.styles.includes('static-image-preview-panel.css'))build.styles.push('static-image-preview-panel.css');build.assetWorkbench={...build.assetWorkbench,staticImages:'own image view, exact authored refs + original media lease/release'};
  const after=JSON.stringify(build,null,2);put(target,after);
  target='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs';body=take(target);const ast=parse(body,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
  if(literal?.type!=='Literal'||literal.value!==before)throw Object.assign(new Error('静态图片fixed manifest不等同版BUILD'),{code:'DSHT_IMAGE_SOURCE_MANIFEST'});
  put(target,body.slice(0,literal.start)+JSON.stringify(after)+body.slice(literal.end));
  return{contract:'native-static-image-preview@1',complete:true,targets,resourceTargets:targets.filter(row=>row.kind==='resource'),moduleSources:targets.filter(row=>row.kind==='module'),originalLeaseOwner:true,sourceFrozen:false};
}
