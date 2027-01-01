import {readFile} from 'node:fs/promises';
import {projectStBaselineLineage} from './source-recipe.mjs';
export const ST_BASELINE_LINEAGE_TARGETS = Object.freeze({
    script:'product/resources/text-runtime-fixed/sillytavern/default/resources/0019.js',
    openai:'product/resources/text-runtime-fixed/sillytavern/default/resources/0022.js',
    prompt:'product/runtime/sillytavern/public/scripts/PromptManager.js',
    runtime:'product/resources/text-runtime-fixed/sillytavern/default/context-evidence/baseline-lineage.mjs',
    manifest:'product/resources/text-runtime-fixed/sillytavern/default/manifest.json',
});
export async function supplyStBaselineLineage({enabled=false,currentSources}={}) {
    const base={contract:'st-baseline-lineage-source@1',actualInstalled:false,capability:false,finalNativeCoverageConnected:false};
    if(enabled!==true) return Object.freeze({...base,sources:new Map(),before:new Map(),rendererAncestryReady:false});
    if(!(currentSources instanceof Map)) throw new TypeError('ST_LINEAGE_CURRENT_SOURCES_REQUIRED');
    const before=new Map();
    for(const name of ['script','openai','prompt','manifest']) {
        const target=ST_BASELINE_LINEAGE_TARGETS[name],value=currentSources.get(target);
        if(typeof value!=='string'&&!Buffer.isBuffer(value)) throw new TypeError('ST_LINEAGE_SOURCE_MISSING:'+target);
        before.set(target,Buffer.isBuffer(value)?value.toString('utf8'):value);
    }
    const manifest=JSON.parse(before.get(ST_BASELINE_LINEAGE_TARGETS.manifest));
    const rows={script:manifest.inventory?.find(x=>x.url==='/script.js'),openai:manifest.inventory?.find(x=>x.url==='/scripts/openai.js')};
    for(const name of ['script','openai']) if(!rows[name]||rows[name].file!=='resources/'+(name==='script'?'0019':'0022')+'.js'
        ||rows[name].bytes!==Buffer.byteLength(before.get(ST_BASELINE_LINEAGE_TARGETS[name])))throw new Error('ST_LINEAGE_MANIFEST_DRIFT:'+name);
    const url='/scripts/context-evidence/baseline-lineage.mjs';
    if(manifest.inventory.some(x=>x.url===url)||currentSources.has(ST_BASELINE_LINEAGE_TARGETS.runtime))throw new Error('ST_LINEAGE_ALREADY_SUPPLIED');
    const projected=projectStBaselineLineage({enabled:true,scriptBody:before.get(ST_BASELINE_LINEAGE_TARGETS.script),
        openaiBody:before.get(ST_BASELINE_LINEAGE_TARGETS.openai),promptManagerBody:before.get(ST_BASELINE_LINEAGE_TARGETS.prompt)});
    const runtime=await readFile(new URL('./runtime.mjs',import.meta.url),'utf8');
    rows.script.bytes=Buffer.byteLength(projected.scriptBody);rows.openai.bytes=Buffer.byteLength(projected.openaiBody);
    manifest.inventory.push({url,scope:'asset',noQuery:false,status:200,headers:{...rows.openai.headers},file:'context-evidence/baseline-lineage.mjs',bytes:Buffer.byteLength(runtime)});
    const sources=new Map([[ST_BASELINE_LINEAGE_TARGETS.script,projected.scriptBody],[ST_BASELINE_LINEAGE_TARGETS.openai,projected.openaiBody],
        [ST_BASELINE_LINEAGE_TARGETS.prompt,projected.promptManagerBody],[ST_BASELINE_LINEAGE_TARGETS.runtime,runtime],
        [ST_BASELINE_LINEAGE_TARGETS.manifest,JSON.stringify(manifest,null,2)+'\n']]);
    return Object.freeze({...base,sources,before,edits:projected.edits,rendererAncestryReady:false,rendererImplementationReady:true,
        dependencyEdges:['script','openai','prompt'].map(name=>({from:ST_BASELINE_LINEAGE_TARGETS[name],url,to:ST_BASELINE_LINEAGE_TARGETS.runtime})),
        constructorInput:'same-child local readCurrent + onPrepared owner',unknown:['saved NativeStore/JSONL proof','content ref/revision','final native synchronous lease']});
}
